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
import { History, type LogEntry, revert, type Tx, createTx } from "./history.ts";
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
  shownStyle,
  styleAt,
  type WorkbookState,
} from "./model.ts";
import {
  type ApplyError,
  cloneOpsSteps,
  executeOp,
  executeSteps,
  type FullLimits,
  fullLimits,
  limitFailure,
  type Limits,
  type Op,
  OpFailure,
  validateOps,
} from "./ops.ts";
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

export interface AsyncApplyOptions extends ApplyOptions {
  /** Work per slice before yielding to the event loop, in ms (default 5). */
  sliceMs?: number;
  /**
   * Stops the batch (result code "aborted", nothing changes). Checked between
   * slices while ops execute; once recalculation starts the batch finishes.
   */
  signal?: AbortSignal;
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
  /**
   * Hard limits on what batches may build (rows, columns, cells, tabs, cells
   * per batch, format ranges). A batch that would pass one fails with code
   * "limit_exceeded" and changes nothing; a snapshot over a limit throws.
   */
  limits?: Limits;
}

export interface Workbook {
  /**
   * Validates then applies a batch atomically; one undo step. Fails with code
   * "busy" while an applyAsync batch is pending.
   */
  apply(ops: readonly Op[] | Op, opts?: ApplyOptions): ApplyResult;
  /**
   * apply() for large batches: works on a draft and yields to the event loop
   * every `sliceMs`, then commits at once, so the workbook (and its readers)
   * only ever see the state before or after the batch. Calls queue up; sync
   * apply, undo and redo fail while one is pending. Its undo step can only be
   * undone in order (not skipped by `undo({ origin })` from below).
   */
  applyAsync(ops: readonly Op[] | Op, opts?: AsyncApplyOptions): Promise<ApplyResult>;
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
  /** Stored cells (content or own style) across all tabs. */
  readonly cellCount: number;
  /** The limits in force (every field set). */
  readonly limits: Readonly<FullLimits>;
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

/** How an applyAsync step is undone: the sheet fields and tab list from before it. */
interface Restore {
  sheets: Sheet[];
  fields: Map<Sheet, Sheet>;
  /** Active tab before, when the batch changed it. */
  activeId?: string;
}

interface Entry {
  ops: Op[];
  /** Inverse log (apply), or how to restore (applyAsync). */
  log: LogEntry[];
  restore?: Restore;
  /** Active sheet before the batch (redo runs against it). */
  activeId: string;
  /** Sheet ids created by the batch (redo reuses them). */
  ids: string[];
  origin: string | undefined;
  /** Cells the step wrote, and those whose input changed. */
  touched: CellKey[];
  inputs: CellKey[];
  /** Built on demand by independent(). */
  keySet?: Set<string>;
  /** Rows, columns or tabs changed (cell positions moved). */
  rebuild: boolean;
  /** Layout changed (widths, filters, sort, frozen panes, sheet size). */
  layout: boolean;
  /** Stored cells the step added (negative: removed). */
  cellDelta: number;
}

const stepInfo = (tx: Tx) => ({
  touched: tx.touched,
  inputs: tx.inputs,
  rebuild: tx.rebuild,
  layout: tx.layout,
  cellDelta: tx.cellDelta,
});

const keysOf = (e: Entry) =>
  (e.keySet ??= new Set(e.touched.map((k) => `${k.sheetId}:${k.row}:${k.col}`)));

/** Whether step `e` can be undone while the steps `later` stay applied. */
function independent(e: Entry, later: Entry[]): boolean {
  if (!later.length) return true;
  if (e.rebuild || e.restore) return false;
  for (const l of later) {
    if (l.rebuild || l.restore || (l.layout && e.layout)) return false;
    const [a, b] = l.touched.length < e.touched.length ? [l, e] : [e, l];
    const big = keysOf(b);
    for (const k of a.touched) if (big.has(`${k.sheetId}:${k.row}:${k.col}`)) return false;
  }
  return true;
}

/** Sets an object's own fields to exactly those of `fields`. */
function setFields(obj: object, fields: object): void {
  for (const k of Object.keys(obj)) if (!Object.hasOwn(fields, k)) Reflect.deleteProperty(obj, k);
  Object.assign(obj, fields);
}

/** Runs a generator to completion and returns its result. */
function drain<T>(it: Generator<void, T, void>): T {
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Lets the event loop run (other requests, rendering, input) before continuing. */
function yieldToLoop(): Promise<void> {
  const g = globalThis as {
    scheduler?: { yield?: () => Promise<void> };
    setImmediate?: (fn: () => void) => unknown;
  };
  if (g.scheduler?.yield) return g.scheduler.yield();
  if (g.setImmediate) return new Promise((r) => void g.setImmediate!(r));
  return new Promise((r) => setTimeout(r, 0));
}

class Aborted extends Error {}

/** Problems with a loaded state against the limits (empty when it fits). */
function overLimits(state: WorkbookState, lim: FullLimits, cells: number): string[] {
  const out: string[] = [];
  if (state.sheets.length > lim.maxTabs)
    out.push(`${state.sheets.length} tabs (limit ${lim.maxTabs})`);
  if (cells > lim.maxCells) out.push(`${cells} cells (limit ${lim.maxCells})`);
  for (const s of state.sheets) {
    if (s.rowCount > lim.maxRows)
      out.push(`"${s.name}" has ${s.rowCount} rows (limit ${lim.maxRows})`);
    if (s.colCount > lim.maxCols)
      out.push(`"${s.name}" has ${s.colCount} columns (limit ${lim.maxCols})`);
    if (s.formats.length > lim.maxFormatRanges)
      out.push(`"${s.name}" has ${s.formats.length} format ranges (limit ${lim.maxFormatRanges})`);
  }
  return out;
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
  const limits = fullLimits(options.limits);
  let cellCount = 0;
  for (const s of state.sheets) for (const row of s.rows.values()) cellCount += row.size;
  const over = overLimits(state, limits, cellCount);
  if (over.length) throw new Error(`resheet: the snapshot is over the limits: ${over.join("; ")}`);
  const engine = createEngine(state, options.now ? { now: options.now } : {});
  engine.rebuild(); // never throws on formula content (bad formulas become error values)
  /** applyAsync calls pending or running; sync changes fail while > 0. */
  let pending = 0;
  let queue: Promise<unknown> = Promise.resolve();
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

  /** Stops a batch that would pass maxTouchedCells or maxCells (checked on every cell write). */
  const guard = (tx: Tx) => {
    if (tx.touched.length > limits.maxTouchedCells)
      throw limitFailure(
        `the batch writes more than ${limits.maxTouchedCells} cells (maxTouchedCells); split it`,
      );
    if (cellCount + tx.cellDelta > limits.maxCells)
      throw limitFailure(
        `the workbook would hold more than ${limits.maxCells} cells (maxCells); it has ${cellCount}`,
      );
  };

  /** Execution context against `target` (the live state or a draft). */
  function context(target: WorkbookState, tx: Tx, reuseIds: string[], ids: string[]) {
    const queued = [...reuseIds];
    return {
      state: target,
      tx,
      limits,
      newId: () => {
        let id = queued.shift();
        const taken = (x: string) =>
          target.sheets.some((s) => s.id === x) || state.sheets.some((s) => s.id === x);
        while (id === undefined || taken(id)) id = `s${++idCounter}`;
        ids.push(id);
        return id;
      },
    };
  }

  const busy = (): ApplyResult => ({
    ok: false,
    errors: [
      {
        index: -1,
        op: null,
        code: "busy",
        message: "an applyAsync batch is in progress; await it, or use applyAsync to queue",
      },
    ],
  });

  /** Executes ops against the live state; rolls back and reports on failure. */
  function run(ops: Op[], reuseIds: string[] = []): { tx: Tx; ids: string[] } | ApplyError {
    const tx = createTx();
    tx.guard = guard;
    const ids: string[] = [];
    const ctx = context(state, tx, reuseIds, ids);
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
    return publish(tx, recomputed, source, ops, origin);
  }

  /** Bookkeeping and listeners after a change is in the live state. */
  function publish(
    tx: Tx,
    recomputed: CellKey[],
    source: ChangeEvent["source"],
    ops: Op[] | undefined,
    origin: string | undefined,
  ): CellKey[] {
    const changed = recomputed.length ? tx.touched.concat(recomputed) : tx.touched;
    version++;
    cellCount += tx.cellDelta;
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

  const result = (keys: CellKey[]) => drain(resultSteps(keys));

  function* resultSteps(keys: CellKey[]): Generator<void, ApplyResult, void> {
    const byId = new Map(state.sheets.map((s) => [s.id, s]));
    const seen = new Set<string>();
    const changed: string[] = [];
    const formulaErrors: FormulaError[] = [];
    let truncated = false;
    let n = 0;
    for (const k of keys) {
      if (++n % 4096 === 0) yield;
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
    if (pending) return busy();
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

  function applyAsync(
    input: readonly Op[] | Op,
    opts: AsyncApplyOptions = {},
  ): Promise<ApplyResult> {
    pending++;
    const run = queue.then(() => applyDraft(input, opts));
    queue = run.catch(() => {});
    return run.finally(() => void pending--);
  }

  /** applyAsync's batch: executes on a draft in slices, then swaps it in. */
  async function applyDraft(
    input: readonly Op[] | Op,
    opts: AsyncApplyOptions,
  ): Promise<ApplyResult> {
    const origin = typeof opts.origin === "string" ? opts.origin : undefined;
    const raw: unknown = input;
    const ops = (Array.isArray(raw) ? raw : [raw]) as unknown[];
    const errors = validateOps(ops);
    if (errors.length) return { ok: false, errors };
    if (!ops.length) return { ok: true, changed: [], formulaErrors: [] };
    const sliceMs = Math.max(1, opts.sliceMs ?? 5);
    const signal = opts.signal;
    const aborted = (): ApplyResult => ({
      ok: false,
      errors: [
        {
          index: -1,
          op: null,
          code: "aborted",
          message: "the batch was aborted; nothing was applied",
        },
      ],
    });
    let end = performance.now() + sliceMs;
    /** Pauses when the slice is used up; throws Aborted when `check` and the signal fired. */
    const tick = (check: boolean): Promise<void> | undefined => {
      if (performance.now() < end) return undefined;
      return yieldToLoop().then(() => {
        if (check && signal?.aborted) throw new Aborted();
        end = performance.now() + sliceMs;
      });
    };
    const drive = async <T>(it: Generator<void, T, void>, check: boolean): Promise<T> => {
      for (;;) {
        const r = it.next();
        if (r.done) return r.value;
        const p = tick(check);
        if (p) await p;
      }
    };
    if (signal?.aborted) return aborted();
    let copy: Op[];
    try {
      copy = await drive(cloneOpsSteps(ops as Op[]), true);
    } catch (e) {
      if (e instanceof Aborted) return aborted();
      throw e;
    }
    const activeId = state.activeSheetId;
    // The draft: shallow copies of the sheets whose maps are copied on first write.
    const cow = { owned: new WeakSet<object>() };
    const draft: WorkbookState = {
      sheets: state.sheets.map((s) => ({ ...s })),
      activeSheetId: state.activeSheetId,
    };
    const tx = createTx();
    tx.cow = cow;
    tx.guard = guard;
    const ids: string[] = [];
    const ctx = context(draft, tx, [], ids);
    for (let i = 0; i < copy.length; i++) {
      try {
        await drive(executeSteps(ctx, copy[i]!), true);
      } catch (e) {
        if (e instanceof Aborted) return aborted();
        const op = copy[i];
        return {
          ok: false,
          errors: [
            e instanceof OpFailure
              ? { index: i, op, code: e.code, message: `ops[${i}]: ${e.message}` }
              : internal(i, op, e),
          ],
        };
      }
    }
    let recomputed: CellKey[];
    try {
      const d = { state: draft, cow };
      recomputed = await drive(
        tx.rebuild ? engine.rebuildSteps(d) : engine.updateSteps(tx.inputs, d),
        false,
      );
    } catch (e) {
      engine.rebuild(); // the engine's index described the dropped draft
      return { ok: false, errors: [internal(-1, copy, e)] };
    }
    // Swap the draft in: live sheet objects take the draft's fields (references stay valid).
    const restore: Restore = {
      sheets: state.sheets,
      fields: new Map(state.sheets.map((s) => [s, { ...s }])),
    };
    const live = new Map(state.sheets.map((s) => [s.id, s]));
    state.sheets = draft.sheets.map((d) => {
      const l = live.get(d.id);
      if (!l) return d;
      setFields(l, d);
      return l;
    });
    if (draft.activeSheetId !== activeId) {
      restore.activeId = state.activeSheetId;
      state.activeSheetId = draft.activeSheetId;
    } else if (!state.sheets.some((s) => s.id === state.activeSheetId))
      state.activeSheetId = state.sheets[0]!.id;
    const keys = publish(tx, recomputed, "apply", copy, origin);
    history.record(
      { ops: copy, log: [], restore, activeId, ids, origin, ...stepInfo(tx) },
      (e) => e.origin !== origin,
    );
    return drive(resultSteps(keys), false);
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
        const st = sheet.formats.length ? styleAt(sheet, row, col, cell) : shownStyle(cell?.style);
        if (st) styles[formatCellAddress({ row, col })] = copyStyle(st);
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

  /** Puts back the sheets as they were before an applyAsync step; returns what changed. */
  function unswap(entry: Entry, r: Restore): Tx {
    state.sheets = r.sheets;
    for (const [s, f] of r.fields) setFields(s, f);
    if (r.activeId !== undefined && state.sheets.some((s) => s.id === r.activeId))
      state.activeSheetId = r.activeId;
    else if (!state.sheets.some((s) => s.id === state.activeSheetId))
      state.activeSheetId = state.sheets[0]!.id;
    // Recalculate what the step changed (a full rebuild after structural changes).
    return {
      ...createTx(),
      touched: entry.touched,
      inputs: entry.inputs,
      rebuild: entry.rebuild,
      layout: entry.layout,
      cellDelta: -entry.cellDelta,
    };
  }

  function undo(opts?: HistoryOptions): boolean {
    if (pending) return false;
    const i = undoIndex(opts);
    if (i < 0) return false;
    const [entry] = history.undoStack.splice(i, 1) as [Entry];
    const tx = entry.restore ? unswap(entry, entry.restore) : revert(entry.log);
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
    if (pending) return false;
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
    delete entry.restore;
    delete entry.keySet;
    Object.assign(entry, { log: out.tx.log }, stepInfo(out.tx));
    history.undoStack.push(entry);
    return true;
  }

  const wb: Workbook = {
    apply,
    applyAsync,
    read,
    undo,
    redo,
    snapshot: () => toSnapshot(state),
    canUndo: (opts) => !pending && undoIndex(opts) >= 0,
    canRedo: (opts) => !pending && lastOf(history.redoStack, opts) >= 0,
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
    get cellCount() {
      return cellCount;
    },
    limits,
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
