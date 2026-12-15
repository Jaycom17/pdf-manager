import { facturaDigits, findColumn, padFactura } from "./nuevaeps";
import type { TableData } from "./excel";
import type { OcrSource } from "./ocr";

export const FACTURA_CANDIDATES = ["Numero_Factura", "Numero Factura", "Factura"];

/** Una factura única extraída del Excel de glosas. */
export type GlosaFactura = {
  /** Número normalizado a SJP + 10 dígitos (p. ej. SJP0000640283). */
  numero: string;
  /** Dígitos significativos (sin prefijo ni ceros), clave para la API. */
  key: string;
  /** Primer valor tal como apareció en el Excel. */
  raw: string;
  /** Todos los valores distintos con los que apareció (si hay más de uno, está duplicada). */
  variants: string[];
  /** Filas del Excel (1-based, contando el encabezado) donde apareció. */
  rowIndices: number[];
};

export type GlosaExtract = {
  facturas: GlosaFactura[];
  /** Facturas que aparecían repetidas en el Excel. */
  duplicadas: GlosaFactura[];
  /** No se encontró la columna Numero_Factura. */
  missingColumn: boolean;
};

/**
 * Extrae las facturas únicas de la hoja de glosas. Quita duplicados por sus
 * dígitos significativos y normaliza cada una a `SJP` + 10 dígitos («los 4 ceros»).
 */
export function extractFacturas(data: TableData): GlosaExtract {
  const col = findColumn(data.headers, FACTURA_CANDIDATES);
  if (col < 0) return { facturas: [], duplicadas: [], missingColumn: true };

  const map = new Map<string, GlosaFactura>();
  data.rows.forEach((row, index) => {
    const raw = (row[col] ?? "").trim();
    if (!raw) return;
    const key = facturaDigits(raw);
    if (!key) return;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        numero: padFactura(raw),
        key,
        raw,
        variants: [],
        rowIndices: [],
      };
      map.set(key, entry);
    }
    if (!entry.variants.includes(raw)) entry.variants.push(raw);
    entry.rowIndices.push(index + 2);
  });

  const facturas = [...map.values()];
  const duplicadas = facturas.filter((factura) => factura.variants.length > 1);
  return { facturas, duplicadas, missingColumn: false };
}

/** Nombres de archivo de la factura: `SJP0000640283.pdf`, `SJP0000640283_2.pdf`… */
export function archivoDeFactura(numero: string, index: number): string {
  return index === 0 ? `${numero}.pdf` : `${numero}_${index + 1}.pdf`;
}

/** Nombre del PDF organizado de una factura: `SJP0000640283-organizado.pdf`. */
export function archivoOrganizado(numero: string): string {
  return `${numero}-organizado.pdf`;
}

/** ¿El nombre corresponde a un PDF ya organizado por OCR? */
export function esArchivoOrganizado(name: string): boolean {
  return /-organizado\.pdf$/i.test(name);
}

/** Tipo de página de un soporte, según su contenido (texto o OCR). */
export type SoportePageKind = "autorizacion" | "estado" | "otro";

/** Una página de soporte ya clasificada. */
export type SoportePageInfo = {
  /** Archivo de origen. */
  path: string;
  /** Página 1-based dentro del archivo de origen. */
  page: number;
  kind: SoportePageKind;
  /** Texto reconocido (embebido o por OCR). */
  text: string;
  /** Primeras líneas del texto, para comparar títulos y encabezados. */
  head: string;
  /** De dónde salió el texto, si hubo que aplicar OCR. */
  source: OcrSource | null;
};

/**
 * Clasifica una página de soporte por su texto:
 * - `autorizacion`: autorizaciones de servicio (Nueva EPS, «(POS)», urgencias…).
 * - `estado`: validación del estado del paciente (consulta de afiliación, ACTIVO, ADRES).
 * - `otro`: portadas, cédulas, avisos, trámites de objeción, etc.
 */
export function classifySoportePage(raw: string): SoportePageKind {
  const text = raw.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return "otro";

  // La carta de objeción no forma parte de los soportes: se descarta.
  if (/tr[aá]mite de objeci/.test(text)) return "otro";

  // Validación del estado del paciente (Nueva EPS o ADRES). Va primero porque
  // la consulta de afiliación suele traer también la palabra «autorizaciones».
  if (
    /estado\s+(de\s+)?afiliaci/.test(text) ||
    /consulta\s+del\s+estado/.test(text) ||
    /estado\s+afiliaci[oó]n\s+usuario/.test(text) ||
    /fecha\/?hora\s+consulta/.test(text) ||
    /\badres\b/.test(text) ||
    /administradora\s+de\s+los\s+recursos/.test(text)
  ) {
    return "estado";
  }

  // Autorización de servicios.
  if (
    /autorizaci[oó]n(es)?\s+servicios/.test(text) ||
    /autorizaci[oó]n\s+exitosa/.test(text) ||
    /n[uú]mero\s+autorizaci/.test(text) ||
    /n[°º]\s*autorizaci/.test(text) ||
    /\(pos\)/.test(text)
  ) {
    return "autorizacion";
  }

  return "otro";
}

/**
 * Arma el orden final del soporte: primero todas las autorizaciones de servicio
 * y después la validación del estado del paciente. El resto de páginas se
 * descarta (portadas, «RETORNAR», cédulas, avisos…).
 *
 * Si hay validación de estado de Nueva EPS y de ADRES a la vez, se conserva la
 * de Nueva EPS; solo si no hay de Nueva EPS se usa la de ADRES.
 */
export function planOrganizedPages(pages: SoportePageInfo[]): SoportePageInfo[] {
  const autorizaciones = pages.filter((page) => page.kind === "autorizacion");
  const estados = pages.filter((page) => page.kind === "estado");

  const adres = estados.filter((page) => isAdresEstado(page.text));
  const nuevaEps = estados.filter((page) => !isAdresEstado(page.text));
  const estadoFinal = nuevaEps.length > 0 ? nuevaEps : adres;

  return [...autorizaciones, ...estadoFinal];
}

/** ¿La validación de estado proviene de ADRES (y no de Nueva EPS)? */
export function isAdresEstado(text: string): boolean {
  const lower = text.toLowerCase();
  return /\badres\b/.test(lower) || /administradora\s+de\s+los\s+recursos/.test(lower);
}
