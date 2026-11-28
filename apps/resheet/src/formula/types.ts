// Contract between core/ and the formula engine. core/ depends only on this
// file and on formula/index.ts exports; the engine reads the live WorkbookState.

import type { Cow } from "../core/history.ts";
import type { WorkbookState } from "../core/model.ts";

/** A draft state to calculate instead of the live one, with its copy-on-write set. */
export interface Draft {
  state: WorkbookState;
  cow: Cow;
}

export interface CellKey {
  sheetId: string;
  /** 0-based. */
  row: number;
  /** 0-based. */
  col: number;
}

export interface EngineOptions {
  /** Clock for TODAY() and NOW(); injectable for tests. Defaults to () => new Date(). */
  now?: () => Date;
}

export interface FormulaEngine {
  /**
   * Re-parses every formula cell in the state, rebuilds the dependency graph
   * and recalculates everything. Called on load and after structural changes
   * (row/column insert or delete, tab add/rename/delete/move).
   * Returns the formula cells whose computed value changed (compared with the
   * `value` the cell held before; errors compare by code and message). A cell
   * without a previous value (new formula, first load) counts as changed.
   * Never throws on formula content: bad formulas become error values.
   */
  rebuild(): CellKey[];
  /**
   * Incremental recalculation after the inputs of `changed` cells were
   * written (formula or not, including cells that were deleted). Re-registers
   * those cells' dependencies, then recomputes all transitive dependents in
   * topological order, plus volatile cells (TODAY, NOW).
   * Returns the recomputed formula cells whose value changed (as for rebuild).
   */
  update(changed: CellKey[]): CellKey[];
  /**
   * rebuild and update as generators that yield every few thousand cells, run
   * against `draft` when given (the live state is not touched: cells shared
   * with it are copied before their value is written). The engine's own index
   * then describes the draft; rebuild() against the live state if the draft is
   * dropped.
   */
  rebuildSteps(draft?: Draft): Generator<void, CellKey[], void>;
  updateSteps(changed: CellKey[], draft?: Draft): Generator<void, CellKey[], void>;
  /** Counters for tests and profiling. */
  readonly stats: { evaluations: number };
}

export type CreateEngine = (state: WorkbookState, options?: EngineOptions) => FormulaEngine;

/**
 * Structural edits used to rewrite formula text. Rows/cols are 0-based;
 * sheet names are matched case-insensitively.
 */
export type StructuralEdit =
  | { kind: "insertRows"; sheet: string; at: number; count: number }
  | { kind: "deleteRows"; sheet: string; at: number; count: number }
  | { kind: "insertCols"; sheet: string; at: number; count: number }
  | { kind: "deleteCols"; sheet: string; at: number; count: number }
  | { kind: "renameSheet"; from: string; to: string }
  | { kind: "deleteSheet"; sheet: string };
