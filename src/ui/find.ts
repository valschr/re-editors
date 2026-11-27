// Find and replace over the active tab's displayed rows (pure, no DOM).

import {
  type Cell,
  type CellInput,
  cellValue,
  formatCellAddress,
  formatComputed,
  inputToEditText,
  isFormula,
  isTags,
  type Op,
  parseTypedInput,
  type Sheet,
} from "../core/index.ts";
import type { View } from "./selection.ts";

export interface FindOpts {
  /** Case-sensitive matching (default: case-insensitive). */
  matchCase?: boolean;
  /** The whole text must equal the query. */
  whole?: boolean;
  /** Formula cells match on their formula text instead of their result. */
  formulas?: boolean;
}

/** A match: stored row, column and display row. */
export interface Match {
  row: number;
  col: number;
  d: number;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The pattern for a query (null when the query is empty). */
export function findRegex(q: string, o: FindOpts): RegExp | null {
  if (!q) return null;
  const p = esc(q);
  return new RegExp(o.whole ? `^${p}$` : p, o.matchCase ? "g" : "gi");
}

/** The text a cell is searched by: its displayed value, or its formula when searching formulas. */
export function cellText(cell: Cell | undefined, o: FindOpts): string {
  const input = cell?.input;
  return o.formulas && isFormula(input) ? (input as string) : formatComputed(cellValue(cell));
}

function test(re: RegExp, s: string): boolean {
  re.lastIndex = 0;
  return re.test(s);
}

/** Matches in display order, row-major. Visits only stored cells. */
export function findMatches(sheet: Sheet, v: View, q: string, o: FindOpts): Match[] {
  const re = findRegex(q, o);
  const out: Match[] = [];
  if (!re) return out;
  const rows = v.order ?? [...sheet.rows.keys()].filter((r) => r < v.rows).sort((a, b) => a - b);
  rows.forEach((row, i) => {
    const cells = sheet.rows.get(row);
    if (!cells) return;
    const d = v.order ? i : row;
    for (const col of [...cells.keys()].sort((a, b) => a - b))
      if (col < v.cols && test(re, cellText(cells.get(col), o))) out.push({ row, col, d });
  });
  return out;
}

/** Index of the match after (dir 1) or before (dir -1) a display position, wrapping. */
export function step(ms: Match[], d: number, col: number, dir: 1 | -1): number {
  if (!ms.length) return -1;
  const cmp = (m: Match) => m.d - d || m.col - col;
  if (dir > 0) {
    const i = ms.findIndex((m) => cmp(m) > 0);
    return i < 0 ? 0 : i;
  }
  for (let i = ms.length - 1; i >= 0; i--) if (cmp(ms[i]!) < 0) return i;
  return ms.length - 1;
}

/**
 * The input after replacing every occurrence in a cell, or undefined when the
 * cell cannot be replaced in (formulas unless `formulas` is on) or does not change.
 * Text and numbers are rebuilt like typed input ("5" becomes a number); a
 * leading apostrophe stays; tags are replaced per tag name.
 */
export function replaceInput(
  input: CellInput | undefined,
  q: string,
  r: string,
  o: FindOpts,
): CellInput | undefined {
  const re = findRegex(q, o);
  if (!re || input == null || input === "") return undefined;
  const rep = (s: string) => s.replace(re, () => r);
  if (isTags(input)) {
    const tags: string[] = [];
    for (const t of input.tags.map(rep).map((t) => t.trim()))
      if (t && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t);
    if (tags.join("\n") === input.tags.join("\n")) return undefined;
    return tags.length ? { tags } : null;
  }
  if (isFormula(input) && !o.formulas) return undefined;
  const text = inputToEditText(input);
  const quoted = typeof input === "string" && input.startsWith("'");
  const out = quoted ? `'${rep(text.slice(1))}` : rep(text);
  if (out === text) return undefined;
  return quoted ? out : parseTypedInput(out);
}

/** One `set` op per matched cell that changes (all in one batch: one undo step). */
export function replaceOps(sheet: Sheet, ms: Match[], q: string, r: string, o: FindOpts): Op[] {
  const ops: Op[] = [];
  for (const { row, col } of ms) {
    const v = replaceInput(sheet.rows.get(row)?.get(col)?.input, q, r, o);
    if (v !== undefined)
      ops.push({
        op: "set",
        tab: sheet.name,
        range: formatCellAddress({ row, col }),
        values: [[v]],
      });
  }
  return ops;
}
