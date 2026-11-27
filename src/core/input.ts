// Conversion between text typed in the UI (or read from CSV) and cell inputs.

import { formatNumber } from "./format.ts";
import { type CellInput, isTags } from "./model.ts";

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

/** The text shown in the editor for a stored input. */
export function inputToEditText(input: CellInput | undefined): string {
  if (input === null || input === undefined) return "";
  if (typeof input === "number") return formatNumber(input);
  if (typeof input === "boolean") return input ? "TRUE" : "FALSE";
  if (isTags(input)) return input.tags.join(", ");
  return input;
}
