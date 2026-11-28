// Conversion between text typed in the UI (or read from CSV) and cell inputs.

import { fromSerial, toSerial } from "../formula/dates.ts";
import { formatNumber } from "./format.ts";
import { type CellInput, isTags, type NumFmt } from "./model.ts";

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
/** Thousands separators in standard groups: "1,200", "-1,234,567.89". */
const GROUPED_RE = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;

/** Number typed as Excel would accept it (plain, grouped, or a percentage); else undefined. */
function typedNumber(t: string): number | undefined {
  const pct = t.endsWith("%");
  if (pct) t = t.slice(0, -1);
  if (GROUPED_RE.test(t)) t = t.replaceAll(",", "");
  else if (!NUMBER_RE.test(t)) return;
  const n = Number(t);
  if (!Number.isFinite(n)) return;
  return pct ? Number((n / 100).toPrecision(15)) : n;
}

/** A plain or grouped number without percent or exponent; else undefined. */
function plainNumber(t: string): number | undefined {
  if (GROUPED_RE.test(t)) t = t.replaceAll(",", "");
  else if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(t)) return;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

const CURRENCY_SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP" };
const PREFIX_CURRENCY_RE = /^([+-]?)([$€£])\s?([^\s$€£].*)$/;
const SUFFIX_CURRENCY_RE = /^(.*[^\s$€£])\s?([$€£])$/;
const PERCENT_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d*))?%$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** Fraction of a day for h:m:s, or undefined when out of range. */
function dayFraction(h: string, m: string, s = "0"): number | undefined {
  const [hh, mm, ss] = [Number(h), Number(m), Number(s)];
  if (hh > 23 || mm > 59 || ss > 59) return;
  return (hh * 3600 + mm * 60 + ss) / 86_400;
}

/** Number and format for currency, percent, ISO date and time text; else undefined. */
function formattedNumber(t: string): { input: number; numFmt: NumFmt } | undefined {
  const pre = PREFIX_CURRENCY_RE.exec(t);
  const suf = pre ? null : SUFFIX_CURRENCY_RE.exec(t);
  if (pre || suf) {
    const n = pre ? plainNumber(pre[3]!) : plainNumber(suf![1]!);
    if (n === undefined || (pre && pre[1] && /^[+-]/.test(pre[3]!))) return;
    const currency = CURRENCY_SYMBOLS[pre ? pre[2]! : suf![2]!]!;
    return {
      input: pre?.[1] === "-" ? -n : n,
      numFmt: { kind: "currency", decimals: 2, currency },
    };
  }
  const pct = PERCENT_RE.exec(t);
  if (pct) {
    const n = typedNumber(t);
    if (n === undefined) return;
    return { input: n, numFmt: { kind: "percent", decimals: Math.min(10, pct[1]?.length ?? 0) } };
  }
  const date = DATE_RE.exec(t);
  if (date) {
    const [y, m, d] = [Number(date[1]), Number(date[2]), Number(date[3])];
    const serial = toSerial(y, m, d);
    const back = fromSerial(serial);
    if (y < 1900 || back[0] !== y || back[1] !== m || back[2] !== d) return;
    if (date[4] === undefined) return { input: serial, numFmt: { kind: "date" } };
    const f = dayFraction(date[4], date[5]!, date[6]);
    return f === undefined ? undefined : { input: serial + f, numFmt: { kind: "datetime" } };
  }
  const time = TIME_RE.exec(t);
  if (time) {
    const f = dayFraction(time[1]!, time[2]!, time[3]);
    return f === undefined ? undefined : { input: f, numFmt: { kind: "time" } };
  }
}

/** Splits "a, b,,a" into unique trimmed tags (case-insensitive dedupe). */
export function splitTags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(",")) {
    const t = part.trim();
    const k = t.toLowerCase();
    if (t && !seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

/**
 * Converts typed text to a cell input: "" -> null, "=…" formula and "'…"
 * forced text kept as is, full numbers (also "1,200" and "5%") -> number, TRUE/FALSE -> boolean,
 * with `asTags` comma-separated tags, otherwise the text unchanged.
 */
export function parseTypedInput(text: string, opts?: { asTags?: boolean }): CellInput {
  if (text === "") return null;
  if (text.startsWith("=") || text.startsWith("'")) return text;
  if (opts?.asTags) {
    const tags = splitTags(text);
    return tags.length ? { tags } : null;
  }
  const t = text.trim();
  const n = typedNumber(t);
  if (n !== undefined) return n;
  const upper = t.toUpperCase();
  if (upper === "TRUE" || upper === "FALSE") return upper === "TRUE";
  return text;
}

/**
 * Like `parseTypedInput`, but also recognises formatted text and returns the
 * number format it implies: "$1,200.50", "€5", "£3", "1,200 €" (currency,
 * USD/EUR/GBP, 2 decimals), "12.5%" (percent with the typed decimals),
 * "2026-12-20" (date serial), "2026-12-20 14:30" (datetime), "14:30" (time,
 * fraction of a day). Used for UI input only; op values are never converted.
 */
export function parseTypedInputFormatted(
  text: string,
  opts?: { asTags?: boolean },
): { input: CellInput; numFmt?: NumFmt } {
  if (!opts?.asTags && !text.startsWith("=") && !text.startsWith("'")) {
    const f = formattedNumber(text.trim());
    if (f) return f;
  }
  return { input: parseTypedInput(text, opts) };
}

/** The text shown in the editor for a stored input. */
export function inputToEditText(input: CellInput | undefined): string {
  if (input === null || input === undefined) return "";
  if (typeof input === "number") return formatNumber(input);
  if (typeof input === "boolean") return input ? "TRUE" : "FALSE";
  if (isTags(input)) return input.tags.join(", ");
  return input;
}
