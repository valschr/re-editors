// Display formatting of computed values, shared by formulas (&, CONCAT),
// CSV export, filters and the grid. Mirrors Excel's "General" format closely
// enough for v1: up to 15 significant digits, no trailing zeros.

import { type Computed, isError } from "./model.ts";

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
