// Public headless API: apply, snapshot, read, undo/redo, subscribe, CSV.

import { createEngine, type CellKey, type EngineOptions } from "../formula/index.ts";
import {
  formatCellAddress,
  formatQualified,
  formatRange,
  MAX_ROWS,
  parseRange,
  toBounds,
} from "./address.ts";
import { type Delimiter, parseDelimited, serializeDelimited, sheetToRows } from "./csv.ts";
import { computeVisibleRows } from "./filter.ts";
import { createFluent, type SheetRef } from "./fluent.ts";
import { History, type Inverse, revert, type Tx, createTx } from "./history.ts";
import { parseTypedInput } from "./input.ts";
import {
  type Cell,
  type CellInput,
  type CellStyle,
  copyStyle,
  type Computed,
  cellValue,
  createSheet,
  type ErrorCode,
  findSheet,
  getCell,
  isError,
  isFormula,
  type Sheet,
  type WorkbookState,
} from "./model.ts";
import { type ApplyError, executeOp, type Op, OpFailure, validateOps } from "./ops.ts";
import { unknownTabMessage } from "./suggest.ts";
import { fromSnapshot, toSnapshot, type WorkbookSnapshot } from "./snapshot.ts";

export interface FormulaError {
  /** Qualified address, e.g. "Budget!B4". */
  cell: string;
  error: ErrorCode;
  message?: string;
}

export type ApplyResult =
  | {
      ok: true;
      /** Qualified addresses of changed cells (written or recalculated), at most 1,000. */
      changed: string[];
      changedTruncated?: true;
      /** Changed formula cells whose value is an error (at most 1,000). */
      formulaErrors: FormulaError[];
    }
  | { ok: false; errors: ApplyError[] };

export interface ChangeEvent {
  changed: CellKey[];
  /** Rows, columns, tabs, filters, sort or widths changed: redraw everything. */
  structural: boolean;
  ops?: Op[];
  source: "apply" | "undo" | "redo" | "view";
  /** Who made the change: the `origin` given to apply (undo and redo keep it). The UI uses "user". */
  origin?: string;
}

export interface ApplyOptions {
  /**
   * Who is making the change, e.g. "agent" or "user" (the built-in UI uses
   * "user"). Reported on change events; `undo({ origin })` undoes only these.
   */
  origin?: string;
}

/** Limits undo/redo to the steps of one origin (`undefined` matches apply calls without one). */
export interface HistoryOptions {
  origin?: string | undefined;
}

export type Listener = (event: ChangeEvent) => void;

export interface ReadOptions {
  /** Tab when the range has no "Sheet!" prefix; defaults to the active tab. */
  tab?: string;
  /** Maximum rows returned (default 200). */
  maxRows?: number;
}

export interface ReadResult {
  tab: string;
  /** The range actually returned, e.g. "A1:C200". */
  range: string;
  /** Computed values; errors as { error, message? }. */
  values: Computed[][];
  /** Inputs as entered; null for empty cells. */
  inputs: CellInput[][];
  /** A1 address -> style, for styled cells only. */
  styles: Record<string, CellStyle>;
  /** Formula cells in the range whose value is an error. */
  errors: FormulaError[];
  truncated?: true;
  /** Rows in the requested range when truncated. */
  totalRows?: number;
  note?: string;
}

export interface CsvOptions {
  delimiter?: Delimiter;
}

export interface WorkbookOptions extends EngineOptions {
  /** Undo steps kept (default 100). */
  historyLimit?: number;
}

export interface Workbook {
  /** Validates then applies a batch atomically; one undo step. */
  apply(ops: readonly Op[] | Op, opts?: ApplyOptions): ApplyResult;
  snapshot(): WorkbookSnapshot;
  /** Reads a range ("A1:C10", "Budget!A:C"); omitted = the used range of the tab. */
  read(range?: string, opts?: ReadOptions): ReadResult;
  /**
   * Undoes the last step, or with `{ origin }` the last step of that origin even
   * when other origins changed the workbook since. Returns false when there is
   * nothing to undo, or when a later step of another origin depends on it (it
   * touched the same cells, inserted/deleted rows, columns or tabs, or both
   * changed layout such as widths, filters or frozen panes).
   */
  undo(opts?: HistoryOptions): boolean;
  /** Redoes the last undone step (of `origin`, when given) by re-applying its ops. */
  redo(opts?: HistoryOptions): boolean;
  canUndo(opts?: HistoryOptions): boolean;
  canRedo(opts?: HistoryOptions): boolean;
  subscribe(listener: Listener): () => void;
  toCSV(tab?: string, opts?: CsvOptions): string;
  /** Replaces the tab's content (creating the tab if missing) through apply. */
  fromCSV(text: string, tab?: string, opts?: { delimiter?: Delimiter | "auto" }): ApplyResult;
  /** View state: not undoable. Throws on an unknown tab. */
  setActiveTab(nameOrId: string): void;
  readonly state: Readonly<WorkbookState>;
  readonly activeSheet: Sheet;
  /** Increments on every change. */
  readonly version: number;
  getSheet(nameOrId: string): Sheet | undefined;
  /** 0-based row and col. */
  getCell(tab: string, row: number, col: number): Cell | undefined;
  /** Stored row indices in display order, or null when the tab has no filter or sort. */
  visibleRows(tab?: string): number[] | null;
  /** Fluent API for a tab (default: active tab). Throws on an unknown tab. */
  sheet(name?: string): SheetRef;
  /** Adds a tab (it becomes active) and returns it. */
  addSheet(name: string, index?: number): SheetRef;
}

interface Entry {
  ops: Op[];
  log: Inverse[];
  /** Active sheet before the batch (redo runs against it). */
  activeId: string;
  /** Sheet ids created by the batch (redo reuses them). */
  ids: string[];
  origin: string | undefined;
  /** Cells the step wrote, as "sheetId:row:col". */
  keys: Set<string>;
  /** Rows, columns or tabs changed (cell positions moved). */
  rebuild: boolean;
  /** Layout changed (widths, filters, sort, frozen panes, sheet size). */
  layout: boolean;
}

const stepInfo = (tx: Tx) => ({
  keys: new Set(tx.touched.map((k) => `${k.sheetId}:${k.row}:${k.col}`)),
  rebuild: tx.rebuild,
  layout: tx.layout,
});

/** Whether step `e` can be undone while the steps `later` stay applied. */
function independent(e: Entry, later: Entry[]): boolean {
  if (!later.length) return true;
  if (e.rebuild) return false;
  for (const l of later) {
    if (l.rebuild || (l.layout && e.layout)) return false;
    const [small, big] = l.keys.size < e.keys.size ? [l.keys, e.keys] : [e.keys, l.keys];
    for (const k of small) if (big.has(k)) return false;
  }
  return true;
}

const CHANGED_CAP = 1000;
const DEFAULT_READ_ROWS = 200;

export function createWorkbook(
  snapshot?: WorkbookSnapshot | string,
  options: WorkbookOptions = {},
): Workbook {
  const state: WorkbookState = snapshot
    ? fromSnapshot(snapshot)
    : { sheets: [createSheet("s1", "Sheet1")], activeSheetId: "s1" };
  const engine = createEngine(state, options.now ? { now: options.now } : {});
  engine.rebuild(); // never throws on formula content (bad formulas become error values)
  const history = new History<Entry>(options.historyLimit);
  const listeners = new Set<Listener>();
  const visible = new Map<string, number[] | null>();
  let version = 0;
  let idCounter = state.sheets.reduce(
    (n, s) => Math.max(n, Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0)),
    0,
  );

  const activeSheet = () => findSheet(state, state.activeSheetId) ?? state.sheets[0]!;
  const sheetOrThrow = (name?: string): Sheet => {
    if (name === undefined) return activeSheet();
    const s = findSheet(state, name);
    if (!s) throw new Error(unknownTabMessage(state, name));
    return s;
  };

  /** Executes ops against the live state; rolls back and reports on failure. */
  function run(ops: Op[], reuseIds: string[] = []): { tx: Tx; ids: string[] } | ApplyError {
    const tx = createTx();
    const ids: string[] = [];
    const pending = [...reuseIds];
    const ctx = {
      state,
      tx,
      newId: () => {
        let id = pending.shift();
        while (id === undefined || state.sheets.some((s) => s.id === id)) id = `s${++idCounter}`;
        ids.push(id);
        return id;
      },
    };
    for (let i = 0; i < ops.length; i++) {
      try {
        executeOp(ctx, ops[i]!);
      } catch (e) {
        revert(tx.log);
        return e instanceof OpFailure
          ? { index: i, op: ops[i], code: e.code, message: `ops[${i}]: ${e.message}` }
          : internal(i, ops[i], e);
      }
    }
    return { tx, ids };
  }

  /**
   * Recalculates, notifies and returns the changed keys: cells the tx wrote
   * plus formula cells whose value changed. If the engine throws, rolls the tx
   * back (no notification) and rethrows.
   */
  function commit(
    tx: Tx,
    source: ChangeEvent["source"],
    ops: Op[] | undefined,
    origin: string | undefined,
  ): CellKey[] {
    let recomputed: CellKey[];
    try {
      recomputed = tx.rebuild ? engine.rebuild() : engine.update(tx.inputs);
    } catch (e) {
      revert(tx.log);
      try {
        engine.rebuild();
      } catch {
        // Nothing more to do; the state itself is restored.
      }
      throw e;
    }
    const changed = recomputed.length ? tx.touched.concat(recomputed) : tx.touched;
    version++;
    visible.clear();
    notify({
      changed,
      structural: tx.layout,
      ...(ops && { ops }),
      source,
      ...(origin !== undefined && { origin }),
    });
    return changed;
  }

  function notify(event: ChangeEvent): void {
    for (const l of Array.from(listeners)) {
      try {
        l(event);
      } catch (e) {
        queueMicrotask(() => {
          throw e;
        });
      }
    }
  }

  function result(keys: CellKey[]): ApplyResult {
    const byId = new Map(state.sheets.map((s) => [s.id, s]));
    const seen = new Set<string>();
    const changed: string[] = [];
    const formulaErrors: FormulaError[] = [];
    let truncated = false;
    for (const k of keys) {
      const sheet = byId.get(k.sheetId);
      if (!sheet) continue;
      const cell = getCell(sheet, k.row, k.col);
      const isErr = cell !== undefined && isFormula(cell.input) && isError(cell.value);
      if (truncated && !isErr) continue;
      const addr = formatQualified(sheet.name, k);
      if (seen.has(addr)) continue;
      seen.add(addr);
      if (changed.length < CHANGED_CAP) changed.push(addr);
      else truncated = true;
      if (isErr && formulaErrors.length < CHANGED_CAP)
        formulaErrors.push(formulaError(addr, cell.value!));
    }
    return {
      ok: true,
      changed,
      ...(truncated && { changedTruncated: true as const }),
      formulaErrors,
    };
  }

  function apply(input: readonly Op[] | Op, opts: ApplyOptions = {}): ApplyResult {
    const origin = typeof opts.origin === "string" ? opts.origin : undefined;
    const raw: unknown = input;
    const ops = (Array.isArray(raw) ? raw : [raw]) as unknown[];
    const errors = validateOps(ops);
    if (errors.length) return { ok: false, errors };
    if (!ops.length) return { ok: true, changed: [], formulaErrors: [] };
    const copy = structuredClone(ops) as Op[];
    const activeId = state.activeSheetId;
    const out = run(copy);
    if (!("tx" in out)) return { ok: false, errors: [out] };
    let keys: CellKey[];
    try {
      keys = commit(out.tx, "apply", copy, origin);
    } catch (e) {
      return { ok: false, errors: [internal(-1, copy, e)] };
    }
    // A new step clears the redo steps of its own origin only.
    history.record(
      { ops: copy, log: out.tx.log, activeId, ids: out.ids, origin, ...stepInfo(out.tx) },
      (e) => e.origin !== origin,
    );
    return result(keys);
  }

  function read(range?: string, opts: ReadOptions = {}): ReadResult {
    const maxRows = opts.maxRows ?? DEFAULT_READ_ROWS;
    let sheet: Sheet;
    let b: { r1: number; c1: number; r2: number; c2: number };
    if (range === undefined) {
      sheet = sheetOrThrow(opts.tab);
      const used = usedSize(sheet);
      b = { r1: 0, c1: 0, r2: Math.max(0, used.rows - 1), c2: Math.max(0, used.cols - 1) };
    } else {
      const r = parseRange(range);
      if (!r)
        throw new Error(
          `invalid range "${range}". Use A1 notation like "B2", "A1:C10", "A:C" or "Budget!A1:C3"`,
        );
      sheet = sheetOrThrow(r.sheet ?? opts.tab);
      b = toBounds(r, sheet.rowCount, sheet.colCount);
      if (r.wholeCols || r.wholeRows) {
        // Whole rows/columns cover the used part of the sheet only.
        const used = usedSize(sheet);
        if (r.wholeCols) b.r2 = Math.max(b.r1, Math.min(b.r2, used.rows - 1));
        if (r.wholeRows) b.c2 = Math.max(b.c1, Math.min(b.c2, used.cols - 1));
      }
    }
    const total = b.r2 - b.r1 + 1;
    const r2 = total > maxRows ? b.r1 + Math.max(0, maxRows) - 1 : b.r2;
    const values: Computed[][] = [];
    const inputs: CellInput[][] = [];
    const styles: Record<string, CellStyle> = {};
    const errors: FormulaError[] = [];
    for (let row = b.r1; row <= r2; row++) {
      const vr: Computed[] = [];
      const ir: CellInput[] = [];
      const cells = sheet.rows.get(row);
      for (let col = b.c1; col <= b.c2; col++) {
        const cell = cells?.get(col);
        const v = cellValue(cell);
        vr.push(v);
        ir.push(cell && cell.input !== "" ? cell.input : null);
        if (cell?.style) styles[formatCellAddress({ row, col })] = copyStyle(cell.style);
        if (cell && isError(v) && isFormula(cell.input))
          errors.push(formulaError(formatCellAddress({ row, col }), v));
      }
      values.push(vr);
      inputs.push(ir);
    }
    const res: ReadResult = {
      tab: sheet.name,
      range: formatRange({
        start: { row: b.r1, col: b.c1 },
        end: { row: Math.max(b.r1, r2), col: b.c2 },
      }),
      values,
      inputs,
      styles,
      errors,
    };
    if (r2 < b.r2) {
      res.truncated = true;
      res.totalRows = total;
      res.note = `Showing ${values.length} of ${total} rows (${res.range}). Read a smaller range, or pass { maxRows } for more.`;
    }
    return res;
  }

  /** Index of the newest entry of `opts.origin` (any entry without opts), or -1. */
  const lastOf = (stack: Entry[], opts?: HistoryOptions): number => {
    if (!opts || !("origin" in opts)) return stack.length - 1;
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.origin === opts.origin) return i;
    return -1;
  };
  const undoIndex = (opts?: HistoryOptions): number => {
    const st = history.undoStack;
    const i = lastOf(st, opts);
    return i >= 0 && independent(st[i]!, st.slice(i + 1)) ? i : -1;
  };

  function undo(opts?: HistoryOptions): boolean {
    const i = undoIndex(opts);
    if (i < 0) return false;
    const [entry] = history.undoStack.splice(i, 1) as [Entry];
    const tx = revert(entry.log);
    try {
      commit(tx, "undo", undefined, entry.origin);
    } catch {
      history.undoStack.splice(i, 0, entry);
      return false;
    }
    history.redoStack.push(entry);
    return true;
  }

  function redo(opts?: HistoryOptions): boolean {
    const i = lastOf(history.redoStack, opts);
    if (i < 0) return false;
    const [entry] = history.redoStack.splice(i, 1) as [Entry];
    if (state.sheets.some((s) => s.id === entry.activeId)) state.activeSheetId = entry.activeId;
    const out = run(entry.ops, entry.ids);
    if (!("tx" in out)) return false;
    try {
      commit(out.tx, "redo", entry.ops, entry.origin);
    } catch {
      return false;
    }
    Object.assign(entry, { log: out.tx.log }, stepInfo(out.tx));
    history.undoStack.push(entry);
    return true;
  }

  const wb: Workbook = {
    apply,
    read,
    undo,
    redo,
    snapshot: () => toSnapshot(state),
    canUndo: (opts) => undoIndex(opts) >= 0,
    canRedo: (opts) => lastOf(history.redoStack, opts) >= 0,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    toCSV(tab, opts = {}) {
      return serializeDelimited(sheetToRows(sheetOrThrow(tab)), opts.delimiter ?? ",");
    },
    fromCSV(text, tab, opts = {}) {
      const rows = parseDelimited(text, opts.delimiter ?? "auto");
      const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
      const values = rows.map((r) =>
        Array.from({ length: width }, (_, c) => parseTypedInput(r[c] ?? "")),
      );
      const name = tab ?? activeSheet().name;
      const existing = findSheet(state, name);
      const ops: Op[] = existing
        ? [{ op: "clear", tab: existing.name, range: `1:${Math.min(existing.rowCount, MAX_ROWS)}` }]
        : [{ op: "addTab", name }];
      if (width) ops.push({ op: "set", tab: existing?.name ?? name.trim(), range: "A1", values });
      return apply(ops);
    },
    setActiveTab(nameOrId) {
      const sheet = sheetOrThrow(nameOrId);
      if (sheet.id === state.activeSheetId) return;
      state.activeSheetId = sheet.id;
      version++;
      notify({ changed: [], structural: true, source: "view" });
    },
    get state() {
      return state;
    },
    get activeSheet() {
      return activeSheet();
    },
    get version() {
      return version;
    },
    getSheet: (nameOrId) => findSheet(state, nameOrId),
    getCell: (tab, row, col) => {
      const s = findSheet(state, tab);
      return s && getCell(s, row, col);
    },
    visibleRows(tab) {
      const sheet = sheetOrThrow(tab);
      if (!visible.has(sheet.id)) visible.set(sheet.id, computeVisibleRows(sheet));
      return visible.get(sheet.id)!;
    },
    sheet: (name) => fluent.sheet(name),
    addSheet: (name, index) => fluent.addSheet(name, index),
  };
  const fluent = createFluent(wb, sheetOrThrow);
  return wb;
}

/** An unexpected exception while applying ops, reported as an error result. */
function internal(index: number, op: unknown, e: unknown): ApplyError {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    index,
    op,
    code: "internal",
    message: `${index < 0 ? "batch" : `ops[${index}]`}: internal error (${msg}); nothing was applied`,
  };
}

function formulaError(cell: string, v: Computed): FormulaError {
  const e = v as { error: ErrorCode; message?: string };
  return { cell, error: e.error, ...(e.message !== undefined && { message: e.message }) };
}

/** Rows/cols up to the last stored cell (at least 1x1). */
function usedSize(sheet: Sheet): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const [r, row] of sheet.rows) {
    if (r >= rows) rows = r + 1;
    for (const c of row.keys()) if (c >= cols) cols = c + 1;
  }
  return { rows: Math.max(1, rows), cols: Math.max(1, cols) };
}
