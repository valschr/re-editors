// Format ranges: styles kept per block of cells instead of per cell, so
// formatting a whole column or a large block costs about as much as one cell.
// A sheet holds an ordered list of ranges (later wins); a cell's own `style`
// patch overrides them. The list and its entries are replaced, never mutated,
// so undo (setProp) and drafts (copy-on-write) can share them.

import { type Bounds, MAX_COLS, MAX_ROWS, type RangeAddr } from "./address.ts";
import type { CellStyle, FormatRange, NumFmt, NumFmtKind, StylePatch } from "./model.ts";

/** Last row / column index: ranges that reach it are open-ended (whole columns / rows). */
export const END_ROW = MAX_ROWS - 1;
export const END_COL = MAX_COLS - 1;

/**
 * Formats over more cells than this (or over whole rows or columns) become a
 * format range; smaller ones are stored on each cell.
 */
export const CELL_FORMAT_MAX = 4096;

const FLAGS = ["bold", "italic", "strike"] as const;
export const DECIMAL_KINDS: readonly NumFmtKind[] = ["number", "percent", "currency"];

/** What a format op changes. */
export interface FormatChange {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  numberFormat?: "general" | NumFmtKind;
  decimals?: number;
  currency?: string;
}

/** Bounds a range covers for formatting: whole rows/columns reach the last row/column. */
export function formatBounds(r: RangeAddr): Bounds {
  return {
    r1: r.start.row,
    c1: r.start.col,
    r2: r.wholeCols ? END_ROW : r.end.row,
    c2: r.wholeRows ? END_COL : r.end.col,
  };
}

/** The number format a format op gives a cell whose current format is `old`. */
export function nextNumFmt(old: NumFmt | undefined, op: FormatChange): NumFmt | undefined {
  const { numberFormat: kind, decimals, currency } = op;
  if (kind === "general") return undefined;
  if (kind !== undefined)
    return {
      kind,
      ...(decimals !== undefined && { decimals }),
      ...(currency !== undefined && { currency }),
    };
  if (currency !== undefined) {
    const d = decimals ?? (old && DECIMAL_KINDS.includes(old.kind) ? old.decimals : undefined);
    return { kind: "currency", ...(d !== undefined && { decimals: d }), currency };
  }
  if (decimals === undefined) return old;
  if (!old) return { kind: "number", decimals };
  return DECIMAL_KINDS.includes(old.kind) ? { ...old, decimals } : old;
}

export const sameNumFmt = (a: NumFmt | null | undefined, b: NumFmt | null | undefined) =>
  (a ?? undefined) === (b ?? undefined) ||
  (!!a && !!b && a.kind === b.kind && a.decimals === b.decimals && a.currency === b.currency);

const touchesNumFmt = (op: FormatChange) =>
  op.numberFormat !== undefined || op.decimals !== undefined || op.currency !== undefined;

/** The style a cell shows after a format op, given the style it showed before. */
export function applyFormat(before: CellStyle | undefined, op: FormatChange): CellStyle {
  const out: CellStyle = {};
  for (const k of FLAGS) if (op[k] ?? before?.[k]) out[k] = true;
  const fmt = touchesNumFmt(op) ? nextNumFmt(before?.numFmt, op) : before?.numFmt;
  if (fmt) out.numFmt = fmt;
  return out;
}

/** The smallest patch over `base` (format ranges) that shows `want`; undefined when none is needed. */
export function patchOver(want: CellStyle, base: StylePatch): StylePatch | undefined {
  let p: StylePatch | undefined;
  for (const k of FLAGS) if (!!want[k] !== !!base[k]) (p ??= {})[k] = !!want[k];
  if (!sameNumFmt(want.numFmt, base.numFmt)) (p ??= {}).numFmt = want.numFmt ?? null;
  return p;
}

export function samePatch(a: StylePatch | undefined, b: StylePatch | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const k of FLAGS) if (a[k] !== b[k]) return false;
  return "numFmt" in a === "numFmt" in b && sameNumFmt(a.numFmt, b.numFmt);
}

/** The patch a format op stores as a range (relative number formats start from `at`). */
export function rangePatch(op: FormatChange, at: NumFmt | undefined): StylePatch {
  const p: StylePatch = {};
  for (const k of FLAGS) if (op[k] !== undefined) p[k] = op[k];
  if (touchesNumFmt(op)) p.numFmt = nextNumFmt(op.numberFormat ? undefined : at, op) ?? null;
  return p;
}

const contains = (o: Bounds, i: Bounds) =>
  i.r1 >= o.r1 && i.r2 <= o.r2 && i.c1 >= o.c1 && i.c2 <= o.c2;
const overlaps = (a: Bounds, b: Bounds) =>
  a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
const sameBounds = (a: Bounds, b: Bounds) =>
  a.r1 === b.r1 && a.r2 === b.r2 && a.c1 === b.c1 && a.c2 === b.c2;

/**
 * The list after adding range `n` on top. Older ranges inside `n` lose the
 * fields `n` sets (dropped when empty); a range with the same bounds as the
 * newest merges; fields that restore defaults where nothing older applies are left out.
 */
export function addFormat(list: readonly FormatRange[], n: FormatRange): FormatRange[] {
  const keys = Object.keys(n.style) as (keyof StylePatch)[];
  const out: FormatRange[] = [];
  for (const o of list) {
    if (!contains(n, o)) {
      out.push(o);
      continue;
    }
    const style = { ...o.style };
    for (const k of keys) delete style[k];
    if (Object.keys(style).length) out.push({ ...o, style });
  }
  const style: StylePatch = { ...n.style };
  // "Off" / "general" only matters where an older overlapping range sets that field.
  for (const k of keys)
    if (
      (style[k] === false || style[k] === null) &&
      !out.some((o) => k in o.style && overlaps(o, n))
    )
      delete style[k];
  if (!Object.keys(style).length) return out;
  const last = out[out.length - 1];
  if (last && sameBounds(last, n))
    out[out.length - 1] = { ...last, style: { ...last.style, ...style } };
  else out.push({ ...n, style });
  return out;
}

/** The list with block `b` removed from every range (ranges split into up to four pieces). */
export function subtractFormats(list: readonly FormatRange[], b: Bounds): FormatRange[] {
  const out: FormatRange[] = [];
  for (const f of list) {
    if (!overlaps(f, b)) {
      out.push(f);
      continue;
    }
    const piece = (r1: number, c1: number, r2: number, c2: number) => {
      if (r1 <= r2 && c1 <= c2) out.push({ r1, c1, r2, c2, style: f.style });
    };
    piece(f.r1, f.c1, b.r1 - 1, f.c2); // above
    piece(b.r2 + 1, f.c1, f.r2, f.c2); // below
    const r1 = Math.max(f.r1, b.r1);
    const r2 = Math.min(f.r2, b.r2);
    piece(r1, f.c1, r2, b.c1 - 1); // left
    piece(r1, b.c2 + 1, r2, f.c2); // right
  }
  return out;
}

/** The list after inserting (count > 0) or deleting rows or columns at `at`. */
export function shiftFormats(
  list: readonly FormatRange[],
  axis: "row" | "col",
  at: number,
  count: number,
  insert: boolean,
): FormatRange[] {
  const [lo, hi, end] =
    axis === "row" ? (["r1", "r2", END_ROW] as const) : (["c1", "c2", END_COL] as const);
  const out: FormatRange[] = [];
  for (const f of list) {
    let a = f[lo];
    let b = f[hi];
    if (insert) {
      if (a >= at) a += count;
      if (b >= at && b !== end) b = Math.min(end, b + count);
      if (a > end) continue;
    } else {
      const gone = at + count; // first index after the deleted block
      a = a < at ? a : a >= gone ? a - count : at;
      if (b !== end) b = b < at ? b : b >= gone ? b - count : at - 1;
      if (b < a) continue;
    }
    out.push(a === f[lo] && b === f[hi] ? f : { ...f, [lo]: a, [hi]: b });
  }
  return out;
}
