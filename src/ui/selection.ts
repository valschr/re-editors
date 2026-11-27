// Pure selection, keyboard and editing helpers (no DOM, no Preact).

import {
  type Bounds,
  cellValue,
  formatCellAddress,
  formatRange,
  indexToCol,
  isTags,
  type Sheet,
  splitTags,
  type Workbook,
} from "../core/index.ts";
import { FUNCTION_NAMES } from "../formula/index.ts";
import type { Selection } from "./types.ts";

/** The rows and columns shown: `order` holds stored rows in display order (null = identity). */
export interface View {
  rows: number;
  cols: number;
  order: number[] | null;
}

/** The active sheet's view. */
export const viewOf = (wb: Workbook): View => {
  const s = wb.activeSheet;
  return { rows: s.rowCount, cols: s.colCount, order: wb.visibleRows() };
};

/** Reference highlight colours (classes ss-ref0..5). */
export const REF_COLORS = 6;

const inverse = new WeakMap<number[], Map<number, number>>();

/** Display index of a stored row, or -1 when the row is filtered out. */
export function toDisplay(v: View, row: number): number {
  if (!v.order) return row < v.rows ? row : -1;
  let m = inverse.get(v.order);
  if (!m) {
    m = new Map();
    for (let i = 0; i < v.order.length; i++) m.set(v.order[i]!, i);
    inverse.set(v.order, m);
  }
  return m.get(row) ?? -1;
}

/** Stored row at a display index (-1 when out of range). */
export function toStored(v: View, d: number): number {
  return v.order ? (v.order[d] ?? -1) : d >= 0 && d < v.rows ? d : -1;
}

export const rowsShown = (v: View): number => (v.order ? v.order.length : v.rows);

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export const single = (row: number, col: number): Selection => ({
  anchor: { row, col },
  focus: { row, col },
});

/** Stored bounds of a selection, whole rows/columns expanded to the sheet size. */
export function selBounds(s: Selection, v: View): Bounds {
  const m = s.mode;
  const wc = m === "cols" || m === "all";
  const wr = m === "rows" || m === "all";
  return {
    r1: wc ? 0 : Math.min(s.anchor.row, s.focus.row),
    r2: wc ? v.rows - 1 : Math.max(s.anchor.row, s.focus.row),
    c1: wr ? 0 : Math.min(s.anchor.col, s.focus.col),
    c2: wr ? v.cols - 1 : Math.max(s.anchor.col, s.focus.col),
  };
}

/** The selection as A1 text: "B2", "B2:C4", "B:C" (columns), "2:3" (rows), "A:Z" (all). */
export function selRange(s: Selection, v: View): string {
  const b = selBounds(s, v);
  if (s.mode === "cols" || s.mode === "all") return `${indexToCol(b.c1)}:${indexToCol(b.c2)}`;
  if (s.mode === "rows") return `${b.r1 + 1}:${b.r2 + 1}`;
  const a = formatCellAddress({ row: b.r1, col: b.c1 });
  return b.r1 === b.r2 && b.c1 === b.c2 ? a : `${a}:${formatCellAddress({ row: b.r2, col: b.c2 })}`;
}

/** Display-space bounds for drawing (null when an end is filtered out). */
export function displayBounds(s: Selection, v: View): Bounds | null {
  const b = selBounds(s, v);
  if (s.mode === "cols" || s.mode === "all") return { ...b, r1: 0, r2: rowsShown(v) - 1 };
  const a = toDisplay(v, s.anchor.row);
  const f = toDisplay(v, s.focus.row);
  if (a < 0 || f < 0) return null;
  return { ...b, r1: Math.min(a, f), r2: Math.max(a, f) };
}

/**
 * The row itself when displayed, else the nearest displayed stored row below it,
 * else above it (-1 when nothing is displayed).
 */
export function nearestShown(v: View, row: number): number {
  if (!v.order) return Math.min(row, v.rows - 1);
  let below = -1;
  let above = -1;
  for (const r of v.order) {
    if (r === row) return r;
    if (r > row) {
      if (below < 0 || r < below) below = r;
    } else if (r > above) above = r;
  }
  return below >= 0 ? below : above;
}

/** Min and max display positions of the displayed stored rows in r1..r2 (null if none). */
export function displaySpan(v: View, r1: number, r2: number): [number, number] | null {
  r2 = Math.min(r2, v.rows - 1);
  if (!v.order) return r1 <= r2 ? [r1, r2] : null;
  let a = -1;
  let b = -1;
  v.order.forEach((r, d) => {
    if (r >= r1 && r <= r2) {
      if (a < 0) a = d;
      b = d;
    }
  });
  return a < 0 ? null : [a, b];
}

/**
 * Address box text. In a filtered or sorted view a selection that is not one
 * contiguous stored run shows the active cell and its size, e.g. "A4 (4R × 2C)".
 */
export function addrText(s: Selection, v: View): string {
  const m = s.mode;
  if (!v.order || m === "cols" || m === "all") return selRange(s, v);
  const b = selBounds(s, v);
  const rows = selRows(s, v);
  const rs = runs(rows, b.c1, b.c2);
  if (!rs.length) return selRange(s, v);
  if (rs.length === 1) {
    const r = rs[0]!;
    return m === "rows" ? `${r.r1 + 1}:${r.r2 + 1}` : boundsText(r);
  }
  return `${formatCellAddress(s.anchor)} (${rows.length}R × ${b.c2 - b.c1 + 1}C)`;
}

/** Stored rows shown in the selection, in display order (filtered/sorted views only). */
export function selRows(s: Selection, v: View): number[] {
  const b = displayBounds(s, v);
  return b && v.order ? v.order.slice(b.r1, b.r2 + 1) : [];
}

/** Numbers summarised for the status area (like a spreadsheet's selection sum). */
export interface SelStats {
  /** Non-empty cells. */
  count: number;
  /** Cells whose value is a number. */
  nums: number;
  sum: number;
}

/**
 * Sum and counts over the displayed cells of a multi-cell selection (null for
 * a single cell). Uses computed values; text, booleans and errors count but do
 * not add. Visits only stored cells, so whole-column selections stay cheap.
 */
export function selectionStats(sheet: Sheet, s: Selection, v: View): SelStats | null {
  const b = selBounds(s, v);
  if (b.r1 === b.r2 && b.c1 === b.c2) return null;
  const shown = v.order ? new Set(selRows(s, v)) : null;
  const st: SelStats = { count: 0, nums: 0, sum: 0 };
  const add = (cell: Parameters<typeof cellValue>[0]) => {
    const val = cellValue(cell);
    if (val === null || val === "") return;
    st.count++;
    if (typeof val === "number") {
      st.nums++;
      st.sum += val;
    }
  };
  const width = b.c2 - b.c1 + 1;
  for (const [r, row] of sheet.rows) {
    if (shown ? !shown.has(r) : r < b.r1 || r > b.r2) continue;
    if (width < row.size) for (let c = b.c1; c <= b.c2; c++) add(row.get(c));
    else for (const [c, cell] of row) if (c >= b.c1 && c <= b.c2) add(cell);
  }
  return st;
}

/** Bounds per run of consecutive stored rows (ascending) in `rows`. */
export function runs(rows: number[], c1: number, c2: number): Bounds[] {
  const out: Bounds[] = [];
  for (const r of [...rows].sort((x, y) => x - y)) {
    const l = out[out.length - 1];
    if (l && l.r2 + 1 === r) l.r2 = r;
    else out.push({ r1: r, r2: r, c1, c2 });
  }
  return out;
}

export const boundsText = (b: Bounds): string =>
  formatRange({ start: { row: b.r1, col: b.c1 }, end: { row: b.r2, col: b.c2 } });

/**
 * A1 ranges of the cells shown in the selection: one per run of stored rows in
 * a filtered or sorted view (hidden rows are skipped), else the single range.
 */
export function selRanges(s: Selection, v: View): string[] {
  if (!v.order) return [selRange(s, v)];
  const b = selBounds(s, v);
  return runs(selRows(s, v), b.c1, b.c2).map(boundsText);
}

/** Moves the anchor (or the focus when extending) by display rows and columns. */
export function moveSel(s: Selection, v: View, dr: number, dc: number, extend: boolean): Selection {
  const from = extend ? s.focus : s.anchor;
  const n = rowsShown(v);
  const d = Math.max(0, toDisplay(v, from.row));
  const row = n ? toStored(v, clamp(d + dr, 0, n - 1)) : from.row;
  const p = { row, col: clamp(from.col + dc, 0, v.cols - 1) };
  if (!extend) return { anchor: p, focus: { ...p } };
  const mode = s.mode === "all" || !s.mode ? undefined : s.mode;
  return mode ? { anchor: s.anchor, focus: p, mode } : { anchor: s.anchor, focus: p };
}

export type KeyAction =
  | { t: "move"; dr: number; dc: number; extend: boolean }
  | { t: "edit"; text?: string }
  | { t: "numfmt"; kind: "number" | "currency" | "percent" }
  | {
      t:
        | "clear"
        | "undo"
        | "redo"
        | "bold"
        | "italic"
        | "all"
        | "copy"
        | "cut"
        | "paste"
        | "find"
        | "replace"
        | "filldown"
        | "fillright";
    };

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};
const MOD_KEYS: Record<string, KeyAction["t"]> = {
  b: "bold",
  i: "italic",
  a: "all",
  c: "copy",
  x: "cut",
  v: "paste",
  y: "redo",
  f: "find",
  h: "replace",
  d: "filldown",
  r: "fillright",
};

const NUMFMT_KEYS: Record<string, "number" | "currency" | "percent"> = {
  "1": "number",
  "!": "number",
  "4": "currency",
  $: "currency",
  "5": "percent",
  "%": "percent",
};

/** Maps a key event on the grid (not editing) to an action; `page` is rows per page. */
export function keyAction(e: KeyLike, page: number): KeyAction | null {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;
  const arrow = ARROWS[k];
  const I = Infinity;
  if (arrow) {
    const [dr, dc] = mod ? [arrow[0] * I, arrow[1] * I] : arrow;
    return { t: "move", dr, dc, extend: e.shiftKey };
  }
  if (k === "Tab") return { t: "move", dr: 0, dc: e.shiftKey ? -1 : 1, extend: false };
  if (k === "Enter") return { t: "move", dr: e.shiftKey ? -1 : 1, dc: 0, extend: false };
  if (k === "PageDown" || k === "PageUp")
    return { t: "move", dr: k === "PageUp" ? -page : page, dc: 0, extend: e.shiftKey };
  if (k === "Home" || k === "End")
    return {
      t: "move",
      dr: mod ? (k === "Home" ? -I : I) : 0,
      dc: k === "Home" ? -I : I,
      extend: e.shiftKey,
    };
  if (k === "F2") return { t: "edit" };
  if (k === "Delete" || k === "Backspace") return { t: "clear" };
  if (mod && !e.altKey) {
    const l = k.toLowerCase();
    if (l === "z") return { t: e.shiftKey ? "redo" : "undo" };
    // Ctrl/Cmd+Shift+1/4/5 (the key may arrive shifted: "!", "$", "%").
    const kind = e.shiftKey ? NUMFMT_KEYS[l] : undefined;
    if (kind) return { t: "numfmt", kind };
    const t = MOD_KEYS[l];
    return t ? ({ t } as KeyAction) : null;
  }
  if (k.length === 1 && !e.altKey) return { t: "edit", text: k };
  return null;
}

/** True when the caret follows "=", "(", "," or an operator, where a clicked reference fits. */
export function canPointRef(text: string, caret: number): boolean {
  if (!text.startsWith("=")) return false;
  const before = text.slice(0, caret).trimEnd();
  return /[=(,+\-*/^&<>:;]$/.test(before);
}

// ------------------------------------------------------------------ tags

/** All tags used in a column (first spelling wins), in first-seen order. */
export function columnTags(sheet: Sheet, col: number): string[] {
  const seen = new Map<string, string>();
  for (const row of sheet.rows.values()) {
    const input = row.get(col)?.input;
    if (isTags(input))
      for (const t of input.tags) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()];
}

export function columnHasTags(sheet: Sheet, col: number): boolean {
  for (const row of sheet.rows.values()) if (isTags(row.get(col)?.input)) return true;
  return false;
}

/** The comma-separated token around the caret. */
export function tagToken(
  text: string,
  caret: number,
): { start: number; end: number; token: string } {
  const start = text.lastIndexOf(",", caret - 1) + 1;
  const e = text.indexOf(",", caret);
  const end = e < 0 ? text.length : e;
  return { start, end, token: text.slice(start, end).trim() };
}

/** Column tags matching the current token, minus tags already entered. */
export function tagSuggestions(text: string, caret: number, all: string[], max = 8): string[] {
  const { start, end, token } = tagToken(text, caret);
  const t = token.toLowerCase();
  const present = new Set(
    splitTags(text.slice(0, start) + text.slice(end)).map((x) => x.toLowerCase()),
  );
  return all
    .filter((x) => {
      const l = x.toLowerCase();
      return l !== t && l.includes(t) && !present.has(l);
    })
    .slice(0, max);
}

/** Replaces the token at the caret with `tag`; returns the new text and caret. */
export function completeTag(
  text: string,
  caret: number,
  tag: string,
): { text: string; caret: number } {
  const { start, end } = tagToken(text, caret);
  const before = text.slice(0, start) + (start > 0 ? " " : "") + tag;
  const after = end < text.length ? text.slice(end) : ", ";
  return { text: before + after, caret: before.length + (end < text.length ? 0 : 2) };
}

/**
 * The function name being typed at the caret in a formula: letters right
 * after "=", an operator, "(", "," or a space, outside quotes, with no
 * name character after the caret. Just "=" gives an empty token.
 */
export function fnToken(text: string, caret: number): { start: number; token: string } | null {
  if (!text.startsWith("=") || /^[\w.(]/.test(text.slice(caret))) return null;
  const before = text.slice(0, caret);
  if (!/^(?:[^"']|"[^"]*"|'[^']*')*$/.test(before)) return null; // inside a quote
  const m = /(?:^=|[-=(,+*/^&<>\s])([A-Za-z][A-Za-z.]*)?$/.exec(before);
  if (!m || (!m[1] && caret !== 1)) return null;
  return { start: caret - (m[1]?.length ?? 0), token: m[1] ?? "" };
}

/** Function names starting with the token at the caret (all of them right after "="). */
export function fnSuggestions(text: string, caret: number): string[] {
  const t = fnToken(text, caret)?.token.toUpperCase();
  return t === undefined ? [] : FUNCTION_NAMES.filter((f) => f.startsWith(t));
}

/** Replaces the function token at the caret with `name(`. */
export function completeFn(
  text: string,
  caret: number,
  name: string,
): { text: string; caret: number } {
  const start = fnToken(text, caret)?.start ?? caret;
  const before = text.slice(0, start) + name + "(";
  return { text: before + text.slice(caret), caret: before.length };
}

/** Appends the ")" a formula is missing (outside quotes), as Excel does on commit. */
export function closeParens(text: string): string {
  if (!text.startsWith("=")) return text;
  let depth = 0;
  let q = "";
  for (const ch of text) {
    if (q) q = ch === q ? "" : q;
    else if (ch === '"' || ch === "'") q = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
  }
  return q ? text : text + ")".repeat(depth);
}

/** Column containing x, given prefix-sum lefts (length cols + 1). */
export function colAt(lefts: number[], x: number): number {
  let lo = 0;
  let hi = lefts.length - 2;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (lefts[m]! <= x) lo = m;
    else hi = m - 1;
  }
  return Math.max(0, lo);
}
