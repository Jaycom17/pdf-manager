import { invoke } from "@tauri-apps/api/core";

/**
 * Valores por defecto del tablero de facturación. Por seguridad no van en el
 * repositorio: se toman de variables de entorno locales (archivo `.env`, que
 * está en `.gitignore`) o se configuran directamente en la app (se guardan en
 * el almacenamiento local del equipo).
 *
 *   VITE_FACTURACION_BASE_URL=http://host:3000
 *   VITE_FACTURACION_TOKEN=...
 */
export const DEFAULT_BASE_URL =
  (import.meta.env.VITE_FACTURACION_BASE_URL as string | undefined)?.trim() || "";

export const DEFAULT_TOKEN =
  (import.meta.env.VITE_FACTURACION_TOKEN as string | undefined)?.trim() || "";

const STORAGE_KEY = "facturacion.config.v1";

export type ApiConfig = {
  baseUrl: string;
  token: string;
};

export function loadApiConfig(): ApiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ApiConfig>;
      const baseUrl = (parsed.baseUrl ?? "").trim();
      const token = (parsed.token ?? "").trim();
      return {
        baseUrl: baseUrl || DEFAULT_BASE_URL,
        token: token || DEFAULT_TOKEN,
      };
    }
  } catch {
    // Configuración corrupta: se vuelve a los valores por defecto.
  }
  return { baseUrl: DEFAULT_BASE_URL, token: DEFAULT_TOKEN };
}

export function saveApiConfig(config: ApiConfig): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ baseUrl: config.baseUrl.trim(), token: config.token.trim() }),
    );
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export type FacturaInfo = {
  income?: number | string | null;
  numFac?: string | null;
  facEle?: string | null;
  /** Ruta relativa de la factura electrónica, p. ej. `202609\\FACTURAS_SALUD\\SJP789457\\RIPS`. */
  pathElec?: string | null;
  patient?: string | null;
  eps?: string | null;
  epsCode?: string | null;
  totFac?: number | string | null;
  contrato?: string | null;
  hc?: number | string | null;
  dateFac?: string | null;
  incomeDate?: string | null;
  /** Número de radicado de la factura (se usa para armar CROOBSERV). */
  radNum?: number | string | null;
  infoXML?: { contrato?: string | null; pathElec?: string | null } | null;
};

export type FacturaResponse = {
  data?: FacturaInfo | null;
  /** Algunas versiones de la API devuelven la ruta en la raíz. */
  pathElec?: string | null;
};

export function fetchFactura(
  config: ApiConfig,
  factura: string,
): Promise<FacturaResponse> {
  return invoke<FacturaResponse>("fetch_factura", {
    baseUrl: config.baseUrl,
    token: config.token,
    factura,
  });
}

/** Respuesta de `/factura-get-pde`: lista de PDFs adjuntos con su `path`. */
export type PdeResponse = {
  data?:
    | Array<string | { path?: string | null } | null>
    | string
    | { path?: string | null }
    | null;
};

export function fetchPde(
  config: ApiConfig,
  income: string,
  planCode: string,
): Promise<PdeResponse> {
  return invoke<PdeResponse>("fetch_pde", {
    baseUrl: config.baseUrl,
    token: config.token,
    income,
    planCode,
  });
}

/** Rutas (urlPath) de los PDFs adjuntos devueltos por `/factura-get-pde`. */
export function pdePaths(response: PdeResponse): string[] {
  const data = response?.data;
  if (!data) return [];
  const rows = Array.isArray(data) ? data : [data];
  return rows
    .map((item) =>
      typeof item === "string" ? item.trim() : (item?.path ?? "").trim(),
    )
    .filter((path) => path.length > 0);
}

/** Descarga un PDF adjunto y lo guarda en `outputPath` (verifica que sea %PDF). */
export function downloadPdf(
  config: ApiConfig,
  urlPath: string,
  pdfType: string,
  outputPath: string,
): Promise<void> {
  return invoke<void>("download_pdf", {
    baseUrl: config.baseUrl,
    token: config.token,
    urlPath,
    pdfType,
    outputPath,
  });
}

/** Respuesta cruda de la API de radicación (ID-RIPS). */
export type IdRipsResponse = {
  status: number;
  body?: unknown;
  error?: string | null;
};

/** Consulta el ID-RIPS de una factura. */
export function fetchIdRips(
  config: ApiConfig,
  factura: string,
): Promise<IdRipsResponse> {
  return invoke<IdRipsResponse>("fetch_id_rips", {
    baseUrl: config.baseUrl,
    token: config.token,
    factura,
  });
}

/**
 * Carpetas compartidas. La factura electrónica vive en Vulcano y los soportes
 * en Venus; son raíces distintas y no deben mezclarse.
 */
export const DEFAULT_INVOICE_SHARE_ROOT = "\\\\vulcano\\facturaelectronica";
export const DEFAULT_SUPPORT_SHARE_ROOT = "\\\\venus\\ANEXOS";
const INVOICE_SHARE_KEY = "facturacion.factura-share-root.v1";
const SUPPORT_SHARE_KEY = "facturacion.share-root.v1";

function normalizedRoot(value: string): string {
  return value.trim().replace(/[\\/]+$/, "").toLowerCase();
}

export function loadInvoiceShareRoot(): string {
  try {
    const stored = localStorage.getItem(INVOICE_SHARE_KEY);
    if (stored !== null) {
      const root = stored.trim();
      // Migración: la versión anterior pudo guardar aquí la ruta de Venus.
      if (
        !root ||
        normalizedRoot(root) === normalizedRoot(DEFAULT_SUPPORT_SHARE_ROOT)
      ) {
        localStorage.setItem(INVOICE_SHARE_KEY, DEFAULT_INVOICE_SHARE_ROOT);
        return DEFAULT_INVOICE_SHARE_ROOT;
      }
      return stored;
    }
  } catch {
    // Sin persistencia disponible.
  }
  return DEFAULT_INVOICE_SHARE_ROOT;
}

export function saveInvoiceShareRoot(value: string): void {
  try {
    localStorage.setItem(INVOICE_SHARE_KEY, value);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function loadSupportShareRoot(): string {
  try {
    const stored = localStorage.getItem(SUPPORT_SHARE_KEY);
    if (stored !== null) {
      const root = stored.trim();
      // Migración: la versión anterior pudo guardar aquí la ruta de Vulcano
      // por error. Los soportes siempre son de Venus.
      if (
        !root ||
        normalizedRoot(root) === normalizedRoot(DEFAULT_INVOICE_SHARE_ROOT)
      ) {
        localStorage.setItem(SUPPORT_SHARE_KEY, DEFAULT_SUPPORT_SHARE_ROOT);
        return DEFAULT_SUPPORT_SHARE_ROOT;
      }
      return stored;
    }
  } catch {
    // Sin persistencia disponible.
  }
  return DEFAULT_SUPPORT_SHARE_ROOT;
}

export function saveSupportShareRoot(value: string): void {
  try {
    localStorage.setItem(SUPPORT_SHARE_KEY, value);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

/**
 * Extrae los dígitos significativos de una factura escrita de cualquier forma
 * (SJP0000782504, JSP782504, 782504…). Quita prefijos y ceros a la izquierda.
 */
export function facturaNumero(value: string): string {
  const text = value.trim();
  if (!text) return "";
  const digits = text.match(/\d+/g)?.join("") ?? "";
  return digits.replace(/^0+/, "");
}

/** Convierte texto pegado (una factura por línea o separadas por comas/tabs). */
export function parseFacturas(text: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const chunk of text.split(/[\r\n,;\t]+/)) {
    const numero = facturaNumero(chunk);
    if (!numero || seen.has(numero)) continue;
    seen.add(numero);
    list.push(numero);
  }
  return list;
}

export function contratoDe(response: FacturaResponse): string {
  const data = response.data;
  if (!data) return "";
  return (data.infoXML?.contrato ?? data.contrato ?? "").trim();
}

export function incomeDe(response: FacturaResponse): string {
  const value = response.data?.income;
  if (value === null || value === undefined) return "";
  return String(value);
}

/** `epsCode` (planCode) que pide `/factura-get-pde`. */
export function epsCodeDe(response: FacturaResponse): string {
  const value = response.data?.epsCode;
  if (value === null || value === undefined) return "";
  return String(value);
}

/** Ruta relativa de la factura electrónica devuelta por la API. */
export function pathElecDe(info: FacturaInfo | null | undefined): string {
  const direct = (info?.pathElec ?? "").toString().trim();
  if (direct) return direct;
  return (info?.infoXML?.pathElec ?? "").toString().trim();
}
