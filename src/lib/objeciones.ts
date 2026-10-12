import { loadPdf, fileName, fileStem } from "./pdf";
import { ocrPageText } from "./ocr";
import { padFactura } from "./nuevaeps";

/** Sufijo que distingue el trámite de objeción del soporte de la factura. */
export const OBJECION_SUFFIX = "-T";

/** Título que identifica una página de trámite de objeción. */
const MARKER = /tramite\s+de\s+objecion/i;

/** «FACTURA: SJP0000747237» (tolera espacios, dos puntos y mayúsculas). */
const FACTURA = /factura\s*:?\s*((?:[a-z]{2,4}\s*)?0*\d{3,})/i;

const OCR_TEXT_THRESHOLD = 400;

export type ObjecionRead = {
  isObjecion: boolean;
  /** Facturas normalizadas a SJP + 10 dígitos, sin repetir. */
  facturas: string[];
  usedOcr: boolean;
  pages: number;
};

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function pageTextFromItems(items: Array<{ str?: string; hasEOL?: boolean }>): string {
  return items
    .map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : " "))
    .join("")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function collectFacturas(text: string, into: Set<string>): void {
  for (const match of text.matchAll(new RegExp(FACTURA.source, "gi"))) {
    const factura = padFactura(match[1]);
    if (factura) into.add(factura);
  }
}

/** Lee un PDF y decide si es un trámite de objeción, con la factura asociada. */
export async function readObjecion(path: string): Promise<ObjecionRead> {
  const doc = await loadPdf(path);
  const facturas = new Set<string>();
  let isObjecion = false;
  let usedOcr = false;

  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    const items = content.items as Array<{ str?: string; hasEOL?: boolean }>;
    let text = pageTextFromItems(items);

    if (MARKER.test(normalize(text))) {
      isObjecion = true;
      collectFacturas(text, facturas);
    }

    // Página sin texto útil (escaneada): se le aplica OCR y se reintenta.
    if (text.trim().length < OCR_TEXT_THRESHOLD) {
      const result = await ocrPageText(doc, number);
      if (result.text.trim()) {
        usedOcr = true;
        text = result.text;
        if (MARKER.test(normalize(text))) {
          isObjecion = true;
          collectFacturas(text, facturas);
        }
      }
    }

    if (isObjecion && facturas.size > 1) break;
  }

  return { isObjecion, facturas: [...facturas], usedOcr, pages: doc.numPages };
}

export type ObjecionStatus =
  | "ok"
  | "already"
  | "not"
  | "no-factura"
  | "multiple"
  | "conflict"
  | "error"
  | "renamed";

export type ObjecionPlanItem = {
  path: string;
  name: string;
  status: ObjecionStatus;
  factura: string | null;
  targetPath: string | null;
  targetName: string | null;
  usedOcr: boolean;
  message: string;
};

function siblingPath(path: string, name: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index >= 0 ? path.slice(0, index + 1) + name : name;
}

export function objecionTargetName(factura: string): string {
  return `${factura}${OBJECION_SUFFIX}.pdf`;
}

export async function planObjeciones(
  files: string[],
  onProgress?: (done: number, total: number, name: string) => void,
): Promise<ObjecionPlanItem[]> {
  const existing = new Set(files.map((file) => fileName(file).toLowerCase()));
  const items: ObjecionPlanItem[] = [];
  let done = 0;

  for (const path of files) {
    const name = fileName(path);
    onProgress?.((done += 1), files.length, name);
    const base: Omit<ObjecionPlanItem, "status" | "message"> = {
      path,
      name,
      factura: null,
      targetPath: null,
      targetName: null,
      usedOcr: false,
    };
    try {
      const read = await readObjecion(path);
      if (!read.isObjecion) {
        items.push({ ...base, status: "not", message: "No es un trámite de objeción" });
        continue;
      }
      if (read.facturas.length === 0) {
        items.push({ ...base, status: "no-factura", message: "No se encontró la factura" });
        continue;
      }
      if (read.facturas.length > 1) {
        items.push({
          ...base,
          status: "multiple",
          message: `Varias facturas en el archivo: ${read.facturas.join(", ")}`,
        });
        continue;
      }
      const factura = read.facturas[0];
      const targetName = objecionTargetName(factura);
      const targetPath = siblingPath(path, targetName);
      const item = { ...base, factura, targetName, targetPath, usedOcr: read.usedOcr };
      if (fileStem(path).toLowerCase() === `${factura}${OBJECION_SUFFIX}`.toLowerCase()) {
        items.push({ ...item, status: "already", message: "Ya tiene el nombre correcto" });
      } else if (existing.has(targetName.toLowerCase())) {
        items.push({ ...item, status: "conflict", message: `Ya existe ${targetName}` });
      } else {
        items.push({ ...item, status: "ok", message: "Se renombrará" });
      }
    } catch (error) {
      items.push({ ...base, status: "error", message: String(error) });
    }
  }

  return items;
}

export function isPending(item: ObjecionPlanItem): boolean {
  return item.status === "ok";
}
