// Display formatting of computed values, shared by formulas (&, CONCAT),
// CSV export, filters and the grid. Mirrors Excel's "General" format closely
// enough for v1: up to 15 significant digits, no trailing zeros.

import { fromSerial, MAX_SERIAL } from "../formula/dates.ts";
import { type Computed, isError, type NumFmt, type NumFmtKind } from "./model.ts";

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return n > 0 ? "Infinity" : n < 0 ? "-Infinity" : "NaN";
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  const abs = Math.abs(n);
  if (abs !== 0 && (abs < 1e-9 || abs >= 1e21)) {
    // Scientific: 1.5E+21, 1E-10
    const [mant, exp] = n.toExponential(14).split("e") as [string, string];
    const m = mant.includes(".") ? mant.replace(/\.?0+$/, "") : mant;
    const e = Number(exp);
    return `${m}E${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  }
  return String(Number(n.toPrecision(15)));
}

export function formatComputed(value: Computed): string {
  if (value === null) return "";
  if (typeof value === "number") return formatNumber(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (isError(value)) return value.error;
  return value;
}

/** Default decimals per number format kind. */
const DEFAULT_DECIMALS: Partial<Record<NumFmtKind, number>> = {
  number: 2,
  percent: 0,
  currency: 2,
};

const formatters = new Map<string, Intl.NumberFormat>();

function numberFormatter(fmt: NumFmt, locale: string | undefined): Intl.NumberFormat {
  const d = fmt.decimals ?? DEFAULT_DECIMALS[fmt.kind] ?? 0;
  const currency = fmt.currency ?? "USD";
  const key = `${locale ?? ""}|${fmt.kind}|${d}|${fmt.kind === "currency" ? currency : ""}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, {
      ...(fmt.kind === "percent" && { style: "percent" }),
      ...(fmt.kind === "currency" && { style: "currency", currency }),
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    });
    formatters.set(key, f);
  }
  return f;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Serial date-time as yyyy-mm-dd, yyyy-mm-dd hh:mm or hh:mm; undefined when out of range. */
function formatSerial(n: number, kind: "date" | "datetime" | "time"): string | undefined {
  if (n < 0 || n >= MAX_SERIAL + 1) return;
  const total = Math.round(n * 1440); // minutes
  const day = Math.floor(total / 1440);
  const mins = total - day * 1440;
  const time = `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  if (kind === "time") return time;
  const [y, m, d] = fromSerial(kind === "date" ? Math.floor(n) : day);
  const date = `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
  return kind === "date" ? date : `${date} ${time}`;
}

/**
 * Display text of a computed value under a number format. Numbers use
 * Intl.NumberFormat (`locale` undefined = host locale) for number, percent and
 * currency; dates and times read the value as an Excel serial and render
 * locale-independent yyyy-mm-dd, yyyy-mm-dd hh:mm or hh:mm. Non-numbers, no
 * format, and dates out of range fall back to `formatComputed`.
 */
export function formatValue(value: Computed, fmt?: NumFmt, locale?: string): string {
  if (!fmt || typeof value !== "number" || !Number.isFinite(value)) return formatComputed(value);
  if (fmt.kind === "date" || fmt.kind === "datetime" || fmt.kind === "time")
    return formatSerial(value, fmt.kind) ?? formatComputed(value);
  return numberFormatter(fmt, locale).format(value);
}
