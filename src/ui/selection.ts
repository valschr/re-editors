// Pure selection, keyboard and editing helpers (no DOM, no Preact).

import {
  type Bounds,
  formatCellAddress,
  formatRange,
  indexToCol,
  isTags,
  type Sheet,
  splitTags,
  type Workbook,
} from "../core/index.ts";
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

/** Stored rows shown in the selection, in display order (filtered/sorted views only). */
export function selRows(s: Selection, v: View): number[] {
  const b = displayBounds(s, v);
  return b && v.order ? v.order.slice(b.r1, b.r2 + 1) : [];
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
  | { t: "clear" | "undo" | "redo" | "bold" | "italic" | "all" | "copy" | "cut" | "paste" };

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
