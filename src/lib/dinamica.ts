import { invoke } from "@tauri-apps/api/core";
import type { TableData } from "./excel";
import { fetchFactura, fetchIdRips, type ApiConfig } from "./facturacion";
import { facturaDigits, findColumn, padFactura } from "./nuevaeps";

/**
 * Cargue masivo de **recepción de objeción** para Dinámica Gerencial.
 *
 * Toma el Excel de glosas/devoluciones de la EPS y arma la hoja `OBJECIONES`
 * (columnas exactas, tipos fecha/número) para importarla con la utilidad
 * «Archivo Objeciones y Trámites».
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

/** Valores globales por defecto de la recepción. */
export const DEFAULT_GI = "GI";
export const DEFAULT_CLASE = "1";

/** Notación interna de referencia para devoluciones (se conserva por compatibilidad). */
export const REFERENCIA_DEVOLUCION = "DEV";

/** Clase de objeción por defecto. */
export const CLASE_DEVOLUCION = "2";

const FACTURA_CANDIDATES = ["Numero_Factura", "Numero Factura", "Factura", "Num_Factura"];
const CODIGO_CANDIDATES = [
  "Codigo_Glosa_Dev",
  "Codigo Devolucion/Glosa",
  "Codigo_Glosa",
  "Codigo Objecion",
  "Codigo Objeción",
];
const DESC_CANDIDATES = [
  "Descripcion_Nota_Aclaratoria",
  "Descripcion Nota Aclaratoria",
  "Descripcion",
  "Descripción",
  "Observacion",
  "Observación",
  "Observaciones",
  "Detalle",
  "Motivo",
];
const VALOR_CANDIDATES = [
  "Valor_Total_Factura",
  "Valor Total Factura",
  "Valor_Factura",
  "Valor Objetado",
  "Valor_Objetado",
  "Valor Objecion",
  "Valor Objeción",
  "Valor_Objecion",
  "Valor_Glosa",
  "Valor Glosa",
  "Valor",
];
const CUPS_CANDIDATES = [
  "CUPS/CUM",
  "CUPS / CUM",
  "Cups/Cum",
  "CUPS",
  "CUM",
  "Codigo_Procedimiento",
  "Codigo Procedimiento",
  "Código Procedimiento",
  "Codigo_CUPS",
  "Codigo CUPS",
  "Cod_CUPS",
];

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

/* -------------------------------------------------------------------------- */
/* Recepción de objeciones (OBJECIONES)                                        */
/* -------------------------------------------------------------------------- */

/** Índice de la columna del Excel de entrada para cada dato que se necesita. */
export type MappingConfig = {
  factura: number;
  codigo: number;
  cups: number;
  valor: number;
  observacion: number;
};

export type MappingField = keyof MappingConfig;

export const OBJECIONES_MAPPING_FIELDS: Array<{
  key: MappingField;
  label: string;
  required: boolean;
}> = [
  { key: "factura", label: "Factura", required: true },
  { key: "codigo", label: "Código objeción (CRNCONOBJ)", required: true },
  { key: "cups", label: "Código procedimiento (CUPS/CUM)", required: true },
  { key: "valor", label: "Valor objetado (CROVALOBJ)", required: true },
  { key: "observacion", label: "Observación (CRDOBSERV)", required: false },
];

export const EMPTY_MAPPING: MappingConfig = {
  factura: -1,
  codigo: -1,
  cups: -1,
  valor: -1,
  observacion: -1,
};

/** Detecta automáticamente las columnas más probables según sus encabezados. */
export function detectMapping(headers: string[]): MappingConfig {
  return {
    factura: findColumn(headers, FACTURA_CANDIDATES),
    codigo: findColumn(headers, CODIGO_CANDIDATES),
    cups: findColumn(headers, CUPS_CANDIDATES),
    valor: findColumn(headers, VALOR_CANDIDATES),
    observacion: findColumn(headers, DESC_CANDIDATES),
  };
}

/** Regla para un grupo de facturas: sobrescribe GI, clase y/o fecha. */
export type GrupoConfig = {
  id: string;
  facturasText: string;
  gi: string;
  clase: string;
  fecha: string;
};

export type GlobalObjecionesConfig = {
  gi: string;
  clase: string;
  fecha: string;
};

export type ObjecionesOptions = {
  /** Cédula del usuario que carga (GENUSUARIO4). */
  usuario: string;
  /** Centro de costos (CTNCENCOS); vacío para no enviarlo. */
  ctnCencos: string;
  /** Nombres personalizados de las 14 columnas de salida. */
  headers?: string[];
  /** Fecha del cargue (CDFECDOC); se puede fijar para pruebas. */
  hoy?: string;
};

export type ObjecionRow = {
  /** Fila original del Excel (1-based, contando el encabezado). */
  rowIndex: number;
  facturaRaw: string;
  /** Factura normalizada a SJP + 10 dígitos. */
  factura: string;
  /** Clave normalizada por dígitos para agrupar y cruzar. */
  facturaKey: string;
  codigo: string;
  /** Código de procedimiento del Excel; se cruza contra CUPS/CUM de ID-RIPS. */
  cups: string;
  /** Valor objetado. */
  valor: number;
  /** Observación del Excel (va a CRDOBSERV). */
  observacion: string;
  /** GI efectivo (del grupo o global). */
  gi: string;
  /** Clase efectiva (del grupo o global). */
  clase: string;
  /** Fecha de objeción ISO `yyyy-mm-dd` (del grupo o global). */
  fecha: string;
};

export type ObjecionesBuild = {
  /** Filas incluidas (todas las que tienen factura). */
  included: ObjecionRow[];
  /** Campos obligatorios sin mapear. */
  missing: string[];
  /** Filas sin factura que se ignoraron. */
  skippedRows: number;
  /** Número de facturas distintas. */
  facturas: number;
  /** Filas incluidas sin fecha de objeción configurada. */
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

function facturaKeyOf(value: string): string {
  const digits = facturaDigits(value);
  return digits || value.trim().toUpperCase();
}

/** Extrae las claves de factura de un texto pegado (flexible: líneas, comas, espacios). */
export function parseFacturasList(text: string): Set<string> {
  const keys = new Set<string>();
  for (const token of (text ?? "").split(/[\s,;|]+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const key = facturaKeyOf(trimmed);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * Lee el Excel de glosas/devoluciones y arma las filas de la recepción.
 * Incluye todas las filas con factura (sin importar el prefijo del código) y
 * aplica los grupos de facturas para GI, clase y fecha.
 */
export function buildObjeciones(
  data: TableData,
  mapping: MappingConfig,
  groups: GrupoConfig[],
  globals: GlobalObjecionesConfig,
): ObjecionesBuild {
  const missing: string[] = [];
  for (const field of OBJECIONES_MAPPING_FIELDS) {
    if (!field.required) continue;
    const index = mapping[field.key];
    if (index < 0 || index >= data.headers.length) missing.push(field.label);
  }
  if (missing.length > 0) {
    return {
      included: [],
      missing,
      skippedRows: 0,
      facturas: 0,
      sinFecha: 0,
      totalValor: 0,
    };
  }

  const obsIndex =
    mapping.observacion >= 0 && mapping.observacion < data.headers.length
      ? mapping.observacion
      : -1;

  const groupByFactura = new Map<string, GrupoConfig>();
  for (const group of groups) {
    for (const key of parseFacturasList(group.facturasText)) {
      groupByFactura.set(key, group);
    }
  }

  const globalGi = globals.gi.trim();
  const globalClase = globals.clase.trim();
  const globalFecha = globals.fecha.trim();

  const included: ObjecionRow[] = [];
  let skippedRows = 0;
  data.rows.forEach((row, index) => {
    const facturaRaw = (row[mapping.factura] ?? "").trim();
    if (!facturaRaw) {
      skippedRows += 1;
      return;
    }
    const key = facturaKeyOf(facturaRaw);
    if (!key) {
      skippedRows += 1;
      return;
    }
    const group = groupByFactura.get(key);
    const gi = (group?.gi ?? "").trim() || globalGi;
    const clase = (group?.clase ?? "").trim() || globalClase;
    const fecha = (group?.fecha ?? "").trim() || globalFecha;
    included.push({
      rowIndex: index + 2,
      facturaRaw,
      factura: padFactura(facturaRaw),
      facturaKey: key,
      codigo: (row[mapping.codigo] ?? "").trim(),
      cups: (row[mapping.cups] ?? "").trim(),
      valor: parseNumber(row[mapping.valor] ?? ""),
      observacion: obsIndex >= 0 ? (row[obsIndex] ?? "").trim() : "",
      gi,
      clase,
      fecha,
    });
  });

  const facturas = new Set(included.map((row) => row.facturaKey)).size;
  const sinFecha = included.filter((row) => !row.fecha).length;
  const totalValor = included.reduce((sum, row) => sum + row.valor, 0);
  return { included, missing, skippedRows, facturas, sinFecha, totalValor };
}

export type ResolvedObjecionRow = ObjecionRow & {
  /** radNum de la factura (API de factura). */
  radNum: string;
  /** POSITION del servicio que cruzó por CUPS/CUM (va en la columna IDRIPS). */
  idRips: string;
  /** `{GI}-RAD{radNum}` (va en CROOBSERV). */
  croObserv: string;
};

export type PendingInvoice = {
  factura: string;
  rowCount: number;
  reasons: string[];
};

export type ObjecionesResolution = {
  validRows: ResolvedObjecionRow[];
  pendingRows: ResolvedObjecionRow[];
  pending: PendingInvoice[];
  totalFacturas: number;
  processedFacturas: number;
  cancelled: boolean;
};

type FacturaOutcome = {
  services: Record<string, unknown>[];
  idError: string | null;
  radNum: string;
  radError: string | null;
};

function textOf(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function serviceValue(
  service: Record<string, unknown>,
  names: string[],
): unknown {
  const keys = Object.keys(service);
  for (const name of names) {
    const target = name.trim().toUpperCase();
    const key = keys.find((candidate) => candidate.trim().toUpperCase() === target);
    if (key !== undefined) return service[key];
  }
  return undefined;
}

function normalizeCode(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function rawPosition(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") return String(value);
  return String(value).trim();
}

/**
 * Detecta cuando el campo `ID RIPS` del servicio dice «APLICADO». En ese caso
 * no se puede tomar el `POSITION` de ese servicio y la factura va a pendientes.
 * Valores negados como «NO APLICADO» o «SIN APLICADO» no cuentan como aplicado.
 */
function idRipsSaysApplied(service: Record<string, unknown>): boolean {
  const value = normalizeCode(
    textOf(serviceValue(service, ["ID RIPS", "IDRIPS", "ID_RIPS"])),
  );
  if (!value) return false;
  if (/\b(?:NO|SIN)\s+APLICAD/.test(value)) return false;
  return /\bAPLICAD[OA]S?\b/.test(value);
}

async function fetchFacturaOutcome(
  config: ApiConfig,
  factura: string,
): Promise<FacturaOutcome> {
  const [idSettled, factSettled] = await Promise.allSettled([
    fetchIdRips(config, factura),
    fetchFactura(config, factura),
  ]);

  let services: Record<string, unknown>[] = [];
  let idError: string | null = null;
  if (idSettled.status === "rejected") {
    idError = `ID-RIPS: ${String(idSettled.reason)}`;
  } else {
    const response = idSettled.value;
    if (response.status === 404) {
      idError = response.error || "Factura no encontrada en ID-RIPS.";
    } else if (response.error || response.status >= 400) {
      idError =
        response.error ||
        `ID-RIPS: la API respondió ${response.status}.`;
    } else {
      const payload = response.body as
        | { data?: { arr?: unknown } | null }
        | null
        | undefined;
      const raw = payload?.data?.arr;
      const list = Array.isArray(raw) ? raw : [];
      services = list.filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null && !Array.isArray(item),
      );
      if (services.length === 0) idError = "ID-RIPS no devolvió servicios.";
    }
  }

  let radNum = "";
  let radError: string | null = null;
  if (factSettled.status === "rejected") {
    radError = `Factura/radNum: ${String(factSettled.reason)}`;
  } else {
    radNum = textOf(factSettled.value?.data?.radNum);
    if (!radNum) radError = "La factura no trajo radNum.";
  }

  return { services, idError, radNum, radError };
}

function resolveRow(
  outcome: FacturaOutcome,
  row: ObjecionRow,
): { resolved: ResolvedObjecionRow; reason: string } {
  const base: ResolvedObjecionRow = {
    ...row,
    radNum: outcome.radNum,
    idRips: "",
    croObserv: outcome.radNum ? `${row.gi}-RAD${outcome.radNum}` : "",
  };

  if (outcome.idError) return { resolved: base, reason: "" };

  const code = normalizeCode(row.cups);
  if (!code) {
    return {
      resolved: base,
      reason: `Fila ${row.rowIndex}: CUPS/CUM vacío en el Excel.`,
    };
  }

  const matches = outcome.services.filter(
    (service) =>
      normalizeCode(
        textOf(serviceValue(service, ["CUPS/CUM", "CUPS"])),
      ) === code,
  );
  if (matches.length === 0) {
    return {
      resolved: base,
      reason: `Fila ${row.rowIndex}: CUPS/CUM ${row.cups} no existe en ID-RIPS.`,
    };
  }

  if (matches.some((service) => idRipsSaysApplied(service))) {
    return {
      resolved: base,
      reason: `Fila ${row.rowIndex}: el campo ID RIPS dice APLICADO para CUPS/CUM ${row.cups}; no se toma POSITION.`,
    };
  }

  const position = rawPosition(serviceValue(matches[0], ["POSITION"]));
  return {
    resolved: { ...base, idRips: position },
    reason: "",
  };
}

/**
 * Consulta ID-RIPS y la factura (radNum) por cada factura única, cruza el
 * código de procedimiento contra `CUPS/CUM` y deja en `IDRIPS` el `POSITION`
 * del servicio coincidente. Si el campo ID RIPS dice APLICADO no se toma el
 * POSITION y la factura va a pendientes, igual que ante cualquier fallo.
 */
export async function resolveObjeciones(
  rows: ObjecionRow[],
  config: ApiConfig,
  options: {
    concurrency?: number;
    onProgress?: (done: number, total: number) => void;
    shouldCancel?: () => boolean;
  } = {},
): Promise<ObjecionesResolution> {
  const grouped = new Map<string, { factura: string; rows: ObjecionRow[] }>();
  for (const row of rows) {
    const existing = grouped.get(row.factura);
    if (existing) existing.rows.push(row);
    else grouped.set(row.factura, { factura: row.factura, rows: [row] });
  }
  const entries = [...grouped.values()];
  const total = entries.length;
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const outcomes = new Map<string, FacturaOutcome>();
  let cursor = 0;
  let done = 0;
  let cancelled = false;

  const worker = async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= entries.length) return;
      if (options.shouldCancel?.()) {
        cancelled = true;
        return;
      }
      const entry = entries[index];
      try {
        outcomes.set(entry.factura, await fetchFacturaOutcome(config, entry.factura));
      } catch (error) {
        outcomes.set(entry.factura, {
          services: [],
          idError: `ID-RIPS: ${String(error)}`,
          radNum: "",
          radError: `Factura/radNum: ${String(error)}`,
        });
      }
      done += 1;
      options.onProgress?.(done, total);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()),
  );

  if (cancelled) {
    return {
      validRows: [],
      pendingRows: [],
      pending: [],
      totalFacturas: total,
      processedFacturas: done,
      cancelled: true,
    };
  }

  const validRows: ResolvedObjecionRow[] = [];
  const pendingRows: ResolvedObjecionRow[] = [];
  const pending: PendingInvoice[] = [];

  for (const entry of entries) {
    const outcome = outcomes.get(entry.factura) ?? {
      services: [],
      idError: "No se consultó la factura.",
      radNum: "",
      radError: null,
    };
    const invoiceReasons: string[] = [];
    if (outcome.idError) invoiceReasons.push(outcome.idError);
    if (outcome.radError) invoiceReasons.push(outcome.radError);

    const rowReasons: string[] = [];
    const resolvedRows: ResolvedObjecionRow[] = entry.rows.map((row) => {
      const { resolved, reason } = resolveRow(outcome, row);
      if (reason) rowReasons.push(reason);
      return resolved;
    });

    const reasons = [...new Set([...invoiceReasons, ...rowReasons])];
    if (reasons.length === 0) {
      validRows.push(...resolvedRows);
    } else {
      pendingRows.push(...resolvedRows);
      pending.push({
        factura: entry.factura,
        rowCount: entry.rows.length,
        reasons,
      });
    }
  }

  validRows.sort((a, b) => a.rowIndex - b.rowIndex);
  pendingRows.sort((a, b) => a.rowIndex - b.rowIndex);

  return {
    validRows,
    pendingRows,
    pending,
    totalFacturas: total,
    processedFacturas: done,
    cancelled: false,
  };
}

function text(value: string): Cell {
  return { kind: "text", value };
}

function date(value: string): Cell {
  return { kind: "date", value };
}

/**
 * Construye la hoja `OBJECIONES` con las 14 columnas en su orden exacto.
 * Los encabezados se pueden renombrar; las celdas conservan su tipo real.
 */
export function buildObjecionesSheet(
  rows: ResolvedObjecionRow[],
  options: ObjecionesOptions,
): TypedSheet {
  const usuario = options.usuario.trim();
  const ctnCencos = options.ctnCencos.trim();
  const hoy = (options.hoy ?? todayIso()).trim();
  const headers = OBJECIONES_HEADERS.map((fallback, index) => {
    const custom = options.headers?.[index];
    return (custom ?? "").trim() || fallback;
  });

  const consecByFactura = new Map<string, number>();
  let nextConsec = 1;
  const sheetRows: Cell[][] = rows.map((row) => {
    let consec = consecByFactura.get(row.facturaKey);
    if (consec === undefined) {
      consec = nextConsec;
      nextConsec += 1;
      consecByFactura.set(row.facturaKey, consec);
    }
    return [
      text(String(consec)), // CDCONSEC
      hoy ? date(hoy) : text(""), // CDFECDOC (fecha del cargue)
      text(row.factura), // CRNCXC
      row.fecha ? date(row.fecha) : text(""), // CROFECOBJ
      text(row.gi), // CROREFERE
      text(row.croObserv), // CROOBSERV
      text(row.clase), // CROCLAOBJ
      text(usuario), // GENUSUARIO4
      text(row.codigo), // CRNCONOBJ
      text(""), // SLNSERPRO
      text(row.idRips.replace(/-/g, ".")), // IDRIPS (POSITION del cruce; guiones -> puntos)
      text(ctnCencos), // CTNCENCOS
      { kind: "number", value: row.valor }, // CROVALOBJ
      text(row.observacion), // CRDOBSERV
    ];
  });

  return { name: OBJECIONES_SHEET, headers, rows: sheetRows };
}

/** Escribe un Excel con celdas tipadas (texto, número y fecha reales). */
export function writeTypedXlsx(path: string, sheets: TypedSheet[]): Promise<void> {
  return invoke("write_typed_xlsx", { path, sheets });
}

const USUARIO_KEY = "dinamica.recepcion.usuario.v1";
const CTNCENCOS_KEY = "dinamica.recepcion.ctncencos.v1";
const HEADERS_KEY = "dinamica.recepcion.headers.v1";
const GLOBAL_KEY = "dinamica.recepcion.global.v1";
const GROUPS_KEY = "dinamica.recepcion.groups.v1";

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

export function loadOutputHeaders(): string[] {
  try {
    const raw = localStorage.getItem(HEADERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return OBJECIONES_HEADERS.map((fallback, index) => {
          const item = parsed[index];
          return typeof item === "string" && item.trim() ? item : fallback;
        });
      }
    }
  } catch {
    // Configuración corrupta: se usan los nombres por defecto.
  }
  return [...OBJECIONES_HEADERS];
}

export function saveOutputHeaders(headers: string[]): void {
  try {
    localStorage.setItem(HEADERS_KEY, JSON.stringify(headers));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function loadGlobalObjeciones(): GlobalObjecionesConfig {
  const defaults: GlobalObjecionesConfig = {
    gi: DEFAULT_GI,
    clase: DEFAULT_CLASE,
    fecha: todayIso(),
  };
  try {
    const raw = localStorage.getItem(GLOBAL_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GlobalObjecionesConfig>;
      return {
        gi: typeof parsed.gi === "string" ? parsed.gi : defaults.gi,
        clase: typeof parsed.clase === "string" ? parsed.clase : defaults.clase,
        fecha: typeof parsed.fecha === "string" ? parsed.fecha : defaults.fecha,
      };
    }
  } catch {
    // Sin persistencia disponible; se usan los valores por defecto.
  }
  return defaults;
}

export function saveGlobalObjeciones(config: GlobalObjecionesConfig): void {
  try {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify(config));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function createGrupo(): GrupoConfig {
  return {
    id: `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    facturasText: "",
    gi: "",
    clase: "",
    fecha: "",
  };
}

export function loadGrupos(): GrupoConfig[] {
  try {
    const raw = localStorage.getItem(GROUPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null,
      )
      .map((item, index) => ({
        id:
          typeof item.id === "string" && item.id
            ? item.id
            : `grupo-${index + 1}`,
        facturasText:
          typeof item.facturasText === "string" ? item.facturasText : "",
        gi: typeof item.gi === "string" ? item.gi : "",
        clase: typeof item.clase === "string" ? item.clase : "",
        fecha: typeof item.fecha === "string" ? item.fecha : "",
      }));
  } catch {
    return [];
  }
}

export function saveGrupos(groups: GrupoConfig[]): void {
  try {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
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

const TRAMITE_CODIGO_CANDIDATES = [
  "Codigo_Glosa_Dev",
  "Codigo Devolucion/Glosa",
  "Codigo_Glosa",
];
const TRAMITE_VALOR_CANDIDATES = [
  "Valor_Aceptado_Glosa_Dev",
  "Valor_Aceptado",
  "Valor Aceptado Glosa Dev",
  "Valor_Aceptado_Glosa",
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

  const codes = new Set<string>(
    TRAMITES_CODIGOS.map((code) => code.toUpperCase()),
  );
  const included: TramiteRow[] = [];
  const omitted: TramitesBuild["omitted"] = [];

  data.rows.forEach((row, index) => {
    const facturaRaw =
      colFactura >= 0 ? (row[colFactura] ?? "").trim() : "";
    if (!facturaRaw) return;
    const codigo = colCodigo >= 0 ? (row[colCodigo] ?? "").trim() : "";
    if (!codes.has(codigo.toUpperCase())) {
      omitted.push({
        rowIndex: index + 2,
        factura: padFactura(facturaRaw),
        codigo,
      });
      return;
    }
    included.push({
      rowIndex: index + 2,
      factura: padFactura(facturaRaw),
      codigo,
      valorAceptado:
        colValor >= 0 ? parseNumber(row[colValor] ?? "") : 0,
      nit: colNit >= 0 ? (row[colNit] ?? "").trim() : "",
    });
  });

  const totalAceptado = included.reduce(
    (sum, row) => sum + row.valorAceptado,
    0,
  );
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
    return (
      localStorage.getItem(TRAMITES_CONCEPTO_KEY) ??
      TRAMITES_CONCEPTO_DEFAULT
    );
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
