// Operations: types, shape validation, contextual checks and the executor.
// apply() validates the shape of every op first (reporting all problems), then
// executes them in order through the history primitives, so a failure part-way
// can be rolled back.

import { rewriteFormula, type StructuralEdit } from "../formula/index.ts";
import {
  type Bounds,
  colToIndex,
  formatCellAddress,
  indexToCol,
  MAX_COLS,
  MAX_ROWS,
  parseRange,
  type RangeAddr,
  toBounds,
} from "./address.ts";
import {
  addFormat,
  applyFormat,
  CELL_FORMAT_MAX,
  DECIMAL_KINDS,
  type FormatChange,
  formatBounds,
  patchOver,
  rangePatch,
  samePatch,
  shiftFormats,
  subtractFormats,
} from "./formats.ts";
import { type Tx, setProp, shiftTracked, writeCell } from "./history.ts";
import { splitTags } from "./input.ts";
import { didYouMean, unknownTabMessage } from "./suggest.ts";
import {
  type Cell,
  type CellInput,
  type CellStyle,
  createSheet,
  type Filter,
  type FilterKind,
  findSheet,
  getCell,
  isFormula,
  NUM_FMT_KINDS,
  type NumFmtKind,
  rangeStyle,
  type Scalar,
  type Sheet,
  type StoredInput,
  styleAt,
  TAG_COLORS,
  type TagColor,
  type WorkbookState,
} from "./model.ts";

// ---------------------------------------------------------------- types

export type FilterCriterion =
  | { equals: Scalar }
  | { contains: string }
  | { gt: number }
  | { lt: number }
  | { hasTag: string }
  | { in: Scalar[] };

/** A filter in op/snapshot shape: column letter plus one criterion. */
export type FilterSpec = { column: string } & FilterCriterion;

interface OpBase {
  /** Target sheet name; defaults to the active sheet. */
  tab?: string;
}

export type Op = OpBase &
  (
    | { op: "set"; range: string; values: CellInput[][] }
    | { op: "clear"; range: string }
    | {
        op: "format";
        range: string;
        bold?: boolean;
        italic?: boolean;
        strike?: boolean;
        /** "general" removes the number format. */
        numberFormat?: "general" | NumFmtKind;
        /** 0-10 decimals for number, percent and currency. */
        decimals?: number;
        /** ISO 4217 code, e.g. "EUR"; implies currency. */
        currency?: string;
      }
    | { op: "insertRows" | "deleteRows"; at: number; count?: number }
    | { op: "insertCols" | "deleteCols"; at: string; count?: number }
    | { op: "setColWidth"; col: string; width: number }
    | { op: "addTab"; name: string; index?: number }
    | { op: "renameTab"; tab: string; name: string }
    | { op: "deleteTab"; tab: string }
    | { op: "moveTab"; tab: string; index: number }
    | ({ op: "filter" } & FilterSpec)
    | { op: "clearFilter"; column?: string }
    /** `column: null` removes the sort. */
    | { op: "sort"; column: string; dir: "asc" | "desc" }
    | { op: "sort"; column: null }
    | { op: "setTagColor"; tag: string; color: TagColor }
    /** Rows/columns frozen at the top/left; 0 unfreezes, omitted keeps. */
    | { op: "freeze"; rows?: number; cols?: number }
  );

export type OpName = Op["op"];

export interface ApplyError {
  /** Index of the op in the batch; -1 when not tied to one op (malformed batch, recalculation). */
  index: number;
  op: unknown;
  code: string;
  message: string;
}

/** A contextual failure while executing an op. */
export class OpFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------- helpers

const show = (v: unknown): string => {
  const s = v === undefined ? "undefined" : JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

const tabList = (state: WorkbookState) => state.sheets.map((s) => s.name);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Problem with a cell input, or undefined when valid. Strings are never converted. */
export function cellInputProblem(v: unknown): string | undefined {
  if (v === null || typeof v === "string" || typeof v === "boolean") return;
  if (typeof v === "number") return Number.isFinite(v) ? undefined : "numbers must be finite";
  if (isObj(v) && Array.isArray(v.tags) && Object.keys(v).length === 1)
    return !v.tags.every((t) => typeof t === "string")
      ? 'tags must be strings, e.g. {"tags": ["paid"]}'
      : v.tags.some((t) => (t as string).includes(","))
        ? 'tag names cannot contain commas; give each tag separately, e.g. {"tags": ["a", "b"]}'
        : undefined;
  return 'expected text, a number, true/false, null or {"tags": [...]}';
}

/** Normalizes a valid input for storage; null means empty. */
function storedInput(v: CellInput): StoredInput | null {
  if (v === null || v === "") return null;
  if (typeof v !== "object") return v;
  // Trimmed, empty dropped, deduped case-insensitively (first spelling kept).
  const tags = splitTags(v.tags.join(","));
  return tags.length ? { tags } : null;
}

export const FILTER_KINDS: readonly FilterKind[] = [
  "equals",
  "contains",
  "gt",
  "lt",
  "hasTag",
  "in",
];

export function filterFromSpec(col: number, spec: object): Filter {
  const s = spec as Record<string, unknown>;
  const kind = FILTER_KINDS.find((k) => s[k] !== undefined)!;
  return { col, kind, value: s[kind] as Scalar | Scalar[] };
}

export function filterToSpec(f: Filter): FilterSpec {
  return { column: indexToCol(f.col), [f.kind]: f.value } as FilterSpec;
}

/** Most rows / columns a freeze op may freeze. */
export const MAX_FROZEN_ROWS = 1000;
export const MAX_FROZEN_COLS = 50;

const CURRENCY_RE = /^[A-Z]{3}$/;
const isDecimals = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10;

/** Problem with a stored number format, or undefined when valid. */
export function numFmtProblem(v: unknown): string | undefined {
  const expect = `must be like {"kind": "currency", "decimals": 2, "currency": "EUR"} with kind one of ${NUM_FMT_KINDS.join(", ")}`;
  if (!isObj(v) || !NUM_FMT_KINDS.includes(v.kind as NumFmtKind)) return expect;
  for (const k of Object.keys(v))
    if (k !== "kind" && k !== "decimals" && k !== "currency") return expect;
  if (v.decimals !== undefined && !isDecimals(v.decimals))
    return "decimals must be a whole number from 0 to 10";
  if (v.currency !== undefined && !(typeof v.currency === "string" && CURRENCY_RE.test(v.currency)))
    return 'currency must be a 3-letter ISO code like "EUR"';
}

const TAB_NAME_BAD = /[[\]:*?/\\]/;

function tabNameProblem(v: unknown): boolean {
  if (typeof v !== "string") return true;
  const t = v.trim();
  return !t || t.length > 100 || TAB_NAME_BAD.test(t) || t.startsWith("'") || t.endsWith("'");
}

// ---------------------------------------------------------------- shape validation

type Check = (v: unknown) => boolean;
/** [valid?, expectation, required] */
type FieldSpec = [Check, string, boolean?];

const str: Check = (v) => typeof v === "string" && v.trim() !== "";
const int =
  (min: number): Check =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min;
const bool: Check = (v) => typeof v === "boolean";
const num: Check = (v) => typeof v === "number" && Number.isFinite(v);
const scalar: Check = (v) => typeof v === "string" || typeof v === "boolean" || num(v);
const column: Check = (v) => typeof v === "string" && colToIndex(v.trim()) >= 0;

const RANGE: FieldSpec = [
  (v) => typeof v === "string" && parseRange(v) !== null,
  'an A1 range like "B2", "A1:C10", "A:C" or "Budget!A1:C3"',
  true,
];
const COLUMN = 'a column letter like "C"';
const COUNT: FieldSpec = [int(1), "a whole number >= 1"];
const TAB: FieldSpec = [str, "a tab name", true];
const NAME: FieldSpec = [
  (v) => !tabNameProblem(v),
  "a tab name of 1-100 characters without [ ] : * ? / \\ and not starting or ending with '",
  true,
];
const INDEX = "a 0-based tab position (0 = first)";

const FIELDS: Record<OpName, Record<string, FieldSpec>> = {
  set: { range: RANGE, values: [() => true, 'a 2D array of rows, e.g. [["Item", 12]]', true] },
  clear: { range: RANGE },
  format: {
    range: RANGE,
    bold: [bool, "true or false"],
    italic: [bool, "true or false"],
    strike: [bool, "true or false"],
    numberFormat: [
      (v) => v === "general" || NUM_FMT_KINDS.includes(v as NumFmtKind),
      `one of "general", ${NUM_FMT_KINDS.map((k) => `"${k}"`).join(", ")}`,
    ],
    decimals: [isDecimals, "a whole number from 0 to 10"],
    currency: [
      (v) => typeof v === "string" && CURRENCY_RE.test(v),
      'a 3-letter uppercase ISO 4217 code like "USD", "EUR" or "GBP"',
    ],
  },
  insertRows: { at: [int(1), "a 1-based row number", true], count: COUNT },
  deleteRows: { at: [int(1), "a 1-based row number", true], count: COUNT },
  insertCols: { at: [column, COLUMN, true], count: COUNT },
  deleteCols: { at: [column, COLUMN, true], count: COUNT },
  setColWidth: {
    col: [column, COLUMN, true],
    width: [
      (v) => num(v) && (v as number) >= 1 && (v as number) <= 5000,
      "a width in pixels (1-5000)",
      true,
    ],
  },
  addTab: { name: NAME, index: [int(0), INDEX] },
  renameTab: { tab: TAB, name: NAME },
  deleteTab: { tab: TAB },
  moveTab: { tab: TAB, index: [int(0), INDEX, true] },
  filter: {
    column: [column, COLUMN, true],
    equals: [scalar, "text, a number or true/false"],
    contains: [(v) => typeof v === "string", "text"],
    gt: [num, "a number"],
    lt: [num, "a number"],
    hasTag: [str, "a tag name"],
    in: [(v) => Array.isArray(v) && v.length > 0 && v.every(scalar), "a non-empty array of values"],
  },
  clearFilter: { column: [column, COLUMN] },
  sort: {
    column: [(v) => v === null || column(v), `${COLUMN} (or null to remove the sort)`, true],
    dir: [(v) => v === "asc" || v === "desc", '"asc" or "desc"'],
  },
  setTagColor: {
    tag: [(v) => str(v) && !(v as string).includes(","), "a tag name (no commas)", true],
    color: [
      (v) => (TAG_COLORS as readonly unknown[]).includes(v),
      `a palette key: ${TAG_COLORS.join(", ")}`,
      true,
    ],
  },
  freeze: {
    rows: [
      (v) => int(0)(v) && (v as number) <= MAX_FROZEN_ROWS,
      `a row count from 0 to ${MAX_FROZEN_ROWS} (0 unfreezes)`,
    ],
    cols: [
      (v) => int(0)(v) && (v as number) <= MAX_FROZEN_COLS,
      `a column count from 0 to ${MAX_FROZEN_COLS} (0 unfreezes)`,
    ],
  },
};

export const OP_NAMES = Object.keys(FIELDS) as OpName[];

/** Shape-validates a batch; returns every problem found (empty when valid). */
export function validateOps(ops: readonly unknown[]): ApplyError[] {
  const errors: ApplyError[] = [];
  ops.forEach((op, index) => {
    for (const [code, msg] of checkShape(op))
      errors.push({ index, op, code, message: `ops[${index}]: ${msg}` });
  });
  return errors;
}

function checkShape(op: unknown): [string, string][] {
  if (!isObj(op))
    return [
      [
        "invalid_op",
        `expected an op object like {"op": "set", "range": "A1", "values": [[1]]}, got ${show(op)}`,
      ],
    ];
  const name = op.op;
  if (typeof name !== "string" || !Object.hasOwn(FIELDS, name)) {
    const what = name === undefined ? 'missing "op"' : `unknown op ${show(name)}`;
    const hint = typeof name === "string" ? didYouMean(name, OP_NAMES) : "";
    return [["unknown_op", `${what}. Valid ops: ${OP_NAMES.join(", ")}.${hint}`]];
  }
  const fields: Record<string, FieldSpec> = { tab: [str, "a tab name"], ...FIELDS[name as OpName] };
  const names = Object.keys(fields);
  const errs: [string, string][] = [];
  for (const key of Object.keys(op)) {
    if (key !== "op" && !Object.hasOwn(fields, key))
      errs.push([
        "unknown_field",
        `${name} has no field "${key}". Fields: ${names.join(", ")}.${didYouMean(key, names)}`,
      ]);
  }
  for (const [key, [check, expect, required]] of Object.entries(fields)) {
    const v = op[key];
    if (v === undefined) {
      if (required) errs.push(["missing_field", `${name} needs "${key}": ${expect}`]);
    } else if (!check(v))
      errs.push(["invalid_field", `${name}.${key} must be ${expect}, got ${show(v)}`]);
  }
  if (errs.length) return errs;

  // Cross-field checks.
  if (typeof op.range === "string" && op.tab !== undefined) {
    const r = parseRange(op.range)!;
    if (r.sheet !== undefined && r.sheet.toLowerCase() !== (op.tab as string).trim().toLowerCase())
      errs.push([
        "invalid_field",
        `${name}: range names tab "${r.sheet}" but "tab" is "${op.tab as string}"; give one`,
      ]);
  }
  if (name === "set") {
    const msg = checkValues(op.values, op.range as string);
    if (msg) errs.push(["invalid_values", msg]);
  } else if (name === "format") {
    const fmt = op.numberFormat;
    if (FORMAT_FIELDS.every((k) => op[k] === undefined))
      errs.push([
        "missing_field",
        "format needs at least one of bold, italic, strike (true sets, false removes), numberFormat, decimals, currency",
      ]);
    else if (fmt === "general" && (op.decimals !== undefined || op.currency !== undefined))
      errs.push([
        "invalid_field",
        'format: numberFormat "general" takes no decimals or currency; give only numberFormat',
      ]);
    else if (fmt !== undefined && fmt !== "currency" && op.currency !== undefined)
      errs.push([
        "invalid_field",
        `format: currency needs numberFormat "currency" (or no numberFormat), got ${show(fmt)}`,
      ]);
    else if (
      fmt !== undefined &&
      !DECIMAL_KINDS.includes(fmt as NumFmtKind) &&
      op.decimals !== undefined
    )
      errs.push([
        "invalid_field",
        `format: decimals apply to numberFormat ${DECIMAL_KINDS.join(", ")}, not ${show(fmt)}`,
      ]);
  } else if (name === "freeze" && op.rows === undefined && op.cols === undefined) {
    errs.push(["missing_field", "freeze needs rows, cols or both (a count; 0 unfreezes)"]);
  } else if (name === "filter") {
    const given = FILTER_KINDS.filter((k) => op[k] !== undefined);
    if (given.length !== 1)
      errs.push([
        given.length ? "invalid_field" : "missing_field",
        `filter needs exactly one of ${FILTER_KINDS.join(", ")}${given.length ? `, got ${given.join(" and ")}` : ""}`,
      ]);
  } else if (name === "sort" && op.column !== null && op.dir === undefined) {
    errs.push(["missing_field", 'sort needs "dir": "asc" or "desc"']);
  }
  return errs;
}

const FORMAT_FIELDS = ["bold", "italic", "strike", "numberFormat", "decimals", "currency"] as const;

function checkValues(values: unknown, range: string): string | undefined {
  if (!Array.isArray(values) || values.length === 0 || !values.every(Array.isArray)) {
    const hint =
      Array.isArray(values) && values.length && !values.some(Array.isArray)
        ? `; wrap one row in another array: [${show(values)}]`
        : "";
    return `set.values must be a non-empty 2D array of rows, e.g. [["Item", 12], ["Rent", 1200]]; got ${show(values)}${hint}`;
  }
  const rows = values as unknown[][];
  const width = rows[0]!.length;
  if (width === 0) return "set.values rows must not be empty (use null for an empty cell)";
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.length !== width)
      return `set.values row ${i + 1} has ${row.length} values but row 1 has ${width}; every row needs the same length (use null for empty cells)`;
    for (let j = 0; j < width; j++) {
      const p = cellInputProblem(row[j]);
      if (p) return `set.values[${i}][${j}] is ${show(row[j])}: ${p}`;
    }
  }
  const r = parseRange(range)!;
  const tl = formatCellAddress(r.start);
  if (r.wholeCols || r.wholeRows)
    return `set.range "${range}" is a whole row/column range; give the top-left cell ("${tl}") to write a block`;
  const h = r.end.row - r.start.row + 1;
  const w = r.end.col - r.start.col + 1;
  if ((h > 1 || w > 1) && (h !== rows.length || w !== width))
    return `set.values is ${rows.length}x${width} (rows x columns) but range "${range}" is ${h}x${w}; make them match, or give only the top-left cell ("${tl}") to write a block of any size`;
  if (r.start.row + rows.length > MAX_ROWS || r.start.col + width > MAX_COLS)
    return `set.values starting at ${tl} runs past the last row or column (${MAX_ROWS} rows, ${MAX_COLS} columns)`;
}

// ---------------------------------------------------------------- execution

/**
 * Hard limits enforced while ops execute: a batch that would pass one fails
 * with code "limit_exceeded" before it builds the rest, and nothing changes.
 */
export interface Limits {
  /** Rows per tab (default and maximum 1,048,576). */
  maxRows?: number;
  /** Columns per tab (default and maximum 16,384). */
  maxCols?: number;
  /** Stored cells (with content or their own style) across all tabs. */
  maxCells?: number;
  /** Tabs in the workbook. */
  maxTabs?: number;
  /** Cells one batch may write (set, clear, cell formats). */
  maxTouchedCells?: number;
  /** Format ranges per tab (default 10,000). */
  maxFormatRanges?: number;
}

export const DEFAULT_MAX_FORMAT_RANGES = 10_000;

/** Limits with every field set. */
export type FullLimits = Required<Limits>;

export function fullLimits(l: Limits = {}): FullLimits {
  const n = (v: number | undefined, max: number) =>
    v === undefined ? max : Math.max(0, Math.min(Math.floor(v), max));
  return {
    maxRows: Math.max(1, n(l.maxRows, MAX_ROWS)),
    maxCols: Math.max(1, n(l.maxCols, MAX_COLS)),
    maxCells: n(l.maxCells, Infinity),
    maxTabs: Math.max(1, n(l.maxTabs, Infinity)),
    maxTouchedCells: n(l.maxTouchedCells, Infinity),
    maxFormatRanges: n(l.maxFormatRanges, DEFAULT_MAX_FORMAT_RANGES),
  };
}

export const limitFailure = (message: string) => new OpFailure("limit_exceeded", message);

export interface ExecContext {
  state: WorkbookState;
  tx: Tx;
  /** Id for a new sheet. */
  newId(): string;
  limits?: FullLimits;
}

/**
 * A deep copy of shape-valid ops (as structuredClone would make), yielding
 * every few thousand cells of `set` values.
 */
export function* cloneOpsSteps(ops: readonly Op[]): Generator<void, Op[], void> {
  const out: Op[] = [];
  let n = 0;
  for (const op of ops) {
    if (op.op !== "set") {
      out.push(structuredClone(op));
      continue;
    }
    const values: CellInput[][] = [];
    for (const row of op.values) {
      values.push(row.map((v) => (typeof v === "object" && v ? { tags: [...v.tags] } : v)));
      n += row.length;
      if (n >= STEP) {
        n = 0;
        yield;
      }
    }
    out.push({ ...op, values });
  }
  return out;
}

/** Cells visited between yields of executeSteps. */
const STEP = 2048;

/** Executes one shape-valid op. Throws OpFailure on contextual errors. */
export function executeOp(ctx: ExecContext, op: Op): void {
  for (const _ of executeSteps(ctx, op));
}

/**
 * Executes one shape-valid op, yielding every few thousand cells so an async
 * caller can pause between slices. Throws OpFailure on contextual errors.
 */
export function* executeSteps(ctx: ExecContext, op: Op): Generator<void, void, void> {
  const { state, tx } = ctx;
  const lim = ctx.limits ?? fullLimits();
  let n = 0;
  const grow = (sheet: Sheet, rows: number, cols: number) => {
    if (rows > lim.maxRows)
      throw limitFailure(`"${sheet.name}" would grow to ${rows} rows; the limit is ${lim.maxRows}`);
    if (cols > lim.maxCols)
      throw limitFailure(
        `"${sheet.name}" would grow to ${cols} columns; the limit is ${lim.maxCols}`,
      );
    if (rows > sheet.rowCount) setProp(tx, sheet, "rowCount", rows, "layout");
    if (cols > sheet.colCount) setProp(tx, sheet, "colCount", cols, "layout");
  };
  const setFormats = (sheet: Sheet, list: Sheet["formats"]) => {
    if (list.length > lim.maxFormatRanges && list.length > sheet.formats.length)
      throw limitFailure(
        `"${sheet.name}" would have ${list.length} format ranges; the limit is ${lim.maxFormatRanges}`,
      );
    setProp(tx, sheet, "formats", list, "layout");
  };
  const sheetFor = (name: string | undefined): Sheet => {
    if (name === undefined) return findSheet(state, state.activeSheetId) ?? state.sheets[0]!;
    const s = findSheet(state, name.trim());
    if (!s) throw new OpFailure("unknown_tab", unknownTabMessage(state, name));
    return s;
  };
  const target = (r?: RangeAddr) => sheetFor(r?.sheet ?? op.tab);

  switch (op.op) {
    case "set": {
      const r = parseRange(op.range)!;
      const sheet = target(r);
      const { row: r0, col: c0 } = r.start;
      grow(sheet, r0 + op.values.length, c0 + op.values[0]!.length);
      for (let i = 0; i < op.values.length; i++) {
        const rowVals = op.values[i]!;
        for (let j = 0; j < rowVals.length; j++) {
          const old = getCell(sheet, r0 + i, c0 + j);
          const input = storedInput(rowVals[j]!);
          let cell: Cell | undefined;
          if (input !== null) {
            cell = { input };
            if (old && old.input === input && old.value !== undefined) cell.value = old.value;
          } else if (old?.style) cell = { input: "" };
          if (cell && old?.style) cell.style = old.style;
          writeCell(tx, sheet, r0 + i, c0 + j, cell);
          if (++n % STEP === 0) yield;
        }
      }
      return;
    }
    case "clear": {
      const r = parseRange(op.range)!;
      const sheet = target(r);
      for (const [row, col] of cellsIn(sheet, toBounds(r, sheet.rowCount, sheet.colCount))) {
        writeCell(tx, sheet, row, col, undefined);
        if (++n % STEP === 0) yield;
      }
      // Format ranges lose the cleared block (whole rows/columns: to the last row/column).
      const fb = formatBounds(r);
      if (sheet.formats.length) {
        const list = subtractFormats(sheet.formats, fb);
        if (list.length !== sheet.formats.length || list.some((f, i) => f !== sheet.formats[i]))
          setFormats(sheet, list);
      }
      return;
    }
    case "format": {
      const r = parseRange(op.range)!;
      const sheet = target(r);
      const b = toBounds(r, sheet.rowCount, sheet.colCount);
      const change: FormatChange = op;
      grow(sheet, b.r2 + 1, b.c2 + 1);
      const area = (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1);
      if (!r.wholeCols && !r.wholeRows && area <= CELL_FORMAT_MAX) {
        // Small block: each cell's own style.
        for (let row = b.r1; row <= b.r2; row++)
          for (let col = b.c1; col <= b.c2; col++) {
            const old = getCell(sheet, row, col);
            const want = applyFormat(styleAt(sheet, row, col, old), change);
            const style = patchOver(want, rangeStyle(sheet, row, col));
            if (samePatch(style, old?.style)) continue;
            writeCell(tx, sheet, row, col, withStyle(old, style));
            if (++n % STEP === 0) yield;
          }
        return;
      }
      // Large block, whole rows or columns: one format range, plus the cells
      // inside that have their own style (they keep exact per-cell results).
      const fb = formatBounds(r);
      // An absolute format (no decimals/currency relative to the current one)
      // only needs fixing in cells with their own style; the range covers the rest.
      const relative =
        change.numberFormat === undefined &&
        (change.decimals !== undefined || change.currency !== undefined);
      const cells: { row: number; col: number; old: Cell; want: CellStyle }[] = [];
      for (const [row, col] of cellsIn(sheet, fb)) {
        const old = getCell(sheet, row, col)!;
        if (relative || old.style)
          cells.push({ row, col, old, want: applyFormat(styleAt(sheet, row, col, old), change) });
        if (++n % STEP === 0) yield;
      }
      const at = styleAt(sheet, fb.r1, fb.c1)?.numFmt;
      setFormats(sheet, addFormat(sheet.formats, { ...fb, style: rangePatch(change, at) }));
      for (const { row, col, old, want } of cells) {
        const style = patchOver(want, rangeStyle(sheet, row, col));
        if (!samePatch(style, old.style)) writeCell(tx, sheet, row, col, withStyle(old, style));
        if (++n % STEP === 0) yield;
      }
      return;
    }
    case "insertRows":
    case "deleteRows": {
      const sheet = target();
      const at = op.at - 1;
      const count = op.count ?? 1;
      if (op.op === "insertRows") {
        if (at > sheet.rowCount)
          throw new OpFailure(
            "out_of_range",
            `row ${op.at} is past the end of "${sheet.name}", which has ${sheet.rowCount} rows; insert at 1-${sheet.rowCount + 1}`,
          );
        if (sheet.rowCount + count > MAX_ROWS)
          throw new OpFailure(
            "out_of_range",
            `inserting ${count} rows would exceed ${MAX_ROWS} rows`,
          );
        if (sheet.rowCount + count > lim.maxRows)
          throw limitFailure(
            `inserting ${count} rows would give "${sheet.name}" ${sheet.rowCount + count} rows; the limit is ${lim.maxRows}`,
          );
      } else {
        if (at >= sheet.rowCount)
          throw new OpFailure(
            "out_of_range",
            `row ${op.at} does not exist; "${sheet.name}" has ${sheet.rowCount} rows (1-${sheet.rowCount})`,
          );
        if (at + count > sheet.rowCount)
          throw new OpFailure(
            "out_of_range",
            `rows ${op.at}-${op.at + count - 1} are beyond the sheet "${sheet.name}" (${sheet.rowCount} rows); delete within 1-${sheet.rowCount}`,
          );
      }
      const insert = op.op === "insertRows";
      rewriteAll(ctx, { kind: op.op, sheet: sheet.name, at, count });
      shiftTracked(tx, sheet.id, "row", at, count, insert);
      const rows = new Map<number, Map<number, Cell>>();
      for (const [k, v] of shiftKeys(sheet.rows, at, count, insert)) rows.set(k, new Map(v));
      let dropped = 0;
      if (!insert) for (let k = at; k < at + count; k++) dropped += sheet.rows.get(k)?.size ?? 0;
      countCells(tx, -dropped);
      setProp(tx, sheet, "rows", rows, "rebuild");
      if (sheet.formats.length)
        setProp(
          tx,
          sheet,
          "formats",
          shiftFormats(sheet.formats, "row", at, count, insert),
          "layout",
        );
      setProp(
        tx,
        sheet,
        "rowCount",
        Math.max(1, sheet.rowCount + (insert ? count : -count)),
        "rebuild",
      );
      if (sheet.frozenRows > sheet.rowCount)
        setProp(tx, sheet, "frozenRows", sheet.rowCount, "layout");
      return;
    }
    case "insertCols":
    case "deleteCols": {
      const sheet = target();
      const at = colToIndex(op.at.trim());
      const count = op.count ?? 1;
      const insert = op.op === "insertCols";
      if (insert) {
        if (at > sheet.colCount)
          throw new OpFailure(
            "out_of_range",
            `column ${op.at} is past the end of "${sheet.name}", which has ${sheet.colCount} columns (A-${indexToCol(sheet.colCount - 1)}); insert at A-${indexToCol(sheet.colCount)}`,
          );
        if (sheet.colCount + count > MAX_COLS)
          throw new OpFailure(
            "out_of_range",
            `inserting ${count} columns would exceed ${MAX_COLS} columns`,
          );
        if (sheet.colCount + count > lim.maxCols)
          throw limitFailure(
            `inserting ${count} columns would give "${sheet.name}" ${sheet.colCount + count} columns; the limit is ${lim.maxCols}`,
          );
      } else {
        if (at >= sheet.colCount)
          throw new OpFailure(
            "out_of_range",
            `column ${op.at} does not exist; "${sheet.name}" has columns A-${indexToCol(sheet.colCount - 1)}`,
          );
        if (at + count > sheet.colCount)
          throw new OpFailure(
            "out_of_range",
            `columns ${indexToCol(at)}-${indexToCol(at + count - 1)} are beyond the sheet "${sheet.name}" (${sheet.colCount} columns, A-${indexToCol(sheet.colCount - 1)})`,
          );
      }
      rewriteAll(ctx, { kind: op.op, sheet: sheet.name, at, count });
      shiftTracked(tx, sheet.id, "col", at, count, insert);
      const rows = new Map<number, Map<number, Cell>>();
      let kept = 0;
      let before = 0;
      for (const [r, row] of sheet.rows) {
        const shifted = new Map(shiftKeys(row, at, count, insert));
        before += row.size;
        kept += shifted.size;
        if (shifted.size) rows.set(r, shifted);
      }
      countCells(tx, kept - before);
      setProp(tx, sheet, "rows", rows, "rebuild");
      if (sheet.formats.length)
        setProp(
          tx,
          sheet,
          "formats",
          shiftFormats(sheet.formats, "col", at, count, insert),
          "layout",
        );
      setProp(
        tx,
        sheet,
        "colCount",
        Math.max(1, sheet.colCount + (insert ? count : -count)),
        "rebuild",
      );
      if (sheet.frozenCols > sheet.colCount)
        setProp(tx, sheet, "frozenCols", sheet.colCount, "layout");
      const widths = new Map(Object.entries(sheet.colWidths).map(([k, w]) => [Number(k), w]));
      setProp(
        tx,
        sheet,
        "colWidths",
        Object.fromEntries(shiftKeys(widths, at, count, insert)),
        "layout",
      );
      const move = (c: number) =>
        c < at ? c : insert ? c + count : c >= at + count ? c - count : -1;
      const filters = sheet.filters.flatMap((f) =>
        move(f.col) < 0 ? [] : [{ ...f, col: move(f.col) }],
      );
      setProp(tx, sheet, "filters", filters, "layout");
      if (sheet.sort) {
        const col = move(sheet.sort.col);
        setProp(tx, sheet, "sort", col < 0 ? undefined : { ...sheet.sort, col }, "layout");
      }
      return;
    }
    case "setColWidth": {
      const sheet = target();
      setProp(
        tx,
        sheet,
        "colWidths",
        { ...sheet.colWidths, [colToIndex(op.col.trim())]: Math.round(op.width) },
        "layout",
      );
      return;
    }
    case "addTab": {
      const name = op.name.trim();
      if (byName(state, name))
        throw new OpFailure(
          "duplicate_tab",
          `a tab named "${name}" already exists (names are case-insensitive). Tabs: ${tabList(state).join(", ")}`,
        );
      const n = state.sheets.length;
      if (n >= lim.maxTabs)
        throw limitFailure(`the workbook already has ${n} tabs; the limit is ${lim.maxTabs}`);
      const index = op.index ?? n;
      if (index > n)
        throw new OpFailure(
          "out_of_range",
          `index ${index} is out of range; use 0-${n} (0 = first)`,
        );
      const sheet = createSheet(ctx.newId(), name);
      const sheets = [...state.sheets];
      sheets.splice(index, 0, sheet);
      setProp(tx, state, "sheets", sheets, "rebuild");
      setProp(tx, state, "activeSheetId", sheet.id, "layout");
      return;
    }
    case "renameTab": {
      const sheet = sheetFor(op.tab);
      const name = op.name.trim();
      const clash = byName(state, name);
      if (clash && clash !== sheet)
        throw new OpFailure(
          "duplicate_tab",
          `a tab named "${clash.name}" already exists (names are case-insensitive). Tabs: ${tabList(state).join(", ")}`,
        );
      if (name === sheet.name) return;
      rewriteAll(ctx, { kind: "renameSheet", from: sheet.name, to: name });
      setProp(tx, sheet, "name", name, "rebuild");
      return;
    }
    case "deleteTab": {
      const sheet = sheetFor(op.tab);
      if (state.sheets.length === 1)
        throw new OpFailure(
          "last_tab",
          `cannot delete "${sheet.name}": it is the only tab. Add another tab first`,
        );
      rewriteAll(ctx, { kind: "deleteSheet", sheet: sheet.name }, sheet);
      const i = state.sheets.indexOf(sheet);
      const sheets = state.sheets.filter((s) => s !== sheet);
      setProp(tx, state, "sheets", sheets, "rebuild");
      if (state.activeSheetId === sheet.id)
        setProp(tx, state, "activeSheetId", sheets[Math.max(0, i - 1)]!.id, "layout");
      return;
    }
    case "moveTab": {
      const sheet = sheetFor(op.tab);
      const n = state.sheets.length;
      if (op.index >= n)
        throw new OpFailure(
          "out_of_range",
          `index ${op.index} is out of range; use 0-${n - 1} (0 = first)`,
        );
      const sheets = state.sheets.filter((s) => s !== sheet);
      sheets.splice(op.index, 0, sheet);
      setProp(tx, state, "sheets", sheets, "rebuild");
      return;
    }
    case "filter": {
      const sheet = target();
      const f = filterFromSpec(colToIndex(op.column.trim()), op);
      const i = sheet.filters.findIndex((x) => x.col === f.col);
      const filters = [...sheet.filters];
      if (i < 0) filters.push(f);
      else filters[i] = f;
      setProp(tx, sheet, "filters", filters, "layout");
      return;
    }
    case "clearFilter": {
      const sheet = target();
      const col = op.column === undefined ? -1 : colToIndex(op.column.trim());
      const filters = col < 0 ? [] : sheet.filters.filter((f) => f.col !== col);
      if (filters.length !== sheet.filters.length) setProp(tx, sheet, "filters", filters, "layout");
      return;
    }
    case "sort": {
      const sheet = target();
      const spec =
        op.column === null ? undefined : { col: colToIndex(op.column.trim()), dir: op.dir };
      setProp(tx, sheet, "sort", spec, "layout");
      return;
    }
    case "setTagColor": {
      const sheet = target();
      setProp(tx, sheet, "tagColors", { ...sheet.tagColors, [op.tag.trim()]: op.color }, "layout");
      return;
    }
    case "freeze": {
      const sheet = target();
      if (op.rows !== undefined && op.rows > sheet.rowCount)
        throw new OpFailure(
          "out_of_range",
          `cannot freeze ${op.rows} rows: "${sheet.name}" has ${sheet.rowCount} rows; use 0-${Math.min(sheet.rowCount, MAX_FROZEN_ROWS)}`,
        );
      if (op.cols !== undefined && op.cols > sheet.colCount)
        throw new OpFailure(
          "out_of_range",
          `cannot freeze ${op.cols} columns: "${sheet.name}" has ${sheet.colCount} columns; use 0-${Math.min(sheet.colCount, MAX_FROZEN_COLS)}`,
        );
      if (op.rows !== undefined && op.rows !== sheet.frozenRows)
        setProp(tx, sheet, "frozenRows", op.rows, "layout");
      if (op.cols !== undefined && op.cols !== sheet.frozenCols)
        setProp(tx, sheet, "frozenCols", op.cols, "layout");
      return;
    }
  }
}

const byName = (state: WorkbookState, name: string) =>
  state.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());

/** A copy of a cell with a new own style; undefined when nothing is left. */
function withStyle(old: Cell | undefined, style: Cell["style"]): Cell | undefined {
  const input = old?.input ?? "";
  if (!style && input === "") return undefined;
  const cell: Cell = { ...old, input };
  if (style) cell.style = style;
  else delete cell.style;
  return cell;
}

/** Records a change in the stored-cell count made outside writeCell (row/column deletes). */
function countCells(tx: Tx, delta: number): void {
  if (!delta) return;
  tx.cellDelta += delta;
  tx.log.push((t) => countCells(t, -delta));
}

/** Stored cells inside bounds, iterating whichever side is smaller. */
export function cellsIn(sheet: Sheet, b: Bounds): [number, number][] {
  const out: [number, number][] = [];
  const each = <V>(m: Map<number, V>, lo: number, hi: number, fn: (k: number, v: V) => void) => {
    if (hi - lo + 1 < m.size) {
      for (let k = lo; k <= hi; k++) {
        const v = m.get(k);
        if (v !== undefined) fn(k, v);
      }
    } else for (const [k, v] of m) if (k >= lo && k <= hi) fn(k, v);
  };
  each(sheet.rows, b.r1, b.r2, (r, row) => each(row, b.c1, b.c2, (c) => out.push([r, c])));
  return out;
}

/** Shifts numeric keys for an insert (count keys opened at `at`) or delete. */
function* shiftKeys<V>(
  m: Map<number, V>,
  at: number,
  count: number,
  insert: boolean,
): Generator<[number, V]> {
  for (const [k, v] of m) {
    if (k < at) yield [k, v];
    else if (insert) yield [k + count, v];
    else if (k >= at + count) yield [k - count, v];
  }
}

/** Rewrites formula text in every sheet (except `skip`) for a structural edit. */
function rewriteAll(ctx: ExecContext, edit: StructuralEdit, skip?: Sheet): void {
  for (const sheet of ctx.state.sheets) {
    if (sheet === skip) continue;
    const updates: [number, number, Cell][] = [];
    for (const [r, row] of sheet.rows)
      for (const [c, cell] of row) {
        if (!isFormula(cell.input)) continue;
        const text = rewriteFormula(cell.input as string, sheet.name, edit);
        if (text !== cell.input) updates.push([r, c, { ...cell, input: text }]);
      }
    for (const [r, c, cell] of updates) writeCell(ctx.tx, sheet, r, c, cell, false);
  }
}
