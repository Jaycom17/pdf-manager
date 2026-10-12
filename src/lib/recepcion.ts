import { findColumn, padFactura } from "./nuevaeps";
import type { TableData } from "./excel";

/** Días hábiles que se tienen para dar solución a cada devolución. */
export const DIAS_HABILES = 5;

const FACTURA_CANDIDATES = ["Numero_Factura", "Numero Factura", "Factura"];
const CODIGO_CANDIDATES = ["Codigo_Glosa_Dev", "Codigo Devolucion/Glosa", "Codigo_Glosa"];
const DESC_CANDIDATES = [
  "Descripcion_Nota_Aclaratoria",
  "Descripcion Nota Aclaratoria",
  "Descripcion",
];
const FECHA_CANDIDATES = ["Fecha_Hora_Glosa", "Fecha Hora Glosa", "Fecha_Glosa", "Fecha"];
const HECHO_CANDIDATES = ["Hecho"];
const CHECKPOINT_CANDIDATES = ["Checkpoint"];

/** Marca guardada en el Excel: cualquier valor salvo vacío/0/no/false. */
export function isMarked(value: string): boolean {
  const text = (value ?? "").trim().toLowerCase();
  return text !== "" && text !== "0" && text !== "no" && text !== "false" && text !== "-";
}

export type RecepcionItem = {
  /** Clave estable para conservar recibidas y checkpoints al recargar. */
  id: string;
  factura: string;
  codigo: string;
  descripcion: string;
  fecha: Date | null;
  dueDate: Date | null;
  /** Fila original del Excel (1-based, contando el encabezado). */
  rowIndex: number;
  /** Estado leído de las columnas «Hecho» y «Checkpoint» del propio Excel. */
  hecho: boolean;
  checkpoint: boolean;
};

export type RecepcionBuild = {
  items: RecepcionItem[];
  missing: string[];
  /** El Excel ya trae las columnas «Hecho»/«Checkpoint» guardadas. */
  hasMarks: boolean;
};

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function isWeekend(date: Date): boolean {
  const day = date.getDay();
  return day === 0 || day === 6;
}

/** Avanza `days` días hábiles (lunes a viernes) desde `date`. */
export function addBusinessDays(date: Date, days: number): Date {
  const result = startOfDay(date);
  let added = 0;
  while (added < days) {
    result.setDate(result.getDate() + 1);
    if (!isWeekend(result)) added += 1;
  }
  return result;
}

/** Días hábiles estrictamente después de `from` hasta `to` (0 si to <= from). */
export function businessDaysBetween(from: Date, to: Date): number {
  const start = startOfDay(from);
  const end = startOfDay(to);
  if (end <= start) return 0;
  let count = 0;
  const cursor = new Date(start);
  while (cursor < end) {
    cursor.setDate(cursor.getDate() + 1);
    if (!isWeekend(cursor)) count += 1;
  }
  return count;
}

export type VencimientoStatus = "vencida" | "hoy" | "urgente" | "ok";

export type Vencimiento = {
  dueDate: Date;
  status: VencimientoStatus;
  /** Días hábiles vencidos (si vencida) o restantes (si aún no). */
  days: number;
};

/** Estado del plazo de 5 días hábiles respecto a `today`. */
export function vencimiento(fecha: Date | null, today = new Date()): Vencimiento | null {
  if (!fecha) return null;
  const due = addBusinessDays(fecha, DIAS_HABILES);
  const current = startOfDay(today);
  if (current > due) {
    return { dueDate: due, status: "vencida", days: businessDaysBetween(due, today) };
  }
  const remaining = businessDaysBetween(today, due);
  if (current.getTime() === due.getTime()) {
    return { dueDate: due, status: "hoy", days: 0 };
  }
  return { dueDate: due, status: remaining <= 1 ? "urgente" : "ok", days: remaining };
}

/** Acepta «2025-10-24 12:57:36.707000 UTC», «24/10/2025» y similares. */
export function parseFecha(value: string): Date | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (iso) {
    return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }
  const slash = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slash) {
    return new Date(Number(slash[3]), Number(slash[2]) - 1, Number(slash[1]));
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : startOfDay(parsed);
}

/** Extrae las devoluciones del Excel, normaliza la factura y ordena de más vieja a más nueva. */
export function buildRecepcion(data: TableData): RecepcionBuild {
  const colFactura = findColumn(data.headers, FACTURA_CANDIDATES);
  const colCodigo = findColumn(data.headers, CODIGO_CANDIDATES);
  const colDesc = findColumn(data.headers, DESC_CANDIDATES);
  const colFecha = findColumn(data.headers, FECHA_CANDIDATES);
  const colHecho = findColumn(data.headers, HECHO_CANDIDATES);
  const colCheckpoint = findColumn(data.headers, CHECKPOINT_CANDIDATES);

  const missing: string[] = [];
  if (colFactura < 0) missing.push("Numero_Factura");
  if (colCodigo < 0) missing.push("Codigo_Glosa_Dev");
  if (colDesc < 0) missing.push("Descripcion_Nota_Aclaratoria");
  if (colFecha < 0) missing.push("Fecha_Hora_Glosa");

  const items: RecepcionItem[] = [];
  const seen = new Map<string, number>();

  data.rows.forEach((row, index) => {
    const facturaRaw = colFactura >= 0 ? (row[colFactura] ?? "").trim() : "";
    if (!facturaRaw) return;
    const factura = padFactura(facturaRaw);
    const codigo = colCodigo >= 0 ? (row[colCodigo] ?? "").trim() : "";
    const descripcion = colDesc >= 0 ? (row[colDesc] ?? "").trim() : "";
    const fecha = colFecha >= 0 ? parseFecha(row[colFecha] ?? "") : null;
    const base = `${factura}|${codigo}|${descripcion}|${fecha ? fecha.toISOString().slice(0, 10) : ""}`;
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    items.push({
      id: `${base}#${occurrence}`,
      factura,
      codigo,
      descripcion,
      fecha,
      dueDate: fecha ? addBusinessDays(fecha, DIAS_HABILES) : null,
      rowIndex: index + 2,
      hecho: colHecho >= 0 && isMarked(row[colHecho] ?? ""),
      checkpoint: colCheckpoint >= 0 && isMarked(row[colCheckpoint] ?? ""),
    });
  });

  items.sort((a, b) => {
    if (a.fecha && b.fecha) return a.fecha.getTime() - b.fecha.getTime();
    if (a.fecha) return -1;
    if (b.fecha) return 1;
    return a.rowIndex - b.rowIndex;
  });

  return { items, missing, hasMarks: colHecho >= 0 || colCheckpoint >= 0 };
}

/**
 * Orden deseado de las filas del Excel (números de fila 1-based, empezando en 2)
 * según la fecha, de más vieja a más nueva. `sorted` indica si ya está ordenado.
 */
export function sortOrder(data: TableData): { order: number[]; sorted: boolean } {
  const colFecha = findColumn(data.headers, FECHA_CANDIDATES);
  const entries = data.rows.map((row, index) => ({
    row: index + 2,
    index,
    fecha: colFecha >= 0 ? parseFecha(row[colFecha] ?? "") : null,
  }));
  entries.sort((a, b) => {
    if (a.fecha && b.fecha) return a.fecha.getTime() - b.fecha.getTime();
    if (a.fecha) return -1;
    if (b.fecha) return 1;
    return a.index - b.index;
  });
  const order = entries.map((entry) => entry.row);
  const sorted = order.every((row, index) => row === index + 2);
  return { order, sorted };
}

export type RecepcionState = {
  received: string[];
  checkpoints: string[];
};

const STORAGE_PREFIX = "recepcion.state.v1::";

export function loadRecepcionState(key: string): RecepcionState {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RecepcionState>;
      return {
        received: Array.isArray(parsed.received) ? parsed.received.map(String) : [],
        checkpoints: Array.isArray(parsed.checkpoints) ? parsed.checkpoints.map(String) : [],
      };
    }
  } catch {
    // Sin persistencia o datos corruptos.
  }
  return { received: [], checkpoints: [] };
}

export function saveRecepcionState(key: string, state: RecepcionState): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(state));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function clearRecepcionState(key: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function formatFecha(date: Date | null): string {
  if (!date) return "—";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
}
