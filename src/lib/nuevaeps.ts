import { invoke } from "@tauri-apps/api/core";
import Tesseract from "tesseract.js";
import { openPdf, renderPageToCanvas } from "./pdf";
import type { TableData } from "./excel";

export type ExtractionSource = "texto" | "windows-ocr" | "tesseract" | "ninguno";

/** Tipos de documento que pueden aparecer en Descripcion_Nota_Aclaratoria. */
export type DocType = "CC" | "CN" | "RC" | "TI" | "OTRO";

export const DOC_TYPES: DocType[] = ["CC", "CN", "RC", "TI", "OTRO"];

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  CC: "CC · Cédula de ciudadanía",
  CN: "CN · Certificado de nacido vivo",
  RC: "RC · Registro civil",
  TI: "TI · Tarjeta de identidad",
  OTRO: "Otro / sin tipo",
};

export type TemplateSet = Record<DocType, string>;

export type SheetOut = {
  name: string;
  headers: string[];
  rows: string[][];
};

export type RowResult = {
  rowIndex: number;
  factura: string;
  facturaOutput: string;
  pdfPath: string | null;
  fecha: string | null;
  docType: DocType;
  autorizaciones: string[];
  observacion: string;
  justificacion: string;
  nit: string;
  radicado: string;
  codigoDevolucion: string;
  sources: ExtractionSource[];
  error: string | null;
};

export type ProcessOptions = {
  glosas: TableData;
  plantillaHeaders: string[];
  pdfDir: string;
  padFactura: boolean;
  templates: TemplateSet;
};

export type ProcessSummary = {
  total: number;
  ok: number;
  failed: number;
  results: RowResult[];
};

const OCR_RENDER_WIDTH = 2200;
// Si una página tiene texto "de verdad" (documentos largos) no se le hace OCR
// aunque no traiga (POS): es un anexo sin autorización. Las páginas escaneadas
// apenas devuelven unas pocas letras, así que sí se les aplica OCR.
const OCR_TEXT_THRESHOLD = 400;

// {autorizaciones} ya incluye el rótulo «N° (POS)» en cada valor, por eso la
// plantilla por defecto no lo escribe de forma literal.
const TEMPLATE_BODY =
  "No se acepta la devolución, toda vez que para la fecha de la atención ({date}) , el usuario figuraba en estado ACTIVO en la Nueva EPS. Asimismo, la entidad generó de manera efectiva la Autorización de Servicios {autorizaciones} para la paciente , cubriendo su estancia de internación de adultos. Lo cual ratifica plenamente que la paciente contaba con cobertura vigente a cargo de esta entidad";

export function defaultTemplates(): TemplateSet {
  return {
    CC: TEMPLATE_BODY,
    CN: TEMPLATE_BODY,
    RC: TEMPLATE_BODY,
    TI: TEMPLATE_BODY,
    OTRO: TEMPLATE_BODY,
  };
}

export const DEFAULT_CODIGO_RESPUESTA = "999";

export const REPORT_HEADERS = ["Numero Factura", "Motivo", "Detalle"];
export const PLANTILLA_HEADERS = [
  "Nit",
  "Numero Radicado",
  "Numero Factura",
  "Codigo Devolucion/Glosa",
  "Codigo Respuesta",
  "Numero Contrato",
  "Justificacion",
];

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function findColumn(headers: string[], candidates: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const candidate of candidates) {
    const target = normalizeHeader(candidate);
    const index = normalized.indexOf(target);
    if (index >= 0) return index;
  }
  return -1;
}

export function facturaDigits(value: string): string {
  const match = value.match(/SJP\s*0*([0-9]+)/i);
  const digits = match ? match[1] : (value.match(/\d+/g)?.join("") ?? "");
  return digits.replace(/^0+/, "");
}

export function padFactura(value: string): string {
  const digits = facturaDigits(value);
  if (!digits) return value.trim();
  return `SJP${digits.padStart(10, "0")}`;
}

export function extractFecha(text: string): string | null {
  if (!text) return null;
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const slash = text.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (slash) return `${slash[1]}/${slash[2]}/${slash[3]}`;
  return null;
}

/** Detecta el tipo de documento (CC, CN, RC, TI) en la descripción. */
export function detectDocType(descripcion: string): DocType {
  const match = descripcion.match(/\b(CC|CN|RC|TI)\b\s*[:.]?\s*[\d]/i);
  if (!match) return "OTRO";
  const found = match[1].toUpperCase();
  return (DOC_TYPES as string[]).includes(found) ? (found as DocType) : "OTRO";
}

/** Cada autorización se rotula con «N° (POS)». */
export function formatAutorizaciones(autorizaciones: string[]): string {
  return autorizaciones.map((code) => `N° (POS) ${code}`).join(", ");
}

export function extractAutorizaciones(text: string): string[] {
  if (!text) return [];
  const found: string[] = [];
  const add = (value: string) => {
    const code = value.toUpperCase().replace(/\s+/g, "");
    if (code && !found.includes(code)) found.push(code);
  };
  const withLabel = /\(?\s*P\s*[O0]\s*S\s*\)?\s*[:\-]?\s*([A-Z0-9]{2,5})\s*-\s*(\d{5,12})/gi;
  let match: RegExpExecArray | null;
  while ((match = withLabel.exec(text)) !== null) {
    add(`${match[1]}-${match[2]}`);
  }
  return found;
}

function fillTemplate(template: string, fecha: string, autorizaciones: string[]): string {
  return template
    .split("{date}").join(fecha)
    .split("{autorizaciones}").join(formatAutorizaciones(autorizaciones));
}

let tesseractWorker: Promise<Tesseract.Worker> | null = null;

function tesseract(): Promise<Tesseract.Worker> {
  if (!tesseractWorker) {
    tesseractWorker = Tesseract.createWorker("spa", 1, {
      workerPath: "/tesseract/worker.min.js",
      corePath: "/tesseract",
      langPath: "/tesseract/lang",
      gzip: true,
      workerBlobURL: false,
    });
    tesseractWorker.catch(() => {
      tesseractWorker = null;
    });
  }
  return tesseractWorker;
}

async function ocrWindows(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error("No se pudo generar la imagen"))),
      "image/png",
    );
  });
  const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
  return invoke<string>("ocr_image", { bytes });
}

async function ocrTesseract(canvas: HTMLCanvasElement): Promise<string> {
  const worker = await tesseract();
  const result = await worker.recognize(canvas);
  return result.data.text ?? "";
}

type PdfExtraction = {
  autorizaciones: string[];
  sources: ExtractionSource[];
  error: string | null;
};

async function extractFromPdf(path: string): Promise<PdfExtraction> {
  const opened = await openPdf(path);
  const doc = opened.doc;
  const found: string[] = [];
  const sources = new Set<ExtractionSource>();
  const addAll = (values: string[]) => {
    for (const value of values) {
      if (!found.includes(value)) found.push(value);
    }
  };

  let windowsAvailable = true;
  let lastError: string | null = null;

  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ");

      const fromText = extractAutorizaciones(text);
      if (fromText.length > 0) {
        addAll(fromText);
        sources.add("texto");
        continue;
      }

      // Página sin texto útil: probablemente un anexo escaneado. Se renderiza
      // y se le aplica OCR. Las páginas largas sin (POS) se ignoran.
      if (text.trim().length >= OCR_TEXT_THRESHOLD) continue;

      const canvas = document.createElement("canvas");
      await renderPageToCanvas(doc, pageNumber, canvas, OCR_RENDER_WIDTH);

      let pageText = "";
      if (windowsAvailable) {
        try {
          pageText = await ocrWindows(canvas);
          if (pageText.trim()) sources.add("windows-ocr");
        } catch (error) {
          windowsAvailable = false;
          lastError = String(error);
        }
      }
      if (!pageText.trim()) {
        try {
          pageText = await ocrTesseract(canvas);
          if (pageText.trim()) sources.add("tesseract");
        } catch (error) {
          lastError = String(error);
        }
      }
      addAll(extractAutorizaciones(pageText));
    }

    return {
      autorizaciones: found,
      sources: [...sources],
      error:
        found.length > 0
          ? null
          : lastError ?? "No se encontró ninguna autorización (POS) en el PDF",
    };
  } finally {
    await opened.close();
  }
}

function failure(
  rowIndex: number,
  factura: string,
  facturaOutput: string,
  error: string,
  partial: Partial<RowResult> = {},
): RowResult {
  return {
    rowIndex,
    factura,
    facturaOutput,
    pdfPath: null,
    fecha: null,
    docType: "OTRO",
    autorizaciones: [],
    observacion: "",
    justificacion: "",
    nit: "",
    radicado: "",
    codigoDevolucion: "",
    sources: [],
    error,
    ...partial,
  };
}

export async function listPdfs(dir: string): Promise<string[]> {
  return invoke<string[]>("list_pdfs", { dir });
}

export async function writeXlsx(path: string, sheets: SheetOut[]): Promise<void> {
  await invoke("write_xlsx", { path, sheets });
}

export async function processDevoluciones(
  options: ProcessOptions,
  onProgress?: (done: number, total: number, factura: string) => void,
): Promise<ProcessSummary> {
  const { glosas, pdfDir } = options;
  const shouldPad = options.padFactura;

  const column = (candidates: string[]) => findColumn(glosas.headers, candidates);
  const colFactura = column(["Numero_Factura", "Numero Factura", "Factura"]);
  const colRadicado = column(["Numero_Radicacion", "Numero Radicado"]);
  const colNit = column(["NIT_Prestador", "Nit"]);
  const colCodigo = column(["Codigo_Glosa_Dev", "Codigo Devolucion/Glosa"]);
  const colDescripcion = column([
    "Descripcion_Nota_Aclaratoria",
    "Descripcion Nota Aclaratoria",
  ]);

  if (colFactura < 0) {
    throw new Error("No se encontró la columna «Numero_Factura» en el archivo de glosas.");
  }

  const pdfs = await listPdfs(pdfDir);
  const pdfByKey = new Map<string, string>();
  for (const path of pdfs) {
    const name = path.split(/[\\/]/).pop() ?? path;
    const key = facturaDigits(name);
    if (key && !pdfByKey.has(key)) pdfByKey.set(key, path);
  }

  const results: RowResult[] = [];
  const total = glosas.rows.length;

  for (let rowIndex = 0; rowIndex < glosas.rows.length; rowIndex += 1) {
    const row = glosas.rows[rowIndex];
    const factura = (row[colFactura] ?? "").trim();
    if (!factura) continue;
    const facturaOutput = shouldPad ? padFactura(factura) : factura;
    const radicado = colRadicado >= 0 ? (row[colRadicado] ?? "").trim() : "";
    const nit = colNit >= 0 ? (row[colNit] ?? "").trim() : "";
    const codigoDevolucion = colCodigo >= 0 ? (row[colCodigo] ?? "").trim() : "";
    const descripcion = colDescripcion >= 0 ? (row[colDescripcion] ?? "") : "";
    const docType = detectDocType(descripcion);

    onProgress?.(rowIndex + 1, total, factura);

    const key = facturaDigits(factura);
    const pdfPath = pdfByKey.get(key) ?? null;
    if (!pdfPath) {
      results.push(
        failure(rowIndex, factura, facturaOutput, "PDF no encontrado en la carpeta", {
          radicado,
          nit,
          codigoDevolucion,
          docType,
        }),
      );
      continue;
    }

    const fecha = extractFecha(descripcion);
    if (!fecha) {
      results.push(
        failure(rowIndex, factura, facturaOutput, "Sin fecha en Descripcion_Nota_Aclaratoria", {
          radicado,
          nit,
          codigoDevolucion,
          docType,
          pdfPath,
        }),
      );
      continue;
    }

    let extraction: PdfExtraction;
    try {
      extraction = await extractFromPdf(pdfPath);
    } catch (error) {
      results.push(
        failure(rowIndex, factura, facturaOutput, `No se pudo leer el PDF: ${error}`, {
          radicado,
          nit,
          codigoDevolucion,
          docType,
          pdfPath,
          fecha,
        }),
      );
      continue;
    }

    if (extraction.autorizaciones.length === 0) {
      results.push(
        failure(rowIndex, factura, facturaOutput, extraction.error ?? "Sin autorización (POS)", {
          radicado,
          nit,
          codigoDevolucion,
          docType,
          pdfPath,
          fecha,
          sources: extraction.sources,
        }),
      );
      continue;
    }

    const template = options.templates[docType] ?? options.templates.OTRO;

    results.push({
      rowIndex,
      factura,
      facturaOutput,
      pdfPath,
      fecha,
      docType,
      autorizaciones: extraction.autorizaciones,
      observacion: fillTemplate(template, fecha, extraction.autorizaciones),
      justificacion: fillTemplate(template, fecha, extraction.autorizaciones),
      nit,
      radicado,
      codigoDevolucion,
      sources: extraction.sources,
      error: null,
    });
  }

  const ok = results.filter((result) => result.error === null).length;
  return { total, ok, failed: results.length - ok, results };
}

export function buildGlosasSheet(
  glosas: TableData,
  results: RowResult[],
  sheetName: string,
): SheetOut {
  const headers = [...glosas.headers];
  const observacionColumn = findColumn(headers, ["Observacion_Auditoria", "Observacion Auditoria"]);
  const observacionIndex =
    observacionColumn >= 0 ? observacionColumn : headers.push("Observacion_Auditoria") - 1;

  const rows = glosas.rows.map((row) => {
    const copy = [...row];
    while (copy.length < headers.length) copy.push("");
    return copy;
  });

  for (const result of results) {
    if (result.error !== null || !result.observacion) continue;
    const row = rows[result.rowIndex];
    if (!row) continue;
    row[observacionIndex] = result.observacion;
  }

  return { name: sheetName, headers, rows };
}

export function buildPlantillaSheet(
  plantillaHeaders: string[],
  results: RowResult[],
  autoCodigoRespuesta: boolean,
): SheetOut {
  const headers = plantillaHeaders.length > 0 ? plantillaHeaders : PLANTILLA_HEADERS;
  const rows: string[][] = [];

  for (const result of results) {
    if (result.error !== null) continue;
    const row = new Array(headers.length).fill("");
    const set = (candidates: string[], value: string) => {
      const index = findColumn(headers, candidates);
      if (index >= 0) row[index] = value;
    };
    set(["Nit"], result.nit);
    set(["Numero Radicado", "Numero_Radicacion"], result.radicado);
    set(["Numero Factura", "Numero_Factura"], result.facturaOutput);
    set(["Codigo Devolucion/Glosa", "Codigo_Glosa_Dev"], result.codigoDevolucion);
    set(["Codigo Respuesta"], autoCodigoRespuesta ? DEFAULT_CODIGO_RESPUESTA : "");
    set(["Justificacion"], result.justificacion);
    rows.push(row);
  }

  return { name: "Respuestas", headers, rows };
}

export function buildReportSheet(results: RowResult[]): SheetOut {
  const rows = results
    .filter((result) => result.error !== null)
    .map((result) => [
      result.facturaOutput || result.factura,
      result.error ?? "",
      result.pdfPath ?? "—",
    ]);
  return { name: "Reporte de fallas", headers: REPORT_HEADERS, rows };
}
