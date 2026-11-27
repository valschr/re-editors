// Contract between core/ and the formula engine. core/ depends only on this
// file and on formula/index.ts exports; the engine reads the live WorkbookState.

import type { WorkbookState } from "../core/model.ts";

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
   */
  rebuild(): CellKey[];
  /**
   * Incremental recalculation after the inputs of `changed` cells were
   * written (formula or not, including cells that were deleted). Re-registers
   * those cells' dependencies, then recomputes all transitive dependents in
   * topological order, plus volatile cells (TODAY, NOW).
   * Returns every formula cell whose value was recomputed.
   */
  update(changed: CellKey[]): CellKey[];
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
