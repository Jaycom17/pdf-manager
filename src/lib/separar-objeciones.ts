import { buildPdf, uniqueOutputPath, writeFile } from "./backend";
import { fileName, openPdf } from "./pdf";
import { ocrPageText } from "./ocr";
import { facturaDigits, padFactura } from "./nuevaeps";
import { extractFacturasFromExcel, parseInvoiceText } from "./traer-soportes";

export type ObjecionTipo = "TRAMITE" | "RECEPCION";

export type ObjecionDoc = {
  id: string;
  pdf: string;
  pdfName: string;
  /** Página inicial, 0-based. */
  start: number;
  /** Página final exclusiva, 0-based. */
  end: number;
  tipo: ObjecionTipo;
  factura: string | null;
  facturas: string[];
  usedOcr: boolean;
};

export type ObjecionGroup = {
  factura: string;
  docs: ObjecionDoc[];
  hasTramite: boolean;
  hasRecepcion: boolean;
};

export type ObjecionAnalysis = {
  docs: ObjecionDoc[];
  groups: ObjecionGroup[];
  sinFactura: ObjecionDoc[];
  warnings: string[];
  pages: number;
  ocrPages: number;
};

export type ObjecionComparison = {
  faltantes: string[];
  sinTramite: string[];
  sinRecepcion: string[];
  incompletas: ObjecionGroup[];
  completas: ObjecionGroup[];
  sobrantes: ObjecionGroup[];
};

export type IndexProgress = {
  file: string;
  page: number;
  total: number;
  ocr: boolean;
};

const OCR_THRESHOLD = 60;

function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
}

/** Normaliza a SJP + 10 dígitos, igual que el script de escritorio. */
export function normalizarFactura(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = facturaDigits(value);
  if (!digits || digits.length < 6 || digits.length > 12) return null;
  return padFactura(digits);
}

export function detectarTipoInicio(text: string): ObjecionTipo | null {
  const normalized = normalizeText(text);
  const head = normalized.slice(0, 900);
  let tipo: ObjecionTipo | null = null;
  if (/\bTRAMITE\s+DE\s+OBJECION\b/.test(head)) tipo = "TRAMITE";
  else if (/\bRECEPCION\s+DE\s+OBJECION\b/.test(head)) tipo = "RECEPCION";
  if (!tipo) return null;

  // Si la cabecera trae «n/total», solo la página 1 inicia un documento.
  const firstLines = text.split(/\r?\n/).slice(0, 6).join("\n");
  const match = firstLines.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/m);
  if (match && match[1] !== "1") return null;
  return tipo;
}

const FACTURA_RE =
  /FACTURA\s*:?\s*(?:N[°º]?\s*)?\s*(SJP[\s\-]*0*\d{6,12})/gi;
const SJP_RE = /SJP[\s\-]*0*\d{6,12}/gi;

export function extractFacturas(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const value = normalizarFactura(raw);
    if (!value || seen.has(value)) return;
    seen.add(value);
    found.push(value);
  };
  for (const match of text.matchAll(FACTURA_RE)) add(match[1]);
  for (const match of text.matchAll(SJP_RE)) add(match[0]);
  return found;
}

function pageTextFromItems(
  items: Array<{ str?: string; hasEOL?: boolean }>,
): string {
  return items
    .map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : " "))
    .join("")
    .replace(/[ \t]+/g, " ")
    .trim();
}

async function readPageText(
  doc: Awaited<ReturnType<typeof openPdf>>["doc"],
  pageNumber: number,
  useOcr: boolean,
): Promise<{ text: string; usedOcr: boolean }> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  const items = content.items as Array<{ str?: string; hasEOL?: boolean }>;
  let text = pageTextFromItems(items);
  let usedOcr = false;

  if (useOcr && text.length < OCR_THRESHOLD) {
    const ocr = await ocrPageText(doc, pageNumber);
    if (ocr.text.trim()) {
      text = [text.trim(), ocr.text.trim()].filter(Boolean).join("\n");
      usedOcr = true;
    }
  }
  return { text, usedOcr };
}

/**
 * Indexa un PDF consolidado: detecta inicios de trámite/recepción y extrae la
 * factura de cada documento. El PDF debe ser ya una copia temporal.
 */
export async function indexPdf(
  path: string,
  options: {
    useOcr: boolean;
    totalPages?: number;
    offset?: number;
    shouldCancel?: () => boolean;
    onProgress?: (progress: IndexProgress) => void;
  },
): Promise<{
  docs: ObjecionDoc[];
  warnings: string[];
  pages: number;
  ocrPages: number;
  cancelled: boolean;
}> {
  const opened = await openPdf(path);
  try {
    const total = opened.doc.numPages;
    const pageTexts: string[] = [];
    const pageOcr: boolean[] = [];
    let ocrPages = 0;
    let cancelled = false;
    for (let number = 1; number <= total; number += 1) {
      if (options.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      const page = await readPageText(opened.doc, number, options.useOcr);
      pageTexts.push(page.text);
      pageOcr.push(page.usedOcr);
      if (page.usedOcr) ocrPages += 1;
      options.onProgress?.({
        file: path,
        page: number,
        total: options.totalPages ?? total,
        ocr: page.usedOcr,
      });
    }

    const analyzed = pageTexts.length;
    const starts: Array<{ index: number; tipo: ObjecionTipo }> = [];
    pageTexts.forEach((text, index) => {
      const tipo = detectarTipoInicio(text);
      if (tipo) starts.push({ index, tipo });
    });

    const docs: ObjecionDoc[] = [];
    const warnings: string[] = [];
    if (starts.length === 0) {
      if (analyzed > 0) {
        warnings.push(
          `${fileName(path)}: no se detectaron trámites ni recepciones de objeción.`,
        );
      }
      return { docs, warnings, pages: analyzed, ocrPages, cancelled };
    }

    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index].index;
      const end = starts[index + 1]?.index ?? analyzed;
      const facturas = new Set<string>();

      // Cabecera y primeras páginas del documento.
      for (let page = start; page < Math.min(end, start + 3); page += 1) {
        for (const factura of extractFacturas(pageTexts[page] ?? "")) {
          facturas.add(factura);
        }
      }
      // Si no aparece, se busca en todo el documento.
      if (facturas.size === 0) {
        for (let page = start; page < end; page += 1) {
          for (const factura of extractFacturas(pageTexts[page] ?? "")) {
            facturas.add(factura);
          }
        }
      }

      const list = [...facturas];
      docs.push({
        id: `${path}::${start}::${starts[index].tipo}`,
        pdf: path,
        pdfName: fileName(path),
        start,
        end,
        tipo: starts[index].tipo,
        factura: list.length === 1 ? list[0] : null,
        facturas: list,
        usedOcr: pageOcr.slice(start, end).some(Boolean),
      });
    }

    return { docs, warnings, pages: analyzed, ocrPages, cancelled };
  } finally {
    await opened.close();
  }
}

export function groupDocuments(docs: ObjecionDoc[]): {
  groups: ObjecionGroup[];
  sinFactura: ObjecionDoc[];
} {
  const map = new Map<string, ObjecionDoc[]>();
  const sinFactura: ObjecionDoc[] = [];
  for (const doc of docs) {
    if (!doc.factura) {
      sinFactura.push(doc);
      continue;
    }
    const list = map.get(doc.factura) ?? [];
    list.push(doc);
    map.set(doc.factura, list);
  }
  const groups = [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([factura, list]) => ({
      factura,
      docs: [...list].sort((a, b) => a.start - b.start || a.tipo.localeCompare(b.tipo)),
      hasTramite: list.some((doc) => doc.tipo === "TRAMITE"),
      hasRecepcion: list.some((doc) => doc.tipo === "RECEPCION"),
    }));
  return { groups, sinFactura };
}

export function compareWithReference(
  groups: ObjecionGroup[],
  reference: string[],
): ObjecionComparison {
  const wanted = new Set(reference);
  const present = new Set(groups.map((group) => group.factura));
  const faltantes = reference.filter((factura) => !present.has(factura));
  const sinTramite = groups
    .filter((group) => wanted.has(group.factura) && !group.hasTramite)
    .map((group) => group.factura);
  const sinRecepcion = groups
    .filter((group) => wanted.has(group.factura) && !group.hasRecepcion)
    .map((group) => group.factura);
  const incompletas = groups.filter(
    (group) => wanted.has(group.factura) && (!group.hasTramite || !group.hasRecepcion),
  );
  const completas = groups.filter(
    (group) => group.hasTramite && group.hasRecepcion,
  );
  const sobrantes = groups.filter((group) => !wanted.has(group.factura));
  return {
    faltantes,
    sinTramite,
    sinRecepcion,
    incompletas,
    completas,
    sobrantes,
  };
}

export async function loadReferenceExcel(path: string): Promise<string[]> {
  const extract = await extractFacturasFromExcel(path);
  return extract.facturas.map((factura) => factura.numero);
}

export function loadReferenceText(text: string): string[] {
  return parseInvoiceText(text).map((invoice) => invoice.numero);
}

export function outputName(
  factura: string,
  tipo: ObjecionTipo,
  typeIndex: number,
  typeTotal: number,
  groupTotal: number,
): string {
  if (groupTotal <= 1) return `${factura}.pdf`;
  let name = `${factura}_${tipo}`;
  if (typeTotal > 1) name += `_${typeIndex + 1}`;
  return `${name}.pdf`;
}

export type ExportProgress = {
  done: number;
  total: number;
  name: string;
};

/**
 * Genera los PDFs de las facturas seleccionadas. En modo «tipo» crea un
 * archivo por documento; en modo «factura» une trámite y recepción.
 */
export async function exportObjeciones(
  groups: ObjecionGroup[],
  outputDir: string,
  mode: "tipo" | "factura",
  onProgress?: (progress: ExportProgress) => void,
): Promise<string[]> {
  const generated: string[] = [];
  let done = 0;
  const total = groups.reduce(
    (sum, group) => sum + (mode === "factura" ? 1 : group.docs.length),
    0,
  );

  for (const group of groups) {
    const docs = [...group.docs].sort((a, b) => {
      const order: Record<ObjecionTipo, number> = { TRAMITE: 0, RECEPCION: 1 };
      return order[a.tipo] - order[b.tipo] || a.start - b.start;
    });

    if (mode === "factura") {
      const name = `${group.factura}.pdf`;
      const out = await uniqueOutputPath(outputDir, name);
      const refs = docs.flatMap((doc) => {
        const pages = [];
        for (let page = doc.start + 1; page <= doc.end; page += 1) {
          pages.push({ path: doc.pdf, page });
        }
        return pages;
      });
      await buildPdf(refs, out);
      generated.push(out);
      done += 1;
      onProgress?.({ done, total, name: fileName(out) });
      continue;
    }

    const totals: Record<ObjecionTipo, number> = {
      TRAMITE: docs.filter((doc) => doc.tipo === "TRAMITE").length,
      RECEPCION: docs.filter((doc) => doc.tipo === "RECEPCION").length,
    };
    const used: Record<ObjecionTipo, number> = { TRAMITE: 0, RECEPCION: 0 };
    for (const doc of docs) {
      const typeIndex = used[doc.tipo];
      used[doc.tipo] += 1;
      const name = outputName(
        group.factura,
        doc.tipo,
        typeIndex,
        totals[doc.tipo],
        docs.length,
      );
      const out = await uniqueOutputPath(outputDir, name);
      const refs = [];
      for (let page = doc.start + 1; page <= doc.end; page += 1) {
        refs.push({ path: doc.pdf, page });
      }
      await buildPdf(refs, out);
      generated.push(out);
      done += 1;
      onProgress?.({ done, total, name: fileName(out) });
    }
  }

  return generated;
}

export function buildReport(options: {
  referenceName: string;
  pdfNames: string[];
  analysis: ObjecionAnalysis;
  comparison: ObjecionComparison | null;
  generated: string[];
}): string {
  const lines: string[] = [];
  const { analysis, comparison } = options;
  lines.push("REPORTE DE SEPARACIÓN DE TRÁMITES Y RECEPCIONES DE OBJECIÓN");
  lines.push("=".repeat(65));
  lines.push(`Excel/lista de referencia : ${options.referenceName || "(sin referencia)"}`);
  lines.push(`PDFs procesados           : ${options.pdfNames.join(", ")}`);
  lines.push(`Documentos encontrados    : ${analysis.docs.length}`);
  lines.push(
    `  - Trámites              : ${analysis.docs.filter((doc) => doc.tipo === "TRAMITE").length}`,
  );
  lines.push(
    `  - Recepciones           : ${analysis.docs.filter((doc) => doc.tipo === "RECEPCION").length}`,
  );
  lines.push(`Facturas con documento    : ${analysis.groups.length}`);
  lines.push(`Documentos sin factura    : ${analysis.sinFactura.length}`);
  lines.push(`PDFs generados            : ${options.generated.length}`);
  if (comparison) {
    lines.push(`Facturas faltantes        : ${comparison.faltantes.length}`);
    lines.push(`Sin trámite               : ${comparison.sinTramite.length}`);
    lines.push(`Sin recepción             : ${comparison.sinRecepcion.length}`);
    lines.push(`Sobrantes (no en la lista): ${comparison.sobrantes.length}`);
  }
  if (analysis.warnings.length > 0) {
    lines.push("");
    lines.push("--- AVISOS ---");
    for (const warning of analysis.warnings) lines.push(warning);
  }
  if (analysis.sinFactura.length > 0) {
    lines.push("");
    lines.push("--- DOCUMENTOS SIN FACTURA ---");
    for (const doc of analysis.sinFactura) {
      lines.push(`${doc.pdfName}  pág. ${doc.start + 1}  (${doc.tipo})`);
    }
  }
  if (comparison) {
    if (comparison.faltantes.length > 0) {
      lines.push("");
      lines.push("--- FACTURAS DE LA LISTA SIN DOCUMENTO ---");
      for (const factura of comparison.faltantes) lines.push(factura);
    }
    if (comparison.sinTramite.length > 0) {
      lines.push("");
      lines.push("--- FACTURAS SIN TRÁMITE ---");
      for (const factura of comparison.sinTramite) lines.push(factura);
    }
    if (comparison.sinRecepcion.length > 0) {
      lines.push("");
      lines.push("--- FACTURAS SIN RECEPCIÓN ---");
      for (const factura of comparison.sinRecepcion) lines.push(factura);
    }
    if (comparison.sobrantes.length > 0) {
      lines.push("");
      lines.push("--- FACTURAS DEL PDF QUE NO ESTÁN EN LA LISTA ---");
      for (const group of comparison.sobrantes) lines.push(group.factura);
    }
  }
  if (options.generated.length > 0) {
    lines.push("");
    lines.push("--- ARCHIVOS GENERADOS ---");
    for (const path of options.generated) lines.push(fileName(path));
  }
  return `${lines.join("\n")}\n`;
}

export async function writeReport(path: string, text: string): Promise<void> {
  await writeFile(path, new TextEncoder().encode(text));
}
