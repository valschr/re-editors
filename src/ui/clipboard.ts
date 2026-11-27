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
} from "../core/index.ts";
import { shiftFormula } from "../formula/index.ts";

/** What the grid last copied: the TSV text plus the source cells. */
export interface Clip {
  text: string;
  /** Top-left stored source cell. */
  row: number;
  col: number;
  cells: (Cell | undefined)[][];
  cut: boolean;
}

/** Copies a stored range: TSV of displayed values, plus the cells for internal paste. */
export function copyRange(sheet: Sheet, b: Bounds, cut = false): Clip {
  const cells: (Cell | undefined)[][] = [];
  const text: string[][] = [];
  for (let r = b.r1; r <= b.r2; r++) {
    const row = sheet.rows.get(r);
    const cr: (Cell | undefined)[] = [];
    const tr: string[] = [];
    for (let c = b.c1; c <= b.c2; c++) {
      const cell = row?.get(c);
      cr.push(cell && structuredClone(cell));
      tr.push(formatComputed(cellValue(cell)));
    }
    cells.push(cr);
    text.push(tr);
  }
  return { text: toClipboard(text), row: b.r1, col: b.c1, cells, cut };
}

const range = (r1: number, c1: number, r2: number, c2: number) =>
  formatRange({ start: { row: r1, col: c1 }, end: { row: r2, col: c2 } });

/**
 * Ops for pasting `text` into the target selection `t`. When `text` is what
 * `clip` copied, the source cells are pasted (styles kept, formulas shifted
 * unless cut). A block that divides the selection evenly is tiled over it.
 */
export function pasteOps(text: string, clip: Clip | null, t: Bounds, tab: string): Op[] {
  const internal = clip !== null && clip.text === text;
  const src: (Cell | undefined)[][] = internal
    ? clip.cells
    : parseClipboard(text).map((r) => r.map((s) => ({ input: parseTypedInput(s) ?? "" })));
  const h = src.length;
  const w = src.reduce((n, r) => Math.max(n, r.length), 0);
  if (!h || !w) return [];
  const th = t.r2 - t.r1 + 1;
  const tw = t.c2 - t.c1 + 1;
  const rows = th > h && th % h === 0 && tw % w === 0 ? th : h;
  const cols = tw > w && tw % w === 0 && th % h === 0 ? tw : w;
  const values: CellInput[][] = [];
  const ops: Op[] = [];
  for (let i = 0; i < rows; i++) {
    const vr: CellInput[] = [];
    for (let j = 0; j < cols; j++) {
      const cell = src[i % h]![j % w];
      let input: CellInput = cell && cell.input !== "" ? cell.input : null;
      if (internal && !clip.cut && isFormula(input))
        input = shiftFormula(
          input as string,
          t.r1 + i - (clip.row + (i % h)),
          t.c1 + j - (clip.col + (j % w)),
        );
      vr.push(input);
      const st = internal && cell?.style;
      if (st && (st.bold || st.italic || st.strike)) {
        const a = formatCellAddress({ row: t.r1 + i, col: t.c1 + j });
        ops.push({ op: "format", tab, range: a, ...st });
      }
    }
    values.push(vr);
  }
  const target = range(t.r1, t.c1, t.r1 + rows - 1, t.c1 + cols - 1);
  return [
    ...(internal ? [{ op: "clear", tab, range: target } as Op] : []),
    { op: "set", tab, range: formatCellAddress({ row: t.r1, col: t.c1 }), values },
    ...ops,
  ];
}

/** Writes text to the system clipboard when no copy event fired (Safari without a selection). */
export function writeClipboard(text: string): void {
  void globalThis.navigator?.clipboard?.writeText(text).catch(() => {});
}

export function readClipboard(): Promise<string> {
  const c = globalThis.navigator?.clipboard;
  return c ? c.readText() : Promise.reject(new Error("no clipboard"));
}
