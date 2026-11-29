// Primitive mutations with recorded inverses, and the undo/redo stacks.
// Operations change the document only through spliceBlocks and setTitle; each
// records its reverse in the transaction log. A failed batch runs the log
// backwards; an undo step does the same and records the redo log.

import type { Block, DocState } from "./model.ts";

/** One recorded change: reversing it records its own inverse into `tx`. */
export type Inverse = (tx: Tx) => void;

export interface Tx {
  state: DocState;
  log: Inverse[];
  /** Ids present in the document (kept in step with the blocks). */
  ids: Set<string>;
  /** Ids claimed by blocks created in this batch (to catch duplicates within it). */
  claimed: Set<string>;
  /** Ids of blocks inserted or replaced by a new object (still present or not). */
  touched: Set<string>;
  /** Ids inserted by this batch, in order (dropped again if deleted later in it). */
  inserted: string[];
  /** Ids removed by this batch that existed before it. */
  removed: Set<string>;
  titleChanged: boolean;
}

export function createTx(state: DocState): Tx {
  return {
    state,
    log: [],
    ids: new Set(state.blocks.map((b) => b.id)),
    claimed: new Set(),
    touched: new Set(),
    inserted: [],
    removed: new Set(),
    titleChanged: false,
  };
}

/**
 * Replaces `count` blocks at `index` with `items` (Array.prototype.splice).
 * A block replaced by another object with the same id counts as changed;
 * other removed ids count as deleted, new ids as inserted.
 */
export function spliceBlocks(tx: Tx, index: number, count: number, items: readonly Block[]): void {
  const removed = tx.state.blocks.splice(index, count, ...items);
  const newIds = new Set(items.map((b) => b.id));
  for (const b of removed)
    if (!newIds.has(b.id)) {
      tx.ids.delete(b.id);
      const at = tx.inserted.indexOf(b.id);
      if (at >= 0) tx.inserted.splice(at, 1);
      else tx.removed.add(b.id);
    }
  const oldIds = new Set(removed.map((b) => b.id));
  for (const b of items) {
    tx.touched.add(b.id);
    if (oldIds.has(b.id)) continue;
    // A block moved within the batch was removed then re-added: not new.
    if (tx.removed.has(b.id)) tx.removed.delete(b.id);
    else if (!tx.ids.has(b.id)) tx.inserted.push(b.id);
    tx.ids.add(b.id);
  }
  tx.log.push((t) => spliceBlocks(t, index, items.length, removed));
}

export function setTitle(tx: Tx, title: string): void {
  const old = tx.state.title;
  if (old === title) return;
  tx.state.title = title;
  tx.titleChanged = true;
  tx.log.push((t) => setTitle(t, old));
}

/** Runs a log backwards against the state; returns the transaction (its log redoes the change). */
export function revert(state: DocState, log: readonly Inverse[]): Tx {
  const tx = createTx(state);
  for (let i = log.length - 1; i >= 0; i--) log[i]!(tx);
  return tx;
}

/** Undo and redo stacks (one entry per step). */
export class History<E> {
  undoStack: E[] = [];
  redoStack: E[] = [];
  limit: number;

  constructor(limit = 200) {
    this.limit = limit;
  }

  record(entry: E): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }
}
