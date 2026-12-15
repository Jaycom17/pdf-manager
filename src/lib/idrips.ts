import { invoke } from "@tauri-apps/api/core";
import {
  fetchIdRips,
  type ApiConfig,
  type IdRipsResponse,
} from "./facturacion";
import type { InvoiceInput } from "./traer-soportes";

export const ID_RIPS_COLS = [
  "RAD",
  "FACTURA",
  "FECHA FAC",
  "HC",
  "PACIENTE",
  "ID RIPS",
  "CODIGO",
  "CUPS/CUM",
  "DESCRIPCION",
  "CANT",
  "VALOR",
  "VALOR PAC",
  "TOTAL",
  "OID",
  "POSITION",
  "FACTURA_CONTENIDO",
] as const;

export const ID_RIPS_WIDTHS = [
  10, 18, 18, 14, 36, 12, 11, 11, 62, 7, 14, 12, 14, 12, 11, 18,
];

const CURRENCY_COLUMNS = [10, 11, 12];
const CENTER_COLUMNS = [0, 5, 6, 7, 9, 13, 14];
const MAX_DATA_ROWS = 1_048_574;

export type IdRipsService = Record<string, unknown>;

export type IdRipsStatus =
  | "correcta"
  | "parcial"
  | "sin-radicar"
  | "sin-id-rips"
  | "sin-contenido"
  | "no-existe"
  | "error";

export type IdRipsResult = {
  input: InvoiceInput;
  factura: string;
  status: number;
  error: string | null;
  services: IdRipsService[];
  classification: IdRipsStatus;
  paciente: string;
  fecha: string;
  rads: string[];
  valorTotal: number;
  conAmbos: number;
  sinPosition: number;
  sinIdRips: number;
  message: string;
};

export const STATUS_LABEL: Record<IdRipsStatus, string> = {
  correcta: "Correcta",
  parcial: "Parcial",
  "sin-radicar": "Sin radicar",
  "sin-id-rips": "Sin ID RIPS",
  "sin-contenido": "Sin contenido",
  "no-existe": "No existe",
  error: "Error",
};

export const STATUS_TONE: Record<
  IdRipsStatus,
  "green" | "amber" | "red" | "idle" | "blue"
> = {
  correcta: "green",
  parcial: "amber",
  "sin-radicar": "red",
  "sin-id-rips": "red",
  "sin-contenido": "amber",
  "no-existe": "idle",
  error: "red",
};

function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

/**
 * `POSITION` no se evalúa por tener o no texto: el valor debe indicar que el
 * servicio quedó aplicado. Un texto como «false», «0», «NO» o «NO APLICADO»
 * cuenta como no aplicado.
 */
export function positionApplied(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  const text = String(value).trim();
  if (!text) return false;
  const normalized = text
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");

  if (
    normalized.startsWith("NO ") ||
    normalized.includes("NO APLIC") ||
    normalized.includes("SIN APLIC") ||
    normalized.includes("SIN POSICION") ||
    [
      "0",
      "NO",
      "N",
      "FALSE",
      "FALSO",
      "PENDIENTE",
      "SIN RADICAR",
    ].includes(normalized)
  ) {
    return false;
  }
  if (
    [
      "1",
      "SI",
      "S",
      "TRUE",
      "VERDADERO",
      "APLICADO",
      "APLICADA",
      "APLICADOS",
      "APLICADAS",
      "OK",
      "Y",
      "YES",
    ].includes(normalized)
  ) {
    return true;
  }
  const numeric = Number(normalized.replace(/[.,\s]/g, ""));
  if (Number.isFinite(numeric)) return numeric > 0;
  // Un valor no vacío distinto de los anteriores (p. ej. POS-1) se considera
  // aplicado.
  return true;
}

/**
 * Determina si un servicio quedó aplicado. Además de POSITION, tolera que la
 * API exponga el estado en un campo que contenga «APLIC» o en el propio
 * valor de ID RIPS (p. ej. «NO APLICADO»).
 */
function serviceApplied(service: IdRipsService): boolean {
  const explicitKey = Object.keys(service).find((key) => /APLIC/i.test(key));
  if (explicitKey) {
    return positionApplied(service[explicitKey]);
  }
  const idRips = asText(service["ID RIPS"]).toUpperCase();
  if (
    idRips.includes("SIN APLIC") ||
    idRips.includes("NO APLIC") ||
    idRips === "FALSE" ||
    idRips === "0"
  ) {
    return false;
  }
  if (idRips.includes("APLIC")) return true;
  return positionApplied(service.POSITION);
}

export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const clean = value.replace(/\s/g, "").replace(/\$/g, "");
  if (!clean) return null;
  const normalized =
    clean.includes(",") && clean.includes(".")
      ? clean.replace(/\./g, "").replace(",", ".")
      : clean.replace(/,/g, ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstValue(services: IdRipsService[], key: string): string {
  for (const service of services) {
    const text = asText(service[key]);
    if (text) return text;
  }
  return "";
}

function sumTotal(services: IdRipsService[], fallback: number): number {
  if (fallback > 0) return fallback;
  let total = 0;
  for (const service of services) {
    const value = toNumber(service.TOTAL);
    if (value !== null) total += value;
  }
  return total;
}

/**
 * Clasifica una factura:
 * - correcta: todos los servicios tienen ID RIPS y están aplicados.
 * - parcial: algunos servicios están completos y otros no.
 * - sin-radicar: ningún servicio está aplicado.
 * - sin-id-rips: ningún servicio tiene ID RIPS.
 * - sin-contenido: la API respondió sin servicios.
 *
 * POSITION no se evalúa por estar vacío: se interpreta su valor. Un
 * `false`, `0`, `NO` o `NO APLICADO` significa que el servicio no quedó
 * aplicado y, por tanto, la factura está incompleta.
 */
export function classifyIdRips(
  input: InvoiceInput,
  response: IdRipsResponse,
): IdRipsResult {
  const payload = response.body as
    | {
        data?: {
          arr?: unknown;
          resumen?: { valorFacturas?: unknown } | null;
        } | null;
      }
    | null
    | undefined;
  const data = payload?.data ?? null;
  const rawServices = Array.isArray(data?.arr) ? (data?.arr as unknown[]) : [];
  const services = rawServices.filter(
    (item): item is IdRipsService =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
  const factura = asText(services[0]?.FACTURA) || input.numero;
  const base: IdRipsResult = {
    input,
    factura,
    status: response.status,
    error: response.error ?? null,
    services,
    classification: "error",
    paciente: firstValue(services, "PACIENTE"),
    fecha: firstValue(services, "FECHA FAC"),
    rads: [
      ...new Set(
        services.map((service) => asText(service.RAD)).filter(Boolean),
      ),
    ],
    valorTotal: 0,
    conAmbos: 0,
    sinPosition: 0,
    sinIdRips: 0,
    message: "",
  };

  if (response.status === 404) {
    return {
      ...base,
      classification: "no-existe",
      message: response.error || "La factura no existe en la API.",
    };
  }
  if (response.error || response.status >= 400) {
    return {
      ...base,
      classification: "error",
      message: response.error || `La API respondió ${response.status}.`,
    };
  }
  if (!data) {
    return {
      ...base,
      classification: "error",
      message: "La API no devolvió datos.",
    };
  }
  if (services.length === 0) {
    return {
      ...base,
      classification: "sin-contenido",
      message: "La API respondió pero no trajo servicios.",
    };
  }

  const conAmbos = services.filter(
    (service) => hasValue(service["ID RIPS"]) && serviceApplied(service),
  ).length;
  const sinPosition = services.filter(
    (service) => !serviceApplied(service),
  ).length;
  const sinIdRips = services.filter(
    (service) => !hasValue(service["ID RIPS"]),
  ).length;
  const aplicados = services.length - sinPosition;
  const resumenTotal = toNumber(data.resumen?.valorFacturas) ?? 0;

  let classification: IdRipsStatus = "parcial";
  if (sinIdRips === services.length) {
    classification = "sin-id-rips";
  } else if (aplicados === 0) {
    classification = "sin-radicar";
  } else if (sinPosition > 0 || sinIdRips > 0) {
    classification = "parcial";
  } else {
    classification = "correcta";
  }

  const parts: string[] = [];
  if (sinPosition > 0) parts.push(`${sinPosition} sin aplicar`);
  if (sinIdRips > 0) parts.push(`${sinIdRips} sin ID RIPS`);
  const message =
    parts.length === 0
      ? `${services.length} servicio(s) aplicados y completos.`
      : `${parts.join(" · ")} de ${services.length} servicio(s).`;

  return {
    ...base,
    classification,
    conAmbos,
    sinPosition,
    sinIdRips,
    valorTotal: sumTotal(services, resumenTotal),
    message,
  };
}

/**
 * El script de escritorio envía el SJP tal como aparece (SJP796912). Si el
 * valor original ya trae SJP, se respeta; si viene como número suelto, se
 * normaliza a SJP + 10 dígitos.
 */
function consultaIdRips(input: InvoiceInput): string {
  const raw = input.raw.trim();
  if (/^SJP/i.test(raw)) {
    return raw.replace(/[\s-]/g, "").toUpperCase();
  }
  return input.numero;
}

export async function fetchIdRipsResult(
  config: ApiConfig,
  input: InvoiceInput,
): Promise<IdRipsResult> {
  try {
    const response = await fetchIdRips(config, consultaIdRips(input));
    return classifyIdRips(input, response);
  } catch (error) {
    return classifyIdRips(input, {
      status: 0,
      error: String(error),
      body: null,
    });
  }
}

export type CellValue = string | number | boolean | null;

export type TypedSheet = {
  name: string;
  headers: string[];
  rows: CellValue[][];
  currencyColumns: number[];
  centerColumns: number[];
  widths: number[];
};

export type SummaryRow = {
  factura: string;
  paciente: string;
  fecha: string;
  estado: string;
  servicios: number;
  conAmbos: number;
  sinPosition: number;
  sinIdRips: number;
  valorTotal: number;
  rad: string;
  mensaje: string;
};

function serviceCell(
  service: IdRipsService,
  column: string,
  index: number,
): CellValue {
  const value = service[column];
  if (value === null || value === undefined) return null;
  if (CURRENCY_COLUMNS.includes(index)) {
    return toNumber(value) ?? (asText(value) || null);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text = String(value);
  return text === "" ? null : text;
}

export function buildIdRipsSheets(results: IdRipsResult[]): {
  sheets: TypedSheet[];
  summary: SummaryRow[];
} {
  const detailRows: CellValue[][] = [];
  for (const result of results) {
    if (result.services.length === 0) {
      detailRows.push([
        null,
        result.factura,
        null,
        null,
        result.message || STATUS_LABEL[result.classification],
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
      continue;
    }
    for (const service of result.services) {
      detailRows.push(
        ID_RIPS_COLS.map((column, index) => serviceCell(service, column, index)),
      );
    }
  }

  const sheets: TypedSheet[] = [];
  for (let start = 0; start < detailRows.length; start += MAX_DATA_ROWS) {
    const rows = detailRows.slice(start, start + MAX_DATA_ROWS);
    const index = sheets.length + 1;
    sheets.push({
      name: index === 1 ? "ID RIPS" : `ID RIPS ${index}`,
      headers: [...ID_RIPS_COLS],
      rows,
      currencyColumns: [...CURRENCY_COLUMNS],
      centerColumns: [...CENTER_COLUMNS],
      widths: [...ID_RIPS_WIDTHS],
    });
  }

  const summary: SummaryRow[] = results.map((result) => ({
    factura: result.factura,
    paciente: result.paciente,
    fecha: result.fecha,
    estado: STATUS_LABEL[result.classification],
    servicios: result.services.length,
    conAmbos: result.conAmbos,
    sinPosition: result.sinPosition,
    sinIdRips: result.sinIdRips,
    valorTotal: result.valorTotal,
    rad: result.rads.join(", "),
    mensaje: result.message || result.error || "",
  }));

  return { sheets, summary };
}

export async function writeIdRipsExcel(
  path: string,
  results: IdRipsResult[],
): Promise<void> {
  const { sheets, summary } = buildIdRipsSheets(results);
  if (sheets.length === 0 && summary.length === 0) {
    throw new Error("No hay resultados para exportar.");
  }
  await invoke("write_id_rips_xlsx", { path, sheets, summary });
}
