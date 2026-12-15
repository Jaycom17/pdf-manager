/** Formatos de datos compartidos por las estaciones de facturación. */

const money = new Intl.NumberFormat("es-CO", {
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

/** `$ 1.246.300`; devuelve `—` si no hay un número válido. */
export function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `$ ${money.format(Math.round(value))}`;
}

/** `$1,2M`, `$980K`; útil en espacios estrechos. */
export function formatMoneyShort(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toLocaleString("es-CO", { maximumFractionDigits: 1 })}M`;
  if (abs >= 1_000) return `$${Math.round(value / 1_000).toLocaleString("es-CO")}K`;
  return formatMoney(value);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Acepta ISO, `yyyy-mm-dd` o `dd/mm/yyyy` y devuelve `dd/mm/yyyy`. */
export function formatDate(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
  }
  const text = String(value).trim();
  if (!text) return "—";
  const latin = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (latin) return `${pad(Number(latin[1]))}/${pad(Number(latin[2]))}/${latin[3]}`;
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatPercent(value: number, total: number): string {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return "0 %";
  return `${Math.round((value / total) * 100)} %`;
}

export function formatInvoice(value: string): string {
  return value.trim().toUpperCase();
}
