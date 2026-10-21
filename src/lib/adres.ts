import { invoke } from "@tauri-apps/api/core";

export type AdresSheetInfo = {
  name: string;
  headerRow: number;
  /** Índice 0-based de la columna «Número Factura». */
  invoiceColumn: number | null;
  headers: string[];
  columnCount: number;
  rowCount: number;
};

export type AdresTable = {
  headers: string[];
  rows: string[][];
  rowCount: number;
  headerRow: number;
  invoiceColumn: number | null;
};

export type FacturaNameFormat = "original" | "digitos" | "ceros";

export type AdresExportRequest = {
  path: string;
  sheet: string;
  headerRow: number;
  invoiceColumn: number;
  facturas: string[];
  outputDir: string;
  namePattern: string;
  facturaFormat: FacturaNameFormat;
  notaCreditoDir: string;
  soportesDir: string;
};

export type AdresFileResult = {
  factura: string;
  facturaEncontrada: string;
  path: string | null;
  filas: number;
  notas: number;
  soportes: number;
  ok: boolean;
  message: string;
};

export type AdresExportSummary = {
  results: AdresFileResult[];
  missing: string[];
};

export function listAdresSheets(path: string): Promise<AdresSheetInfo[]> {
  return invoke<AdresSheetInfo[]>("adres_list_sheets", { path });
}

export function readAdresSheet(path: string, sheet: string): Promise<AdresTable> {
  return invoke<AdresTable>("adres_read_sheet", { path, sheet });
}

export function exportAdresPdfs(request: AdresExportRequest): Promise<AdresExportSummary> {
  return invoke<AdresExportSummary>("adres_export_pdfs", { request });
}

/** Dígitos significativos (sin prefijo ni ceros a la izquierda). */
export function facturaDigits(value: string): string {
  const text = value.trim();
  if (!text) return "";
  if (/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(text)) {
    const number = Number(text);
    if (Number.isFinite(number)) return String(Math.round(number)).replace(/^0+/, "");
  }
  return (text.match(/\d+/g)?.join("") ?? "").replace(/^0+/, "");
}

export function facturaKey(value: string): string {
  const digits = facturaDigits(value);
  return digits || value.trim().toLowerCase();
}

/** Convierte una factura al formato elegido para el nombre del archivo. */
export function formatFacturaForName(value: string, format: FacturaNameFormat): string {
  const digits = facturaDigits(value);
  if (format === "digitos") return digits || value.trim();
  if (format === "ceros") return digits ? `SJP${digits.padStart(10, "0")}` : value.trim();
  return value.trim();
}

function cleanFileName(value: string): string {
  return value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 120);
}

/** Nombre de archivo final (sin extensión) para una factura. */
export function buildAdresFileName(
  pattern: string,
  factura: string,
  format: FacturaNameFormat,
): string {
  const token = formatFacturaForName(factura, format);
  const basePattern = pattern.trim() || "factura-{factura}";
  const hasToken = /\{factura\}/i.test(basePattern);
  const base = hasToken
    ? basePattern.replace(/\{factura\}/gi, token)
    : `${basePattern}-${token}`;
  const withoutExtension = base.replace(/\.pdf$/i, "").trim();
  return cleanFileName(withoutExtension) || `factura-${token}`;
}

/** Separa el listado pegado en facturas únicas, respetando el orden. */
export function parseFacturas(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (value: string) => {
    const token = value.trim();
    if (!token) return;
    const key = facturaKey(token);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(token);
  };

  for (const chunk of text.split(/[\n,;]+/)) {
    const line = chunk.trim();
    if (!line) continue;
    // «SJP 274425» es una sola factura; el resto se separa por espacios.
    if (/^SJP\s*\d+$/i.test(line)) {
      add(line);
    } else {
      for (const token of line.split(/\s+/)) add(token);
    }
  }
  return result;
}
