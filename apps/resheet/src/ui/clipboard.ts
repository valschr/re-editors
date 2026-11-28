// Copy and paste as TSV. Internal pastes keep inputs and styles and shift
// relative references; external text (Excel, Sheets) is typed-converted.

import {
  type Bounds,
  type Cell,
  type CellInput,
  cellValue,
  formatCellAddress,
  formatComputed,
  formatRange,
  isFormula,
  type Op,
  parseClipboard,
  parseTypedInput,
  type Sheet,
  toClipboard,
  styleAt,
} from "../core/index.ts";
import { shiftFormula } from "../formula/index.ts";

/** What the grid last copied: the TSV text plus the source cells. */
export interface Clip {
  text: string;
  /** Stored source row of each copied row, and the left source column. */
  rows: number[];
  col: number;
  cells: (Cell | undefined)[][];
  cut: boolean;
}

/**
 * Copies stored rows `rows` (default b.r1..b.r2, in that order) over columns
 * b.c1..b.c2: TSV of displayed values, plus the cells for internal paste.
 */
export function copyRange(sheet: Sheet, b: Bounds, cut = false, rows?: number[]): Clip {
  rows ??= Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => b.r1 + i);
  const cells: (Cell | undefined)[][] = [];
  const text: string[][] = [];
  for (const r of rows) {
    const row = sheet.rows.get(r);
    const cr: (Cell | undefined)[] = [];
    const tr: string[] = [];
    for (let c = b.c1; c <= b.c2; c++) {
      const cell = row?.get(c);
      // The style the cell shows (format ranges included) travels with it.
      const copy = cell && structuredClone(cell);
      const st = copy && styleAt(sheet, r, c, cell);
      if (copy) {
        if (st) copy.style = st;
        else delete copy.style;
      }
      cr.push(copy);
      tr.push(formatComputed(cellValue(cell)));
    }
    cells.push(cr);
    text.push(tr);
  }
  return { text: toClipboard(text), rows, col: b.c1, cells, cut };
}

const range = (r1: number, c1: number, r2: number, c2: number) =>
  formatRange({ start: { row: r1, col: c1 }, end: { row: r2, col: c2 } });

/**
 * Ops for pasting `text` into the target selection `t` (display rows). `rowAt`
 * maps a row offset from t.r1 to a stored row (-1 past the end); by default
 * t.r1 + i. Successive rows go to successive displayed rows, one `set` per run
 * of consecutive stored rows. When `text` is what `clip` copied, the source
 * cells are pasted (styles kept, formulas shifted unless cut). A block that
 * divides the selection evenly is tiled over it.
 */
export function pasteOps(
  text: string,
  clip: Clip | null,
  t: Bounds,
  tab: string,
  rowAt = (i: number) => t.r1 + i,
): { ops: Op[]; rows: number[]; cols: number } {
  const internal = clip !== null && clip.text === text;
  const src: (Cell | undefined)[][] = internal
    ? clip.cells
    : parseClipboard(text).map((r) => r.map((s) => ({ input: parseTypedInput(s) ?? "" })));
  const h = src.length;
  const w = src.reduce((n, r) => Math.max(n, r.length), 0);
  const tr: number[] = [];
  if (!h || !w) return { ops: [], rows: tr, cols: 0 };
  const th = t.r2 - t.r1 + 1;
  const tw = t.c2 - t.c1 + 1;
  const rows = th > h && th % h === 0 && tw % w === 0 ? th : h;
  const cols = tw > w && tw % w === 0 && th % h === 0 ? tw : w;
  for (let i = 0; i < rows; i++) {
    const r = rowAt(i);
    if (r < 0) break;
    tr.push(r);
  }
  const sets: Op[] = [];
  const clears: Op[] = [];
  const fmts: Op[] = [];
  let values: CellInput[][] = [];
  tr.forEach((r, i) => {
    const vr: CellInput[] = [];
    for (let j = 0; j < cols; j++) {
      const cell = src[i % h]![j % w];
      let input: CellInput = cell && cell.input !== "" ? cell.input : null;
      if (internal && !clip.cut && isFormula(input))
        input = shiftFormula(
          input as string,
          r - clip.rows[i % h]!,
          t.c1 + j - (clip.col + (j % w)),
        );
      vr.push(input);
      const st = internal && cell?.style;
      if (st && (st.bold || st.italic || st.strike)) {
        const a = formatCellAddress({ row: r, col: t.c1 + j });
        fmts.push({ op: "format", tab, range: a, ...st });
      }
    }
    values.push(vr);
    if (tr[i + 1] !== r + 1) {
      const r1 = r - values.length + 1;
      if (internal) clears.push({ op: "clear", tab, range: range(r1, t.c1, r, t.c1 + cols - 1) });
      sets.push({ op: "set", tab, range: formatCellAddress({ row: r1, col: t.c1 }), values });
      values = [];
    }
  });
  return { ops: [...clears, ...sets, ...fmts], rows: tr, cols };
}

/** Writes text to the system clipboard when no copy event fired (Safari without a selection). */
export function writeClipboard(text: string): void {
  void globalThis.navigator?.clipboard?.writeText(text).catch(() => {});
}

export function readClipboard(): Promise<string> {
  const c = globalThis.navigator?.clipboard;
  return c ? c.readText() : Promise.reject(new Error("no clipboard"));
}
