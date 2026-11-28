// Undo log of inverse closures over primitive mutations, and undo/redo stacks.
// Every mutation of workbook state during an operation goes through a
// primitive here, which records how to reverse it. Rolling back a failed batch
// and undoing a step both run the log backwards.

import type { CellKey } from "../formula/types.ts";
import { type Cell, type Sheet, getCell, putCell } from "./model.ts";

export type Inverse = (tx: Tx) => void;

/** One transaction: the undo log plus what changed, for the engine and listeners. */
export interface Tx {
  log: Inverse[];
  /** Cells whose input changed (the formula engine must re-read them). */
  inputs: CellKey[];
  /** Every cell that changed, including style-only changes. */
  touched: CellKey[];
  /** Rows, columns or tabs changed: formulas need a full engine rebuild. */
  rebuild: boolean;
  /** Something besides cells changed (filters, widths, tab order…): redraw everything. */
  layout: boolean;
}

export function createTx(): Tx {
  return { log: [], inputs: [], touched: [], rebuild: false, layout: false };
}

/**
 * Writes (or deletes, when `cell` is undefined) a cell and records the inverse.
 * `track: false` skips change tracking (formula rewrites during structural ops,
 * which rebuild anyway and whose positions are about to shift).
 */
export function writeCell(
  tx: Tx,
  sheet: Sheet,
  row: number,
  col: number,
  cell: Cell | undefined,
  track = true,
): void {
  const old = getCell(sheet, row, col);
  if (old === cell) return;
  putCell(sheet, row, col, cell);
  if (track) {
    const key = { sheetId: sheet.id, row, col };
    tx.touched.push(key);
    if (old?.input !== cell?.input) tx.inputs.push(key);
  }
  tx.log.push((t) => writeCell(t, sheet, row, col, old, track));
}

/**
 * Sets (or deletes, when `value` is undefined) a property and records the inverse.
 * `kind` says whether the change needs a formula rebuild or only a redraw.
 */
export function setProp<T extends object, K extends keyof T>(
  tx: Tx,
  obj: T,
  key: K,
  value: T[K] | undefined,
  kind: "rebuild" | "layout",
): void {
  const had = Object.hasOwn(obj, key);
  const old = obj[key];
  if (value === undefined) Reflect.deleteProperty(obj, key);
  else obj[key] = value;
  tx.layout = true;
  if (kind === "rebuild") tx.rebuild = true;
  tx.log.push((t) => setProp(t, obj, key, had ? old : undefined, kind));
}

/**
 * Moves the cells tracked so far in `tx` for a row/column insert or delete on
 * a sheet (dropping those in a deleted block), so a batch reports cells at
 * their final positions. Records the inverse, so undo reports them correctly too.
 */
export function shiftTracked(
  tx: Tx,
  sheetId: string,
  axis: "row" | "col",
  at: number,
  count: number,
  insert: boolean,
): void {
  const gone = new Set<CellKey>();
  for (const k of tx.touched) {
    if (k.sheetId !== sheetId || k[axis] < at) continue;
    if (insert) k[axis] += count;
    else if (k[axis] >= at + count) k[axis] -= count;
    else gone.add(k);
  }
  if (gone.size) {
    tx.touched = tx.touched.filter((k) => !gone.has(k));
    tx.inputs = tx.inputs.filter((k) => !gone.has(k));
  }
  tx.log.push((t) => shiftTracked(t, sheetId, axis, at, count, !insert));
}

/** Runs a log backwards; returns what the reversal changed. */
export function revert(log: readonly Inverse[]): Tx {
  const tx = createTx();
  for (let i = log.length - 1; i >= 0; i--) log[i]!(tx);
  return tx;
}

/** Undo and redo stacks of entries (one entry per successful batch). */
export class History<E> {
  undoStack: E[] = [];
  redoStack: E[] = [];
  limit: number;

  constructor(limit = 100) {
    this.limit = limit;
  }

  /** Records a new step; clears redo (except the entries `keepRedo` returns true for). */
  record(entry: E, keepRedo?: (e: E) => boolean): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = keepRedo ? this.redoStack.filter(keepRedo) : [];
  }
}
