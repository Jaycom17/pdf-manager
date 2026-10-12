import { invoke } from "@tauri-apps/api/core";
import Tesseract from "tesseract.js";
import { fileName, fileStem, openPdf, renderPageToCanvas } from "./pdf";
import type { TableData } from "./excel";
import { contratoDe, fetchFactura } from "./facturacion";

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

export type TemplateByDocType = Record<DocType, string>;

/**
 * Plantilla de respuesta asociada a un código de devolución (Res. 2284 de 2023).
 * Los códigos que lo requieren (p. ej. DE1601) usan un mensaje por tipo de
 * documento y extraen las autorizaciones (POS); los demás usan un texto único.
 */
export type DevolucionTemplate = {
  codigo: string;
  nombre: string;
  descripcion: string;
  /** true: usa un mensaje distinto por tipo de documento. */
  porTipoDocumento: boolean;
  /** true: busca los PDFs y extrae las autorizaciones (POS). */
  requiereSoportes: boolean;
  /** Texto único (cuando porTipoDocumento es false). */
  plantilla: string;
  /** Texto por tipo de documento (cuando porTipoDocumento es true). */
  plantillas: TemplateByDocType;
};

export type DevolucionesTemplates = Record<string, DevolucionTemplate>;

export type CodigoRespuestaLista = {
  id: string;
  codigo: string;
  facturas: string[];
};

export type CodigosRespuesta = {
  auto: boolean;
  porDefecto: string;
  listas: CodigoRespuestaLista[];
};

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
  /** Todos los PDFs de la factura (soporte y trámite), ordenados: -T primero. */
  pdfPaths: string[];
  fecha: string | null;
  docType: DocType;
  autorizaciones: string[];
  observacion: string;
  justificacion: string;
  nit: string;
  radicado: string;
  codigoDevolucion: string;
  codigoRespuesta: string;
  contrato: string;
  sources: ExtractionSource[];
  /** Avisos no bloqueantes: la fila se genera igual, pero conviene revisarla. */
  warnings: string[];
};

export type ProcessOptions = {
  glosas: TableData;
  plantillaHeaders: string[];
  pdfDir: string;
  templates: DevolucionesTemplates;
  codigosRespuesta: CodigosRespuesta;
  baseUrl: string;
  token: string;
  /** Modo por lotes: solo procesa las filas cuya factura existe en la carpeta. */
  onlyInFolder?: boolean;
};

export type ProcessSummary = {
  total: number;
  ok: number;
  failed: number;
  results: RowResult[];
  /** Facturas en la carpeta que están incompletas (sin trámite o sin soporte). */
  issues: ProcessIssue[];
};

export type ProcessIssue = {
  rowIndex: number;
  factura: string;
  motivo: string;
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

export const DEFAULT_CODIGO_RESPUESTA = "999";

/** Clave del comodín para códigos de devolución sin plantilla propia. */
export const GENERIC_CODE = "*";

function defaultDocTypeTemplates(): TemplateByDocType {
  return {
    CC: TEMPLATE_BODY,
    CN: TEMPLATE_BODY,
    RC: TEMPLATE_BODY,
    TI: TEMPLATE_BODY,
    OTRO: TEMPLATE_BODY,
  };
}

/**
 * Catálogo por defecto según la tabla de devoluciones de la Resolución 2284 de
 * 2023. Solo DE1601 usa plantillas por tipo de documento y extrae los soportes;
 * el resto usa un texto único. Las plantillas son editables desde la interfaz.
 */
export function defaultTemplates(): DevolucionesTemplates {
  const plantillas = defaultDocTypeTemplates();
  const single = (
    codigo: string,
    nombre: string,
    descripcion: string,
    plantilla: string,
  ): DevolucionTemplate => ({
    codigo,
    nombre,
    descripcion,
    porTipoDocumento: false,
    requiereSoportes: false,
    plantilla,
    plantillas,
  });

  return {
    DE1601: {
      codigo: "DE1601",
      nombre: "Persona corresponde a otro responsable de pago",
      descripcion:
        "La factura corresponde a una persona que pertenecía a otro responsable de pago en el momento de la atención",
      porTipoDocumento: true,
      requiereSoportes: true,
      plantilla: TEMPLATE_BODY,
      plantillas,
    },
    DE4401: single(
      "DE4401",
      "Profesional de IPS fuera de la red",
      "El profesional que ordenó el servicio o tecnología de salud facturado lo hizo desde una IPS que no hace parte de la red integral e integrada de la entidad responsable de pago",
      "No se acepta la devolución, toda vez que el profesional que ordenó el servicio o tecnología de salud facturado hace parte de la red integral e integrada de la Nueva EPS.",
    ),
    DE4402: single(
      "DE4402",
      "Profesional independiente fuera de la red",
      "El profesional independiente que ordenó el servicio o tecnología de salud no hace parte de la red integral e integrada de la entidad responsable de pago",
      "No se acepta la devolución, toda vez que el profesional independiente que ordenó el servicio o tecnología de salud hace parte de la red integral e integrada de la Nueva EPS.",
    ),
    DE5001: single(
      "DE5001",
      "Factura ya pagada en su totalidad",
      "La totalidad de la factura fue pagada por la entidad responsable de pago",
      "No se acepta la devolución, toda vez que la factura no ha sido pagada en su totalidad por la Nueva EPS.",
    ),
    DE5002: single(
      "DE5002",
      "Factura en trámite",
      "La factura ya fue radicada a la entidad responsable de pago y se encuentra en trámite",
      "No se acepta la devolución, toda vez que la factura no se encuentra en trámite de pago ante la Nueva EPS.",
    ),
    DE5601: single(
      "DE5601",
      "No radicación de soportes en 22 días hábiles",
      "El prestador no radica los soportes dentro de los veintidós (22) días hábiles siguientes a la fecha de expedición de la factura",
      "No se acepta la devolución, toda vez que los soportes de la factura fueron radicados dentro del término establecido en el artículo 5 de la Resolución 510 de 2022.",
    ),
    [GENERIC_CODE]: single(
      GENERIC_CODE,
      "Genérica (códigos sin plantilla)",
      "Se usa cuando el código de devolución no tiene una plantilla configurada",
      "No se acepta la devolución.",
    ),
  };
}

const TEMPLATES_KEY = "nuevaeps.devoluciones.templates.v3";
const LEGACY_TEMPLATES_KEY = "nuevaeps.templates.v1";
const OPTIONS_KEY = "nuevaeps.devoluciones.options.v3";
const CODIGOS_RESPUESTA_KEY = "nuevaeps.devoluciones.codigos-respuesta.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeTemplate(
  codigo: string,
  fallback: DevolucionTemplate | null,
  value: unknown,
): DevolucionTemplate {
  const base = fallback ?? defaultTemplates()[GENERIC_CODE];
  const source = isRecord(value) ? value : {};
  const plantillas = { ...base.plantillas };
  const stored = isRecord(source.plantillas) ? source.plantillas : {};
  for (const type of DOC_TYPES) {
    const text = stored[type];
    if (typeof text === "string") plantillas[type] = text;
  }
  return {
    codigo,
    nombre:
      typeof source.nombre === "string" && source.nombre.trim()
        ? source.nombre
        : base.nombre,
    descripcion:
      typeof source.descripcion === "string" ? source.descripcion : base.descripcion,
    porTipoDocumento:
      typeof source.porTipoDocumento === "boolean"
        ? source.porTipoDocumento
        : base.porTipoDocumento,
    requiereSoportes:
      typeof source.requiereSoportes === "boolean"
        ? source.requiereSoportes
        : base.requiereSoportes,
    plantilla: typeof source.plantilla === "string" ? source.plantilla : base.plantilla,
    plantillas,
  };
}

/** Lee las plantillas guardadas; completa con los códigos por defecto. */
export function loadTemplates(): DevolucionesTemplates {
  const defaults = defaultTemplates();
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (isRecord(parsed)) {
        const result: DevolucionesTemplates = {};
        for (const [codigo, def] of Object.entries(defaults)) {
          result[codigo] = normalizeTemplate(codigo, def, parsed[codigo]);
        }
        for (const [codigo, value] of Object.entries(parsed)) {
          if (!(codigo in result) && isRecord(value)) {
            result[codigo] = normalizeTemplate(codigo, null, value);
          }
        }
        return result;
      }
    } else {
      // Migración desde la versión anterior: las plantillas por tipo de
      // documento van a DE1601, que era su único uso.
      const legacy = localStorage.getItem(LEGACY_TEMPLATES_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy) as unknown;
        if (isRecord(parsed)) {
          const target = defaults.DE1601;
          for (const type of DOC_TYPES) {
            const text = parsed[type];
            if (typeof text === "string") target.plantillas[type] = text;
          }
          return defaults;
        }
      }
    }
  } catch {
    // Sin persistencia o datos corruptos: se usan los valores por defecto.
  }
  return defaults;
}

export function saveTemplates(templates: DevolucionesTemplates): void {
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export type DevolucionesOptions = {
  /** Modo por lotes: usa la carpeta como fuente de verdad y divide en chunks. */
  lotes: boolean;
  /** Facturas por lote (chunk). */
  chunkSize: number;
};

export function defaultOptions(): DevolucionesOptions {
  return { lotes: false, chunkSize: 50 };
}

export function loadOptions(): DevolucionesOptions {
  try {
    const raw = localStorage.getItem(OPTIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DevolucionesOptions>;
      const chunkSize =
        typeof parsed.chunkSize === "number" && Number.isFinite(parsed.chunkSize) && parsed.chunkSize >= 1
          ? Math.floor(parsed.chunkSize)
          : defaultOptions().chunkSize;
      return {
        lotes: parsed.lotes ?? false,
        chunkSize,
      };
    }
  } catch {
    // Sin persistencia o datos corruptos: se usan los valores por defecto.
  }
  return defaultOptions();
}

export function saveOptions(options: DevolucionesOptions): void {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function defaultCodigosRespuesta(): CodigosRespuesta {
  return { auto: true, porDefecto: DEFAULT_CODIGO_RESPUESTA, listas: [] };
}

export function loadCodigosRespuesta(): CodigosRespuesta {
  try {
    const raw = localStorage.getItem(CODIGOS_RESPUESTA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CodigosRespuesta>;
      const listas = Array.isArray(parsed.listas)
        ? parsed.listas
            .filter((lista): lista is CodigoRespuestaLista => isRecord(lista))
            .map((lista) => ({
              id: typeof lista.id === "string" ? lista.id : String(Math.random()),
              codigo: typeof lista.codigo === "string" ? lista.codigo : "",
              facturas: Array.isArray(lista.facturas)
                ? lista.facturas.filter((value): value is string => typeof value === "string")
                : [],
            }))
        : [];
      return {
        auto: parsed.auto ?? true,
        porDefecto: parsed.porDefecto ?? DEFAULT_CODIGO_RESPUESTA,
        listas,
      };
    }
  } catch {
    // Sin persistencia o datos corruptos: se usan los valores por defecto.
  }
  return defaultCodigosRespuesta();
}

export function saveCodigosRespuesta(config: CodigosRespuesta): void {
  try {
    localStorage.setItem(CODIGOS_RESPUESTA_KEY, JSON.stringify(config));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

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
  const text = value.trim();
  if (!text) return "";
  // Notación científica (celdas numéricas): 7.84828E+08 -> 784828.
  if (/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(text)) {
    const number = Number(text);
    if (Number.isFinite(number)) return String(Math.round(number));
  }
  // Tras «SJP» se toman todos los dígitos, ignorando espacios u otros separadores.
  const sjp = text.match(/SJP\s*([0-9][0-9\s]*)/i);
  const digits = sjp
    ? sjp[1].replace(/\D/g, "")
    : (text.match(/\d+/g)?.join("") ?? "");
  return digits.replace(/^0+/, "");
}

export function padFactura(value: string): string {
  const digits = facturaDigits(value);
  if (!digits) return value.trim();
  return `SJP${digits.padStart(10, "0")}`;
}

/**
 * Factura para las plantillas de salida: `SJP` + dígitos significativos, sin
 * rellenar con ceros a la izquierda (SJP749163, no SJP0000749163).
 */
export function facturaSalida(value: string): string {
  const digits = facturaDigits(value);
  if (!digits) return value.trim();
  return `SJP${digits}`;
}

/** ¿El nombre del archivo (sin extensión) corresponde al trámite de objeción (-T)? */
export function isTramiteName(stem: string): boolean {
  return /(?:^|[-_\s])T(?:$|[-_\s(])/i.test(stem);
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

/** Convierte el nombre de una columna en el nombre de variable usable en plantillas. */
export function columnToken(header: string): string {
  return header
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Variables fijas disponibles en cualquier plantilla. */
export const BUILTIN_VARIABLES: Array<{ token: string; help: string }> = [
  { token: "date", help: "fecha de la nota aclaratoria" },
  { token: "autorizaciones", help: "autorizaciones (POS) encontradas" },
  { token: "contrato", help: "Número de contrato (de la API)" },
  { token: "factura", help: "número de factura (ya formateado)" },
  { token: "radicado", help: "número de radicado" },
  { token: "nit", help: "NIT" },
  { token: "codigo", help: "código de devolución de la fila" },
  { token: "descripcion", help: "descripción de la nota aclaratoria" },
];

function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const value = vars[key.toLowerCase()];
    return value === undefined ? match : value;
  });
}


/** Busca la plantilla del código exacto; si no existe usa la genérica. */
export function resolveTemplate(
  templates: DevolucionesTemplates,
  codigo: string,
): { template: DevolucionTemplate; exact: boolean } {
  const code = codigo.trim().toUpperCase();
  if (code && templates[code]) return { template: templates[code], exact: true };
  return {
    template: templates[GENERIC_CODE] ?? defaultTemplates()[GENERIC_CODE],
    exact: false,
  };
}

/** Texto aplicable a una fila según el tipo de documento y la configuración. */
export function templateFor(
  template: DevolucionTemplate,
  docType: DocType,
): string {
  return template.porTipoDocumento
    ? template.plantillas[docType] ?? template.plantillas.OTRO
    : template.plantilla;
}

/** ¿La plantilla usa la variable {date}? */
export function usesDate(template: DevolucionTemplate, docType: DocType): boolean {
  return templateFor(template, docType).includes("{date}");
}

/** Código de respuesta según las listas de facturas; si no hay coincidencia, el por defecto. */
export function resolveCodigoRespuesta(
  config: CodigosRespuesta,
  facturaKey: string,
  facturaRaw: string,
): string {
  if (!config.auto) return "";
  const keys = new Set([facturaKey, facturaDigits(facturaRaw)]);
  for (const lista of config.listas) {
    const codigo = lista.codigo.trim();
    if (!codigo) continue;
    for (const factura of lista.facturas) {
      if (keys.has(facturaDigits(factura))) return codigo;
    }
  }
  return config.porDefecto;
}

/** ¿El error es de red/servidor caído (y no un error puntual de una factura)? */
function isConnectivityError(message: string): boolean {
  const text = message.toLowerCase();
  return [
    "no se pudo conectar",
    "no se pudo resolver",
    "timed out",
    "timeout",
    "connection refused",
    "connection reset",
    "no route",
    "network",
  ].some((needle) => text.includes(needle));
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

  const pdfPathsByKey = new Map<string, string[]>();
  const tramitesByKey = new Map<string, string[]>();
  const soportesByKey = new Map<string, string[]>();
  if (pdfDir) {
    const pdfs = await listPdfs(pdfDir);
    // Agrupa por los dígitos de la factura (ignora prefijo, ceros y sufijos como
    // «_2» o «-T (1)»). El trámite se detecta por el token «-T» en el nombre, así
    // queda delante del soporte al unir los lotes.
    for (const path of pdfs) {
      const key = facturaDigits(fileName(path));
      if (!key) continue;
      const tramites = tramitesByKey.get(key) ?? [];
      const soportes = soportesByKey.get(key) ?? [];
      if (isTramiteName(fileStem(path))) tramites.push(path);
      else soportes.push(path);
      tramitesByKey.set(key, tramites);
      soportesByKey.set(key, soportes);
      // Trámite primero, luego los soportes.
      pdfPathsByKey.set(key, [...tramites, ...soportes]);
    }
  }

  const onlyInFolder = options.onlyInFolder === true;
  type Candidate = {
    rowIndex: number;
    row: string[];
    factura: string;
    key: string;
    pdfPaths: string[];
  };
  const candidates: Candidate[] = [];
  const issues: ProcessIssue[] = [];
  for (let rowIndex = 0; rowIndex < glosas.rows.length; rowIndex += 1) {
    const row = glosas.rows[rowIndex];
    const factura = (row[colFactura] ?? "").trim();
    if (!factura) continue;
    const key = facturaDigits(factura);
    const pdfPaths = pdfPathsByKey.get(key) ?? [];
    if (onlyInFolder) {
      // La carpeta es la fuente de verdad: las facturas sin archivos se omiten.
      if (pdfPaths.length === 0) continue;
      // Una factura solo es válida si tiene el trámite (-T) Y sus soportes.
      const tramites = tramitesByKey.get(key) ?? [];
      const soportes = soportesByKey.get(key) ?? [];
      if (tramites.length === 0 || soportes.length === 0) {
        const facturaOutput = facturaSalida(factura);
        issues.push({
          rowIndex,
          factura: facturaOutput,
          motivo:
            tramites.length > 0
              ? "Factura incompleta: solo tiene trámite de objeción (-T); falta el soporte"
              : "Factura incompleta: solo tiene soportes; falta el trámite de objeción (-T)",
        });
        continue;
      }
    }
    candidates.push({ rowIndex, row, factura, key, pdfPaths });
  }

  const results: RowResult[] = [];
  const total = candidates.length;
  // Si la API no responde, se deja de intentar en cada fila para no demorar todo.
  let apiUnreachable = false;

  for (let index = 0; index < candidates.length; index += 1) {
    const { rowIndex, row, factura, key, pdfPaths } = candidates[index];
    const facturaOutput = facturaSalida(factura);
    const radicado = colRadicado >= 0 ? (row[colRadicado] ?? "").trim() : "";
    const nit = colNit >= 0 ? (row[colNit] ?? "").trim() : "";
    const codigoDevolucion = colCodigo >= 0 ? (row[colCodigo] ?? "").trim() : "";
    const descripcion = colDescripcion >= 0 ? (row[colDescripcion] ?? "") : "";
    const docType = detectDocType(descripcion);

    onProgress?.(index + 1, total, factura);

    const warnings: string[] = [];

    const resolved = resolveTemplate(options.templates, codigoDevolucion);
    const template = resolved.template;
    if (!resolved.exact) {
      warnings.push(
        `Código de devolución ${codigoDevolucion ? `«${codigoDevolucion}»` : "vacío"} sin plantilla; se usó la genérica`,
      );
    }

    let pdfPath: string | null = pdfPaths[0] ?? null;
    let fecha: string | null = extractFecha(descripcion);
    let autorizaciones: string[] = [];
    let sources: ExtractionSource[] = [];

    if (usesDate(template, docType) && !fecha) {
      warnings.push("Sin fecha en Descripcion_Nota_Aclaratoria");
    }

    // Cada problema se acumula como aviso: la fila se genera igual con lo que
    // se tenga, para que nunca quede el Excel vacío por un fallo parcial.
    if (template.requiereSoportes) {
      if (!pdfDir) {
        warnings.push("Este código requiere PDFs, pero no se eligió carpeta");
      } else if (pdfPaths.length === 0) {
        warnings.push("PDF no encontrado en la carpeta");
      } else {
        // Se leen todos los PDFs de la factura (soporte y trámite) y se juntan
        // las autorizaciones (POS): el POS puede estar en cualquiera de ellos.
        const sourceSet = new Set<ExtractionSource>();
        for (const path of pdfPaths) {
          try {
            const extraction = await extractFromPdf(path);
            for (const value of extraction.autorizaciones) {
              if (!autorizaciones.includes(value)) autorizaciones.push(value);
            }
            for (const source of extraction.sources) sourceSet.add(source);
          } catch (error) {
            warnings.push(`No se pudo leer ${fileName(path)}: ${error}`);
          }
        }
        sources = [...sourceSet];
        if (autorizaciones.length === 0) {
          warnings.push("Sin autorización (POS) en los PDFs de la factura");
        }
      }
    }

    let contrato = "";
    if (apiUnreachable) {
      warnings.push("Contrato no consultado (la API no responde)");
    } else {
      try {
        const response = await fetchFactura(
          { baseUrl: options.baseUrl, token: options.token },
          key,
        );
        contrato = contratoDe(response);
        if (!contrato) {
          warnings.push("La API no devolvió el número de contrato");
        }
      } catch (error) {
        const message = String(error);
        warnings.push(`No se pudo acceder a la API del contrato: ${message}`);
        if (isConnectivityError(message)) apiUnreachable = true;
      }
    }

    const body = templateFor(template, docType);
    // Variables de la fila: primero todas las columnas del Excel, luego las fijas
    // (que ganan si hay choque de nombre, p. ej. {contrato} = contrato de la API).
    const vars: Record<string, string> = {};
    for (let column = 0; column < glosas.headers.length; column += 1) {
      const token = columnToken(glosas.headers[column]);
      if (token) vars[token] = (row[column] ?? "").trim();
    }
    vars.date = fecha ?? "";
    vars.autorizaciones = formatAutorizaciones(autorizaciones);
    vars.contrato = contrato;
    vars.factura = facturaOutput;
    vars.radicado = radicado;
    vars.nit = nit;
    vars.codigo = codigoDevolucion;
    vars.descripcion = descripcion.trim();
    const message = fillTemplate(body, vars);
    const codigoRespuesta = resolveCodigoRespuesta(
      options.codigosRespuesta,
      key,
      factura,
    );

    results.push({
      rowIndex,
      factura,
      facturaOutput,
      pdfPath,
      pdfPaths,
      fecha,
      docType,
      autorizaciones,
      observacion: message,
      justificacion: message,
      nit,
      radicado,
      codigoDevolucion,
      codigoRespuesta,
      contrato,
      sources,
      warnings,
    });
  }

  const ok = results.filter((result) => result.warnings.length === 0).length;
  return { total, ok, failed: results.length - ok, results, issues };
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
    if (!result.observacion) continue;
    const row = rows[result.rowIndex];
    if (!row) continue;
    row[observacionIndex] = result.observacion;
  }

  return { name: sheetName, headers, rows };
}

export const HECHO_HEADER = "Hecho";
export const CHUNK_HEADER = "Chunk";
export const AVISO_HEADER = "Aviso_Proceso";

/**
 * Hoja de glosas para el modo por lotes: agrega las columnas «Hecho» (X en las
 * facturas incluidas en un chunk), «Chunk» (número de lote) y «Aviso_Proceso»
 * (advertencias para saber qué pasó con cada una).
 */
export function buildGlosasLotesSheet(
  glosas: TableData,
  results: RowResult[],
  sheetName: string,
  chunkByRow: Map<number, number>,
  issues: ProcessIssue[] = [],
): SheetOut {
  const headers = [...glosas.headers];
  const observacionColumn = findColumn(headers, ["Observacion_Auditoria", "Observacion Auditoria"]);
  const observacionIndex =
    observacionColumn >= 0 ? observacionColumn : headers.push("Observacion_Auditoria") - 1;
  const hechoIndex = headers.push(HECHO_HEADER) - 1;
  const chunkIndex = headers.push(CHUNK_HEADER) - 1;
  const avisoIndex = headers.push(AVISO_HEADER) - 1;

  const rows = glosas.rows.map((row) => {
    const copy = [...row];
    while (copy.length < headers.length) copy.push("");
    return copy;
  });

  for (const result of results) {
    const row = rows[result.rowIndex];
    if (!row) continue;
    if (result.observacion) row[observacionIndex] = result.observacion;
    row[hechoIndex] = "X";
    const chunk = chunkByRow.get(result.rowIndex);
    row[chunkIndex] = chunk ? `chunk ${chunk}` : "";
    row[avisoIndex] = result.warnings.join(" · ");
  }

  // Facturas incompletas (solo trámite o solo soportes): no se marcan como
  // hechas y el motivo queda en «Aviso_Proceso».
  for (const issue of issues) {
    const row = rows[issue.rowIndex];
    if (!row) continue;
    row[hechoIndex] = "";
    row[chunkIndex] = "";
    row[avisoIndex] = issue.motivo;
  }

  return { name: sheetName, headers, rows };
}

/** Divide los resultados en lotes de a lo sumo `size` facturas. */
export function chunkResults(results: RowResult[], size: number): RowResult[][] {
  const limit = Math.max(1, Math.floor(size) || 1);
  const chunks: RowResult[][] = [];
  for (let index = 0; index < results.length; index += limit) {
    chunks.push(results.slice(index, index + limit));
  }
  return chunks;
}

/** Une un directorio con un nombre respetando el separador de la plataforma. */
export function joinPath(dir: string, name: string): string {
  const separator = dir.includes("\\") ? "\\" : "/";
  return `${dir.replace(/[\\/]+$/, "")}${separator}${name}`;
}

export function buildPlantillaSheet(
  plantillaHeaders: string[],
  results: RowResult[],
): SheetOut {
  const headers = plantillaHeaders.length > 0 ? plantillaHeaders : PLANTILLA_HEADERS;
  const rows: string[][] = [];

  for (const result of results) {
    const row = new Array(headers.length).fill("");
    const set = (candidates: string[], value: string) => {
      const index = findColumn(headers, candidates);
      if (index >= 0) row[index] = value;
    };
    set(["Nit"], result.nit);
    set(["Numero Radicado", "Numero_Radicacion"], result.radicado);
    set(["Numero Factura", "Numero_Factura"], result.facturaOutput);
    set(["Codigo Devolucion/Glosa", "Codigo_Glosa_Dev"], result.codigoDevolucion);
    set(["Codigo Respuesta"], result.codigoRespuesta);
    set(["Numero Contrato", "Numero_Contrato", "Contrato"], result.contrato);
    set(["Justificacion"], result.justificacion);
    rows.push(row);
  }

  return { name: "Respuestas", headers, rows };
}

export function buildReportSheet(results: RowResult[], issues: ProcessIssue[] = []): SheetOut {
  const rows: string[][] = [];
  for (const issue of issues) {
    rows.push([issue.factura, "Factura incompleta", issue.motivo]);
  }
  for (const result of results) {
    for (const warning of result.warnings) {
      rows.push([
        result.facturaOutput || result.factura,
        warning,
        result.pdfPath ?? "—",
      ]);
    }
  }
  return { name: "Avisos", headers: REPORT_HEADERS, rows };
}
