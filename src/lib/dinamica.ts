import { invoke } from "@tauri-apps/api/core";
import type { TableData } from "./excel";
import { facturaDigits, findColumn, padFactura } from "./nuevaeps";

/**
 * Cargue masivo de **recepción de objeción** para Dinámica Gerencial.
 *
 * Toma el Excel de glosas/devoluciones de la EPS y arma la hoja `OBJECIONES`
 * (columnas exactas, tipos fecha/número) para importarla con la utilidad
 * «Archivo Objeciones y Trámites». El módulo es solo para devoluciones (DE…).
 */

/** Orden y nombres exactos de las columnas del archivo de recepción. */
export const OBJECIONES_HEADERS = [
  "CDCONSEC",
  "CDFECDOC",
  "CRNCXC",
  "CROFECOBJ",
  "CROREFERE",
  "CROOBSERV",
  "CROCLAOBJ",
  "GENUSUARIO4",
  "CRNCONOBJ",
  "SLNSERPRO",
  "IDRIPS",
  "CTNCENCOS",
  "CROVALOBJ",
  "CRDOBSERV",
] as const;

/** Nombre de la hoja que espera la utilidad de Dinámica Gerencial. */
export const OBJECIONES_SHEET = "OBJECIONES";

/** Notación interna de referencia para devoluciones. */
export const REFERENCIA_DEVOLUCION = "DEV";

/** Clase de objeción por defecto: 2 = Primera Devolución. */
export const CLASE_DEVOLUCION = "2";

const FACTURA_CANDIDATES = ["Numero_Factura", "Numero Factura", "Factura"];
const CODIGO_CANDIDATES = ["Codigo_Glosa_Dev", "Codigo Devolucion/Glosa", "Codigo_Glosa"];
const DESC_CANDIDATES = [
  "Descripcion_Nota_Aclaratoria",
  "Descripcion Nota Aclaratoria",
  "Descripcion",
];
const FECHA_CANDIDATES = ["Fecha_Hora_Glosa", "Fecha Hora Glosa", "Fecha_Glosa", "Fecha"];
const VALOR_CANDIDATES = ["Valor_Total_Factura", "Valor Total Factura", "Valor_Factura"];

/** Celda tipada: el backend Rust la escribe como texto, número o fecha reales. */
export type Cell =
  | { kind: "text"; value: string }
  | { kind: "number"; value: number }
  | { kind: "date"; value: string };

export type TypedSheet = {
  name: string;
  headers: string[];
  rows: Cell[][];
};

export type ObjecionesOptions = {
  /** Cédula del usuario que carga (GENUSUARIO4). */
  usuario: string;
  /** Centro de costos (CTNCENCOS); vacío para no enviarlo. */
  ctnCencos: string;
  /** Anteponer el código a la descripción en las observaciones. */
  obsConCodigo: boolean;
};

export type ObjecionRow = {
  /** Fila original del Excel (1-based, contando el encabezado). */
  rowIndex: number;
  facturaRaw: string;
  /** Factura normalizada a SJP + 10 dígitos. */
  factura: string;
  codigo: string;
  descripcion: string;
  /** Fecha de la objeción en ISO `yyyy-mm-dd` (vacía si no se pudo leer). */
  fechaObj: string;
  valorTotal: number;
  /** Consecutivo de la recepción; las facturas repetidas comparten el mismo. */
  consec: number;
};

export type ObjecionesBuild = {
  /** Filas incluidas (solo devoluciones con factura). */
  included: ObjecionRow[];
  /** Filas omitidas por no ser devolución (código que no empieza por DE). */
  omitted: Array<{ rowIndex: number; factura: string; codigo: string }>;
  /** Columnas que no se encontraron en el Excel. */
  missing: string[];
  /** Filas incluidas sin fecha de objeción legible. */
  sinFecha: number;
  /** Suma de los valores de las filas incluidas. */
  totalValor: number;
};

/** Extrae `yyyy-mm-dd` de fechas ISO (`2025-10-24 12:57:36.707000 UTC`) o `dd/mm/yyyy`. */
export function parseIsoDate(value: string): string {
  const text = (value ?? "").trim();
  if (!text) return "";
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const slash = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slash) {
    const day = slash[1].padStart(2, "0");
    const month = slash[2].padStart(2, "0");
    return `${slash[3]}-${month}-${day}`;
  }
  return "";
}

/** Convierte «2.081.627,00», «2081627.00», etc. a número (0 si no se puede). */
export function parseNumber(value: string): number {
  let text = (value ?? "").trim();
  if (!text) return 0;
  text = text.replace(/[^\d.,-]/g, "");
  const hasComma = text.includes(",");
  const hasDot = text.includes(".");
  if (hasComma && hasDot) {
    if (text.lastIndexOf(",") > text.lastIndexOf(".")) {
      text = text.replace(/\./g, "").replace(",", ".");
    } else {
      text = text.replace(/,/g, "");
    }
  } else if (hasComma) {
    text = text.replace(",", ".");
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : 0;
}

/** Fecha de hoy en ISO `yyyy-mm-dd`. */
export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Texto de observaciones: con o sin el código antepuesto. */
export function obsText(codigo: string, descripcion: string, conCodigo: boolean): string {
  const code = codigo.trim();
  const text = descripcion.trim();
  if (!conCodigo || !code) return text;
  return text ? `${code}- ${text}` : `${code}-`;
}

/**
 * Lee el Excel de glosas/devoluciones y arma las filas de la recepción.
 * Solo se incluyen devoluciones (código que empieza por «DE»).
 */
export function buildObjeciones(data: TableData): ObjecionesBuild {
  const colFactura = findColumn(data.headers, FACTURA_CANDIDATES);
  const colCodigo = findColumn(data.headers, CODIGO_CANDIDATES);
  const colDesc = findColumn(data.headers, DESC_CANDIDATES);
  const colFecha = findColumn(data.headers, FECHA_CANDIDATES);
  const colValor = findColumn(data.headers, VALOR_CANDIDATES);

  const missing: string[] = [];
  if (colFactura < 0) missing.push("Numero_Factura");
  if (colCodigo < 0) missing.push("Codigo_Glosa_Dev");
  if (colDesc < 0) missing.push("Descripcion_Nota_Aclaratoria");
  if (colFecha < 0) missing.push("Fecha_Hora_Glosa");
  if (colValor < 0) missing.push("Valor_Total_Factura");

  const consecByKey = new Map<string, number>();
  let nextConsec = 1;
  const included: ObjecionRow[] = [];
  const omitted: ObjecionesBuild["omitted"] = [];

  data.rows.forEach((row, index) => {
    const facturaRaw = colFactura >= 0 ? (row[colFactura] ?? "").trim() : "";
    if (!facturaRaw) return;
    const codigo = colCodigo >= 0 ? (row[colCodigo] ?? "").trim() : "";
    if (!/^DE/i.test(codigo)) {
      omitted.push({ rowIndex: index + 2, factura: padFactura(facturaRaw), codigo });
      return;
    }
    const key = facturaDigits(facturaRaw);
    if (!consecByKey.has(key)) consecByKey.set(key, nextConsec++);
    included.push({
      rowIndex: index + 2,
      facturaRaw,
      factura: padFactura(facturaRaw),
      codigo,
      descripcion: colDesc >= 0 ? (row[colDesc] ?? "").trim() : "",
      fechaObj: colFecha >= 0 ? parseIsoDate(row[colFecha] ?? "") : "",
      valorTotal: colValor >= 0 ? parseNumber(row[colValor] ?? "") : 0,
      consec: consecByKey.get(key) ?? 0,
    });
  });

  const sinFecha = included.filter((row) => !row.fechaObj).length;
  const totalValor = included.reduce((sum, row) => sum + row.valorTotal, 0);
  return { included, omitted, missing, sinFecha, totalValor };
}

function text(value: string): Cell {
  return { kind: "text", value };
}

function date(value: string): Cell {
  return { kind: "date", value };
}

/**
 * Construye la hoja `OBJECIONES` con las 14 columnas en su orden exacto.
 * `hoy` es la fecha del cargue (CDFECDOC); se puede fijar para pruebas.
 */
export function buildObjecionesSheet(
  build: ObjecionesBuild,
  options: ObjecionesOptions,
  hoy = todayIso(),
): TypedSheet {
  const usuario = options.usuario.trim();
  const ctnCencos = options.ctnCencos.trim();
  const rows: Cell[][] = build.included.map((row) => {
    const obs = obsText(row.codigo, row.descripcion, options.obsConCodigo);
    return [
      text(String(row.consec)), // CDCONSEC
      date(hoy), // CDFECDOC (fecha del cargue)
      text(row.factura), // CRNCXC
      row.fechaObj ? date(row.fechaObj) : text(""), // CROFECOBJ
      text(REFERENCIA_DEVOLUCION), // CROREFERE
      text(obs), // CROOBSERV
      text(CLASE_DEVOLUCION), // CROCLAOBJ
      text(usuario), // GENUSUARIO4
      text(row.codigo), // CRNCONOBJ
      text(""), // SLNSERPRO (no aplica en devolución)
      text(""), // IDRIPS
      text(ctnCencos), // CTNCENCOS (centro de costos, configurable)
      { kind: "number", value: row.valorTotal }, // CROVALOBJ
      text(obs), // CRDOBSERV
    ];
  });

  return { name: OBJECIONES_SHEET, headers: [...OBJECIONES_HEADERS], rows };
}

/** Escribe un Excel con celdas tipadas (texto, número y fecha reales). */
export function writeTypedXlsx(path: string, sheets: TypedSheet[]): Promise<void> {
  return invoke("write_typed_xlsx", { path, sheets });
}

const USUARIO_KEY = "dinamica.recepcion.usuario.v1";
const OBS_CODIGO_KEY = "dinamica.recepcion.obs-codigo.v1";
const CTNCENCOS_KEY = "dinamica.recepcion.ctncencos.v1";

export function loadUsuario(): string {
  try {
    return localStorage.getItem(USUARIO_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveUsuario(value: string): void {
  try {
    localStorage.setItem(USUARIO_KEY, value);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function loadObsConCodigo(): boolean {
  try {
    const stored = localStorage.getItem(OBS_CODIGO_KEY);
    return stored === null ? true : stored === "1";
  } catch {
    return true;
  }
}

export function saveObsConCodigo(value: boolean): void {
  try {
    localStorage.setItem(OBS_CODIGO_KEY, value ? "1" : "0");
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function loadCtnCencos(): string {
  try {
    return localStorage.getItem(CTNCENCOS_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveCtnCencos(value: string): void {
  try {
    localStorage.setItem(CTNCENCOS_KEY, value);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

/* -------------------------------------------------------------------------- */
/* Trámites de objeción                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Orden y nombres exactos de las columnas del archivo `TRAMITES`.
 * `CRNRECOBJC` y `CRNRECOBJD` son OIDs internos de Dinámica Gerencial: por ahora
 * se generan en blanco y se completan después.
 */
export const TRAMITES_HEADERS = [
  "CDCONSEC",
  "CDFECDOC",
  "CRNRECOBJC",
  "CTOOBSERV",
  "CRNRECOBJD",
  "CRNCONOBJ",
  "CTDVALACE",
  "GENTERCER",
  "CTDOBSERV",
] as const;

/** Nombre de la hoja que espera la utilidad de Dinámica Gerencial. */
export const TRAMITES_SHEET = "TRAMITES";

/** Códigos de devolución que llevan trámite. */
export const TRAMITES_CODIGOS = ["DE1601", "DE4401"] as const;

/** Concepto de trámite por defecto (código de respuesta). */
export const TRAMITES_CONCEPTO_DEFAULT = "RE9901";

const TRAMITE_CODIGO_CANDIDATES = ["Codigo_Glosa_Dev", "Codigo Devolucion/Glosa", "Codigo_Glosa"];
const TRAMITE_VALOR_CANDIDATES = [
  "Valor_Aceptado_Glosa_Dev",
  "Valor Aceptado Glosa Dev",
  "Valor_Aceptado",
];
const TRAMITE_NIT_CANDIDATES = ["NIT_Prestador", "Nit", "NIT"];

export type TramiteRow = {
  /** Fila original del Excel (1-based, contando el encabezado). */
  rowIndex: number;
  /** Factura normalizada a SJP + 10 dígitos. */
  factura: string;
  codigo: string;
  valorAceptado: number;
  nit: string;
};

export type TramitesBuild = {
  /** Filas incluidas (devoluciones DE1601 / DE4401 con factura). */
  included: TramiteRow[];
  /** Filas omitidas por no ser una devolución con trámite. */
  omitted: Array<{ rowIndex: number; factura: string; codigo: string }>;
  /** Columnas que no se encontraron en el Excel. */
  missing: string[];
  /** Suma de los valores aceptados de las filas incluidas. */
  totalAceptado: number;
};

export type TramitesOptions = {
  /** Código del concepto de trámite (CRNCONOBJ), ej. RE9901. */
  concepto: string;
  /** Texto fijo de observaciones, igual en CTOOBSERV y CTDOBSERV. */
  observaciones: string;
};

/**
 * Lee el Excel de glosas/devoluciones y arma las filas del trámite.
 * Solo se incluyen devoluciones DE1601 y DE4401.
 */
export function buildTramites(data: TableData): TramitesBuild {
  const colFactura = findColumn(data.headers, FACTURA_CANDIDATES);
  const colCodigo = findColumn(data.headers, TRAMITE_CODIGO_CANDIDATES);
  const colValor = findColumn(data.headers, TRAMITE_VALOR_CANDIDATES);
  const colNit = findColumn(data.headers, TRAMITE_NIT_CANDIDATES);

  const missing: string[] = [];
  if (colFactura < 0) missing.push("Numero_Factura");
  if (colCodigo < 0) missing.push("Codigo_Glosa_Dev");
  if (colValor < 0) missing.push("Valor_Aceptado_Glosa_Dev");
  if (colNit < 0) missing.push("NIT_Prestador");

  const codes = new Set<string>(TRAMITES_CODIGOS.map((code) => code.toUpperCase()));
  const included: TramiteRow[] = [];
  const omitted: TramitesBuild["omitted"] = [];

  data.rows.forEach((row, index) => {
    const facturaRaw = colFactura >= 0 ? (row[colFactura] ?? "").trim() : "";
    if (!facturaRaw) return;
    const codigo = colCodigo >= 0 ? (row[colCodigo] ?? "").trim() : "";
    if (!codes.has(codigo.toUpperCase())) {
      omitted.push({ rowIndex: index + 2, factura: padFactura(facturaRaw), codigo });
      return;
    }
    included.push({
      rowIndex: index + 2,
      factura: padFactura(facturaRaw),
      codigo,
      valorAceptado: colValor >= 0 ? parseNumber(row[colValor] ?? "") : 0,
      nit: colNit >= 0 ? (row[colNit] ?? "").trim() : "",
    });
  });

  const totalAceptado = included.reduce((sum, row) => sum + row.valorAceptado, 0);
  return { included, omitted, missing, totalAceptado };
}

/**
 * Construye la hoja `TRAMITES` con las columnas en su orden exacto.
 * `hoy` es la fecha del documento (CDFECDOC); se puede fijar para pruebas.
 */
export function buildTramitesSheet(
  build: TramitesBuild,
  options: TramitesOptions,
  hoy = todayIso(),
): TypedSheet {
  const concepto = options.concepto.trim();
  const observaciones = options.observaciones.trim();
  const rows: Cell[][] = build.included.map((row, index) => [
    text(String(index + 1)), // CDCONSEC (consecutivo de control)
    date(hoy), // CDFECDOC (fecha del documento)
    text(""), // CRNRECOBJC (OID de la recepción de objeción, pendiente)
    text(observaciones), // CTOOBSERV
    text(""), // CRNRECOBJD (OID del detalle, pendiente)
    text(concepto), // CRNCONOBJ (concepto de trámite)
    { kind: "number", value: row.valorAceptado }, // CTDVALACE (valor aceptado)
    text(row.nit), // GENTERCER (NIT del prestador)
    text(observaciones), // CTDOBSERV
  ]);

  return { name: TRAMITES_SHEET, headers: [...TRAMITES_HEADERS], rows };
}

const TRAMITES_CONCEPTO_KEY = "dinamica.tramites.concepto.v1";
const TRAMITES_OBS_KEY = "dinamica.tramites.observaciones.v1";

export function loadTramiteConcepto(): string {
  try {
    return localStorage.getItem(TRAMITES_CONCEPTO_KEY) ?? TRAMITES_CONCEPTO_DEFAULT;
  } catch {
    return TRAMITES_CONCEPTO_DEFAULT;
  }
}

export function saveTramiteConcepto(value: string): void {
  try {
    localStorage.setItem(TRAMITES_CONCEPTO_KEY, value);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function loadTramiteObservaciones(): string {
  try {
    return localStorage.getItem(TRAMITES_OBS_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveTramiteObservaciones(value: string): void {
  try {
    localStorage.setItem(TRAMITES_OBS_KEY, value);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}
