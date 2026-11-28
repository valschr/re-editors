// Contract between the UI pieces built in parallel: the grid/editing core
// (Spreadsheet, Grid, editor, formula bar) and the chrome (Toolbar, TabBar,
// FilterMenu, FilterChips). Change only with the project manager.

import type {
  ApplyOptions,
  ApplyResult,
  AsyncApplyOptions,
  CellAddr,
  HistoryOptions,
  Op,
  ReadResult,
  Workbook,
  WorkbookSnapshot,
} from "../core/index.ts";

/**
 * Selection inside the active sheet. Rows are STORED (0-based) row indices; in
 * a filtered or sorted view the selection covers the DISPLAYED rows between
 * the anchor's and the focus's display positions (hidden rows are not part of it).
 */
export interface Selection {
  /** Where the selection started (the active cell). */
  anchor: CellAddr;
  /** The opposite corner. anchor === focus for a single cell. */
  focus: CellAddr;
  /** Set when a whole column or row header was clicked. */
  mode?: "cells" | "cols" | "rows" | "all";
}

/**
 * Controller handed to every chrome component. Created once per mounted
 * Spreadsheet by the grid/editing core.
 */
export interface UiController {
  readonly wb: Workbook;
  readonly readOnly: boolean;
  /** Current selection on the active sheet. */
  readonly selection: Selection;
  /** The selection as an A1 range on the active sheet, e.g. "B2:C4" (no sheet prefix). */
  selectedRange(): string;
  /** Applies ops through the workbook (no-op returning an error result when readOnly). */
  apply(ops: Op[]): ApplyResult;
  /** Returns keyboard focus to the grid. */
  focusGrid(): void;
  /** Opens the filter menu for a 0-based column, anchored to a DOM rect. */
  openFilterMenu(col: number, anchor: DOMRect): void;
  /** Starts editing the active cell (e.g. after a toolbar action). */
  startEdit(initialText?: string): void;
  /** Undo / redo one batch (only "user" steps with undoScope "user"); false when readOnly or nothing to do. */
  undo(): boolean;
  redo(): boolean;
  /** Whether undo / redo would do something (same scope as undo and redo). */
  canUndo(): boolean;
  canRedo(): boolean;
  /**
   * Switches to a tab by id. While a formula is being edited, only the view
   * switches (the edit stays open so cells there can be referenced).
   */
  activateTab(id: string): void;
  /** Opens the find bar (with the replace row unless readOnly). */
  openFind?(replace?: boolean): void;
}

/** Props for chrome components: <Toolbar ui />, <TabBar ui />, <FilterChips ui />. */
export interface ChromeProps {
  ui: UiController;
  /** Bumps on every workbook change so chrome re-renders. */
  version: number;
}

export interface FilterMenuProps extends ChromeProps {
  /** 0-based column. */
  col: number;
  anchor: DOMRect;
  onClose(): void;
}

/**
 * Imperative handle exposed through the Spreadsheet `ref` (agent surface).
 * It is the host's and agent's channel, so it is NOT limited by `readOnly`:
 * `apply`, `undo` and `redo` here change the workbook even when the component
 * is read-only (`readOnly` only blocks people using the UI).
 */
export interface SpreadsheetHandle {
  readonly workbook: Workbook;
  /** Applies ops; pass `{ origin: "agent" }` so change events and per-origin undo can tell agent edits apart. */
  apply(ops: Op[] | Op, opts?: ApplyOptions): ApplyResult;
  /** apply for large batches: works in slices on a draft, commits at once (see Workbook.applyAsync). */
  applyAsync(ops: Op[] | Op, opts?: AsyncApplyOptions): Promise<ApplyResult>;
  snapshot(): WorkbookSnapshot;
  read(range?: string, opts?: { tab?: string; maxRows?: number }): ReadResult;
  /** Undoes the last step, or the last step of `{ origin }` (see Workbook.undo). */
  undo(opts?: HistoryOptions): boolean;
  redo(opts?: HistoryOptions): boolean;
  /**
   * Briefly highlights ranges ("B2", "A1:C3", "Budget!B4"), e.g. the cells an
   * agent just changed: `flash(result.changed)`. Ranges on other tabs show if
   * that tab is opened while the highlight lasts. Default duration 1500 ms.
   */
  flash(ranges: string | readonly string[], opts?: { duration?: number }): void;
  /** Moves the selection (A1 on the active sheet, or "Tab!A1") and scrolls it into view. */
  select(range: string): void;
  focus(): void;
}

export interface SpreadsheetProps {
  /** A workbook created with createWorkbook(); takes precedence over initialSnapshot. */
  workbook?: Workbook;
  /** Used to create a workbook when `workbook` is not given. */
  initialSnapshot?: WorkbookSnapshot;
  /**
   * Called after every change (apply, undo, redo) with a fresh snapshot, the
   * ops applied (if any), and what caused it: `origin` is "user" for edits made
   * in the UI, or the origin passed to `apply`.
   */
  onChange?: (
    snapshot: WorkbookSnapshot,
    ops: Op[],
    info: { source: "apply" | "undo" | "redo"; origin?: string },
  ) => void;
  /**
   * What the UI's undo and redo (Ctrl/Cmd+Z, toolbar) cover: "all" steps
   * (default), or only the "user" steps made in the UI, so an agent's edits stay
   * when the person undoes their own.
   */
  undoScope?: "all" | "user";
  /**
   * Blocks editing by people (typing, paste, clear, resize, toolbar and menu
   * actions, undo/redo keys). It does not restrict the `ref` handle
   * (SpreadsheetHandle) or the workbook itself: agents and host code can still
   * apply ops, undo and redo.
   */
  readOnly?: boolean;
  /** Pixel height (number) or any CSS length. Default 480. */
  height?: number | string;
  /** Extra class on the root element. */
  class?: string;
  /** Hide parts of the chrome. */
  toolbar?: boolean;
  formulaBar?: boolean;
  tabs?: boolean;
}
