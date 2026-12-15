import { invoke } from "@tauri-apps/api/core";
import { joinPath, padFactura } from "./nuevaeps";
import {
  epsCodeDe,
  fetchFactura,
  fetchPde,
  incomeDe,
  pathElecDe,
  pdePaths,
  type ApiConfig,
  type FacturaInfo,
} from "./facturacion";
import { stagePaths, type StagedFile } from "./soportes-staging";

export type InvoiceInput = {
  /** Dígitos significativos (sin SJP y sin ceros a la izquierda). */
  key: string;
  /** Número normalizado: SJP + 10 dígitos. */
  numero: string;
  /** Primer valor tal como apareció. */
  raw: string;
  variants: string[];
  occurrences: number;
  source: "excel" | "texto" | "manual";
};

export type FacturaEncontrada = {
  numero: string;
  key: string;
  raw: string;
  variants: string[];
  sheet: string;
  column: string;
  method: string;
  occurrences: number;
};

export type FacturasExtract = {
  facturas: FacturaEncontrada[];
  warnings: string[];
};

export type ResolvedInvoice = {
  input: InvoiceInput;
  info: FacturaInfo | null;
  numero: string;
  income: string;
  planCode: string;
  files: StagedFile[];
  /** PDF de la factura electrónica (solo en «Consultar factura»). */
  invoice: StagedFile | null;
  errors: string[];
  method: "share" | "api" | "mixto" | "ninguno";
  noPdf: boolean;
};

/** La factura vive en Vulcano; los soportes, en Venus. */
export type ShareRoots = {
  invoice: string;
  support: string;
};

/** Extrae facturas de un Excel revisando todas las hojas. */
export function extractFacturasFromExcel(path: string): Promise<FacturasExtract> {
  return invoke<FacturasExtract>("extract_facturas", { path });
}

export function parseInvoiceText(text: string): InvoiceInput[] {
  const seen = new Set<string>();
  const list: InvoiceInput[] = [];
  for (const chunk of text.split(/[\r\n,;\t]+/)) {
    const raw = chunk.trim();
    if (!raw || raw.startsWith("#")) continue;
    const digits = raw.match(/\d+/g)?.join("") ?? "";
    const key = digits.replace(/^0+/, "");
    if (!key || key === "0" || seen.has(key)) continue;
    seen.add(key);
    list.push({
      key,
      numero: padFactura(raw),
      raw,
      variants: [raw],
      occurrences: 1,
      source: "texto",
    });
  }
  return list;
}

export function invoiceFromManual(value: string): InvoiceInput | null {
  const raw = value.trim();
  if (!raw) return null;
  const digits = raw.match(/\d+/g)?.join("") ?? "";
  const key = digits.replace(/^0+/, "");
  if (!key || key === "0") return null;
  return {
    key,
    numero: padFactura(raw),
    raw,
    variants: [raw],
    occurrences: 1,
    source: "manual",
  };
}

export function mergeInvoiceInputs(...lists: InvoiceInput[][]): InvoiceInput[] {
  const index = new Map<string, InvoiceInput>();
  const result: InvoiceInput[] = [];
  for (const list of lists) {
    for (const item of list) {
      const existing = index.get(item.key);
      if (existing) {
        existing.occurrences += item.occurrences;
        for (const variant of item.variants) {
          if (!existing.variants.includes(variant)) existing.variants.push(variant);
        }
        continue;
      }
      const copy: InvoiceInput = {
        ...item,
        variants: [...item.variants],
      };
      index.set(item.key, copy);
      result.push(copy);
    }
  }
  return result;
}

export function invoicesFromExcelExtract(extract: FacturasExtract): InvoiceInput[] {
  return extract.facturas.map((factura) => ({
    key: factura.key,
    numero: factura.numero,
    raw: factura.raw,
    variants: [...factura.variants],
    occurrences: factura.occurrences,
    source: "excel" as const,
  }));
}

function normalizeSharePath(value: string): string {
  return value.trim().replace(/\//g, "\\").replace(/\\+$/, "");
}

function trimRoot(value: string): string {
  return value.trim().replace(/[\\/]+$/, "");
}

function isAbsoluteSharePath(path: string): boolean {
  return /^[a-zA-Z]:\\/.test(path) || path.startsWith("\\\\");
}

function isInsideRoot(path: string, root: string): boolean {
  const value = path.toLowerCase();
  const base = root.toLowerCase();
  return value === base || value.startsWith(`${base}\\`);
}

/**
 * La API puede devolver rutas absolutas del servidor (`D:\...\202609\...`).
 * Cuando aparece una estructura conocida de facturación se toma desde ahí
 * para reconstruirla sobre la carpeta compartida configurada.
 */
function relativeSharePath(path: string): string | null {
  const month = path.match(/(?:^|\\)(\d{6})\\FACTURAS_SALUD(?=\\|$)/i);
  if (month && month.index !== undefined) {
    return path.slice(month.index).replace(/^\\+/, "");
  }
  const legacy = path.match(/(?:^|\\)(DatosAdjuntos\d{4}-\d{2})(?=\\|$)/i);
  if (legacy && legacy.index !== undefined) {
    return path.slice(legacy.index).replace(/^\\+/, "");
  }
  return null;
}

/**
 * Convierte una ruta de la API en una ruta de la carpeta compartida.
 * Si ya viene absoluta (UNC o unidad de disco), se deja igual, salvo que
 * contenga una estructura conocida del servidor: en ese caso se reconstruye
 * sobre la raíz compartida configurada.
 */
export function sharePath(shareRoot: string, raw: string): string {
  const clean = normalizeSharePath(raw);
  if (!clean) return "";
  const root = trimRoot(shareRoot);
  if (root && isInsideRoot(clean, root)) return clean;
  const relative = relativeSharePath(clean);
  if (relative) return root ? joinPath(root, relative) : relative;
  if (isAbsoluteSharePath(clean)) return clean;
  const withoutLead = clean.replace(/^\\+/, "");
  return root ? joinPath(root, withoutLead) : withoutLead;
}

function monthFolder(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month: string, delta: number): string {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(year, value - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** Mes de la factura en formato `YYYYMM`, como en la carpeta compartida. */
function compactMonth(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.getFullYear()}${String(parsed.getMonth() + 1).padStart(2, "0")}`;
}

function shiftCompactMonth(month: string, delta: number): string {
  const year = Number(month.slice(0, 4));
  const value = Number(month.slice(4, 6));
  const date = new Date(year, value - 1 + delta, 1);
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Carpetas candidatas cuando la API no devuelve rutas. Los soportes a veces
 * se suben el mes siguiente al de la factura, así que se prueba también el mes
 * siguiente (primero la fecha de la factura y después la del ingreso).
 */
export function inferFolders(shareRoot: string, info: FacturaInfo): string[] {
  if (!shareRoot.trim() || !info.hc || !info.income) return [];
  const baseMonths = [monthFolder(info.dateFac), monthFolder(info.incomeDate)];
  const months: string[] = [];
  for (const month of baseMonths) {
    if (!month) continue;
    for (const candidate of [month, shiftMonth(month, 1)]) {
      if (!months.includes(candidate)) months.push(candidate);
    }
  }

  const folders: string[] = [];
  for (const month of months) {
    const folder = joinPath(
      joinPath(joinPath(shareRoot, `DatosAdjuntos${month}`), `paciente-${info.hc}`),
      `Ingreso-${info.income}`,
    );
    if (!folders.some((known) => known.toLowerCase() === folder.toLowerCase())) {
      folders.push(folder);
    }
  }
  return folders;
}

/**
 * Nombres posibles de la carpeta de la factura. La API puede devolver el
 * número con o sin ceros, así que se prueban las dos formas.
 */
function invoiceFolderNames(info: FacturaInfo, numero: string): string[] {
  const names: string[] = [];
  const push = (raw?: string | number | null) => {
    const value = (raw ?? "").toString().trim().replace(/[<>:"/\\|?*]/g, "_");
    if (!value) return;
    if (!names.some((known) => known.toLowerCase() === value.toLowerCase())) {
      names.push(value);
    }
  };

  push(info.numFac);
  push(info.facEle);
  const digits = numero.match(/\d+/g)?.join("") ?? "";
  const significant = digits.replace(/^0+/, "");
  if (significant) {
    push(`SJP${significant}`);
    push(`SJP${significant.padStart(10, "0")}`);
  }
  push(numero);
  return names;
}

function modernMonths(info: FacturaInfo): string[] {
  const months: string[] = [];
  for (const value of [info.dateFac, info.incomeDate]) {
    const month = compactMonth(value);
    if (!month) continue;
    for (const candidate of [month, shiftCompactMonth(month, 1)]) {
      if (!months.includes(candidate)) months.push(candidate);
    }
  }
  return months;
}

/**
 * Carpetas de facturación electrónica:
 * `YYYYMM\FACTURAS_SALUD\SJP<numero>`.
 */
function modernInvoiceFolders(
  shareRoot: string,
  info: FacturaInfo | null,
  numero: string,
): string[] {
  if (!shareRoot.trim() || !info) return [];
  const names = invoiceFolderNames(info, numero);
  const folders: string[] = [];
  for (const month of modernMonths(info)) {
    for (const name of names) {
      const folder = joinPath(
        joinPath(joinPath(shareRoot, month), "FACTURAS_SALUD"),
        name,
      );
      if (!folders.some((known) => known.toLowerCase() === folder.toLowerCase())) {
        folders.push(folder);
      }
    }
  }
  return folders;
}

/** La carpeta de una factura termina en `\RIPS`; la factura es su carpeta padre. */
function invoiceFolderFromElec(value: string): string {
  const clean = normalizeSharePath(value);
  if (!clean) return "";
  const match = clean.match(/\\RIPS(?:\\|$)/i);
  if (match && match.index !== undefined) return clean.slice(0, match.index);
  if (/\.pdf$/i.test(clean)) return clean.replace(/\\[^\\]+$/, "");
  return clean;
}

/**
 * La API suele devolver la ruta de un PDF. Para traer todos los soportes se
 * sube a su carpeta y se copia esa carpeta completa (recursiva).
 */
function folderOfPath(value: string): string {
  const clean = normalizeSharePath(value);
  if (!clean) return "";
  const base = clean.split("\\").pop() ?? "";
  if (/\.[a-z0-9]{1,8}$/i.test(base)) {
    const index = clean.lastIndexOf("\\");
    return index > 0 ? clean.slice(0, index) : clean;
  }
  return clean;
}

function uniquePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  return paths.filter((path) => {
    const key = path.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Las rutas que no existen (o no son PDF) son esperadas al probar rutas alternas. */
function usefulErrors(errors: string[]): string[] {
  return errors.filter(
    (error) =>
      !error.startsWith("No existe:") && !error.startsWith("No es un PDF:"),
  );
}

async function stageInvoicePdf(
  runId: string,
  numero: string,
  folders: string[],
): Promise<{ file: StagedFile | null; errors: string[] }> {
  const group = `${numero}-FACTURA`;
  const errors: string[] = [];
  for (const folder of uniquePaths(folders)) {
    try {
      // Sin recursión: la factura está directamente en su carpeta y RIPS
      // contiene los soportes, que no deben mezclarse con la factura.
      const staged = await stagePaths(runId, group, [folder], false);
      const pdf =
        staged.files.find((file) => /factura/i.test(file.name)) ??
        staged.files.find((file) => /\.pdf$/i.test(file.name));
      errors.push(...usefulErrors(staged.errors));
      if (pdf) return { file: pdf, errors };
    } catch (error) {
      errors.push(`No se pudo copiar la factura desde «${folder}»: ${String(error)}`);
    }
  }
  return { file: null, errors };
}

/**
 * Resuelve una factura, copia la factura desde Vulcano y los soportes desde
 * Venus. La API solo se usa para obtener los datos y las rutas; nunca se
 * descargan PDFs por la API.
 */
export async function resolveInvoice(
  config: ApiConfig,
  shares: ShareRoots,
  runId: string,
  input: InvoiceInput,
  options: { withInvoice?: boolean } = {},
): Promise<ResolvedInvoice> {
  const base: ResolvedInvoice = {
    input,
    info: null,
    numero: input.numero,
    income: "",
    planCode: "",
    files: [],
    invoice: null,
    errors: [],
    method: "ninguno",
    noPdf: true,
  };

  let response;
  try {
    response = await fetchFactura(config, input.key);
  } catch (error) {
    throw new Error(`No se pudo consultar la factura en la API: ${String(error)}`);
  }
  const info = response.data ?? null;
  const income = incomeDe(response);
  const planCode = epsCodeDe(response);
  const apiNumber = (info?.numFac ?? "").toString().trim();
  const result: ResolvedInvoice = {
    ...base,
    info,
    numero: /^SJP/i.test(apiNumber) ? padFactura(apiNumber) : input.numero,
    income,
    planCode,
  };

  const invoiceRoot = shares.invoice.trim();
  const supportRoot = shares.support.trim();
  const elecPath =
    (response.pathElec ?? "").toString().trim() ||
    (info ? pathElecDe(info) : "");

  // Factura electrónica: SIEMPRE en Vulcano. Solo el PDF que está
  // directamente en la carpeta de la factura; RIPS contiene los soportes.
  if (options.withInvoice) {
    if (!invoiceRoot) {
      result.errors.push(
        "Configura la carpeta de facturas (Vulcano) para copiar la factura.",
      );
    } else {
      const candidates: string[] = [];
      if (elecPath) {
        const folder = invoiceFolderFromElec(elecPath);
        if (folder) candidates.push(sharePath(invoiceRoot, folder));
      }
      candidates.push(
        ...modernInvoiceFolders(invoiceRoot, info, result.numero),
      );
      const invoice = await stageInvoicePdf(
        runId,
        result.numero,
        candidates,
      );
      result.invoice = invoice.file;
      result.errors.push(...invoice.errors);
      if (!invoice.file) {
        result.errors.push(
          `No se encontró el PDF de la factura en «${invoiceRoot}».`,
        );
      }
    }
  }

  // Soportes: SIEMPRE en Venus. La API puede devolver la ruta de un PDF
  // concreto; se sube a su carpeta y se copian todos los PDFs que haya allí,
  // incluidas las subcarpetas.
  if (!supportRoot) {
    result.errors.push(
      "Configura la carpeta de soportes (Venus) para copiar los anexos.",
    );
    return result;
  }

  let paths: string[] = [];
  try {
    const pde = await fetchPde(config, income, planCode);
    paths = pdePaths(pde);
  } catch (error) {
    result.errors.push(`No se pudieron consultar los anexos: ${String(error)}`);
  }

  const apiSources = uniquePaths(
    paths
      .map((path) => folderOfPath(sharePath(supportRoot, path)))
      .filter((path) => path.trim() !== ""),
  );

  const attemptErrors: string[] = [];
  if (apiSources.length > 0) {
    try {
      const staged = await stagePaths(runId, result.numero, apiSources);
      result.errors.push(...usefulErrors(staged.errors));
      if (staged.files.length > 0) {
        result.files = staged.files;
        result.method = "share";
        result.noPdf = false;
        return result;
      }
    } catch (error) {
      attemptErrors.push(
        `No se pudo copiar desde la carpeta de soportes: ${String(error)}`,
      );
    }
  }

  // Respaldo dentro de Venus. Se prueban las dos estructuras conocidas:
  // DatosAdjuntosYYYY-MM\paciente-<hc>\Ingreso-<income> y
  // YYYYMM\FACTURAS_SALUD\SJP<numero>\RIPS.
  const inferred: string[] = [];
  if (info) {
    for (const folder of inferFolders(supportRoot, info)) {
      const key = folder.toLowerCase();
      if (!inferred.some((known) => known.toLowerCase() === key)) {
        inferred.push(folder);
      }
    }
    for (const folder of modernInvoiceFolders(
      supportRoot,
      info,
      result.numero,
    )) {
      const candidate = joinPath(folder, "RIPS");
      const key = candidate.toLowerCase();
      if (!inferred.some((known) => known.toLowerCase() === key)) {
        inferred.push(candidate);
      }
    }
  }
  for (const folder of inferred) {
    if (
      apiSources.some((source) => source.toLowerCase() === folder.toLowerCase())
    ) {
      continue;
    }
    try {
      const staged = await stagePaths(runId, result.numero, [folder]);
      attemptErrors.push(...usefulErrors(staged.errors));
      if (staged.files.length > 0) {
        result.files = staged.files;
        result.method = "share";
        result.noPdf = false;
        result.errors.push(...attemptErrors);
        return result;
      }
    } catch (error) {
      attemptErrors.push(
        `No se pudo copiar desde «${folder}»: ${String(error)}`,
      );
    }
  }
  result.errors.push(...attemptErrors);

  return result;
}
