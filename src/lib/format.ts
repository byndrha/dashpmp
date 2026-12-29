const rupiahFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function formatRupiah(value: number): string {
  return rupiahFormatter.format(value ?? 0);
}

/** Nominal singkat untuk ruang sempit (kartu ponsel): "Rp 41,3jt", "Rp 1,2M". */
export function formatRupiahRingkas(n: number): string {
  if (n >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace(".", ",")}M`;
  if (n >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace(".", ",")}jt`;
  if (n >= 1_000) return `Rp ${(n / 1_000).toFixed(0)}rb`;
  return `Rp ${n.toLocaleString("id-ID")}`;
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/** For values already expressed 0-100 (not a 0-1 fraction). */
export function formatPercentPoints(value: number): string {
  return `${value.toFixed(1)}%`;
}

// "0812..." -> "https://wa.me/62812..." — WhatsApp's deep-link format needs
// the country code instead of the domestic leading 0. Only strips a single
// leading 0 (not all non-digits) since Indonesian mobile numbers always
// start with exactly one.
export function toWhatsAppUrl(mobileNo: string): string {
  const digits = mobileNo.replace(/\D/g, "");
  const local = digits.startsWith("0") ? digits.slice(1) : digits;
  return `https://wa.me/62${local}`;
}

export function formatQty(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "-";
  return `±${value.toLocaleString("id-ID", { maximumFractionDigits: 1 })}`;
}

// Labels the kemasan (packaging size) a kantong count is in, so the reader
// never has to convert — raw bag counts per kemasan, not a 10KG-equivalent
// normalized total. Most orders are single-kemasan (one row); a mixed
// order (rare — only possible from desktop-ERP-entered SOs with multiple
// line items) shows both counts joined with "+".
export function formatKemasanQty(qty10KG: number, qty5KG: number): string {
  const parts: string[] = [];
  if (qty10KG > 0) parts.push(`${qty10KG.toLocaleString("id-ID")} kantong (10 KG)`);
  if (qty5KG > 0) parts.push(`${qty5KG.toLocaleString("id-ID")} kantong (5 KG)`);
  if (parts.length === 0) return "0 kantong";
  return parts.join(" + ");
}

export function formatRupiahAvg(value: number): string {
  return `±${formatRupiah(value)}`;
}

export function formatDays(value: number | null): string {
  if (value === null || value === undefined) return "-";
  return `${value} hari`;
}

export function formatDate(value: string | Date): string {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(new Date(value));
}

// formatDate/formatTime read whatever timezone the CALLING environment is
// in (no explicit `timeZone` passed to Intl) — correct for a naive-WIB
// value (TransDate/DueDate-family: raw UTC-component values ARE the WIB
// wall-clock value, see getNaiveWibTransDate's comment) ONLY when called
// server-side (this app's server runs true UTC, so "ambient timezone"
// happens to equal "no conversion"). Called from a "use client" component,
// the ambient timezone is the real end user's own browser (WIB for
// virtually everyone here), which then WRONGLY re-applies a +7h shift on
// top of an already-WIB value. formatDateWib/formatTimeWib below pin
// `timeZone: "UTC"` explicitly, so they read the same raw components
// correctly regardless of where they're called from — use these for any
// naive-WIB value displayed from a "use client" file. Do NOT use them for
// a true-UTC value (JamJadwal-family) — those need the opposite
// direction of correction (see utcInstantToWibDisplay in business-date.ts).
export function formatDateWib(value: string | Date): string {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
}

export function formatTimeWib(value: string | Date): string {
  return new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "UTC" }).format(new Date(value));
}

// "dd/MM/yy" — compact day+month+year, e.g. for a comparison-period column
// header where a bare day number would be ambiguous across month/year
// boundaries. UTC getters (not local) to match this app's
// UTC-midnight-as-WIB-calendar-date convention (see business-date.ts) — a
// local-time formatter could shift the displayed day by one on a host
// running behind UTC.
export function formatDayMonth(value: string | Date): string {
  const date = new Date(value);
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${String(date.getUTCFullYear()).slice(-2)}`;
}

export function formatTime(value: string | Date): string {
  return new Intl.DateTimeFormat("id-ID", { timeStyle: "short" }).format(new Date(value));
}

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31536000],
  ["month", 2592000],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
];

const relativeFormatter = new Intl.RelativeTimeFormat("id-ID", { numeric: "auto" });

export function formatRelativeTime(value: string | Date, now: Date = new Date()): string {
  const date = new Date(value);
  const diffSeconds = Math.round((date.getTime() - now.getTime()) / 1000);

  if (Math.abs(diffSeconds) < 60) return "Baru saja";

  for (const [unit, secondsInUnit] of RELATIVE_UNITS) {
    if (Math.abs(diffSeconds) >= secondsInUnit) {
      return relativeFormatter.format(Math.round(diffSeconds / secondsInUnit), unit);
    }
  }
  return relativeFormatter.format(Math.round(diffSeconds / 60), "minute");
}
