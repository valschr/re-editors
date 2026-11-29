// Primitive mutations with recorded inverses, and the undo/redo stacks.
// Operations change the deck only through spliceSlides and setDeckProps; each
// records its reverse in the transaction log. A failed batch runs the log
// backwards; an undo step does the same and records the redo log.

import type { DeckState, Slide } from "./model.ts";

/** One recorded change: reversing it records its own inverse into `tx`. */
export type Inverse = (tx: Tx) => void;

export interface Tx {
  state: DeckState;
  log: Inverse[];
}

export const createTx = (state: DeckState): Tx => ({ state, log: [] });

/** Replaces `count` slides at `index` (0-based) with `items` (Array.prototype.splice). */
export function spliceSlides(tx: Tx, index: number, count: number, items: readonly Slide[]): void {
  const removed = tx.state.slides.splice(index, count, ...items);
  tx.log.push((t) => spliceSlides(t, index, items.length, removed));
}

/** Replaces the slide at `index` with a new object. */
export const replaceSlide = (tx: Tx, index: number, slide: Slide): void =>
  spliceSlides(tx, index, 1, [slide]);

type DeckProps = Pick<DeckState, "title" | "theme" | "themeOverrides">;

export function setDeckProps(
  tx: Tx,
  patch: { [K in keyof DeckProps]?: DeckProps[K] | undefined },
): void {
  const old: { [K in keyof DeckProps]?: DeckProps[K] | undefined } = {};
  for (const k of Object.keys(patch) as (keyof DeckProps)[]) {
    (old as Record<string, unknown>)[k] = tx.state[k];
    const v = patch[k];
    if (v === undefined) delete tx.state[k];
    else (tx.state as unknown as Record<string, unknown>)[k] = v;
  }
  tx.log.push((t) => setDeckProps(t, old));
}

/** Runs a log backwards against the state; returns the transaction (its log redoes the change). */
export function revert(state: DeckState, log: readonly Inverse[]): Tx {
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
