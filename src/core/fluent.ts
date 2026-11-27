// Fluent JS API (names after Google Apps Script / ExcelJS). A thin wrapper:
// every mutating call applies one op and throws with the apply error message.

import { shiftFormula } from "../formula/index.ts";
import { formatRange, parseRange } from "./address.ts";
import type { CellInput, Computed, NumFmtKind, Sheet } from "./model.ts";
import type { FilterCriterion, Op } from "./ops.ts";
import type { Workbook } from "./workbook.ts";

export interface RangeRef {
  /** A1 range without the tab, e.g. "A1:C1". */
  readonly a1: string;
  setValues(values: CellInput[][]): RangeRef;
  /** Writes one value to every cell of the range. */
  setValue(value: CellInput): RangeRef;
  /** Writes a formula; relative references shift per cell, like a fill. */
  setFormula(formula: string): RangeRef;
  setBold(on?: boolean): RangeRef;
  setItalic(on?: boolean): RangeRef;
  setStrikethrough(on?: boolean): RangeRef;
  /** Number format; "general" removes it. */
  setNumberFormat(
    format: "general" | NumFmtKind,
    opts?: { decimals?: number; currency?: string },
  ): RangeRef;
  clear(): RangeRef;
  /** Computed values (all rows, no truncation). */
  getValues(): Computed[][];
  /** Inputs as entered (formulas as text). */
  getFormulas(): CellInput[][];
  getInputs(): CellInput[][];
}

export interface SheetRef {
  readonly name: string;
  range(a1: string): RangeRef;
  insertRows(at: number, count?: number): SheetRef;
  deleteRows(at: number, count?: number): SheetRef;
  insertColumns(at: string, count?: number): SheetRef;
  deleteColumns(at: string, count?: number): SheetRef;
  setColumnWidth(col: string, width: number): SheetRef;
  rename(name: string): SheetRef;
  delete(): void;
  move(index: number): SheetRef;
  filter(column: string, criterion: FilterCriterion): SheetRef;
  clearFilter(column?: string): SheetRef;
  /** `dir: null` removes the sort. */
  sort(column: string, dir?: "asc" | "desc" | null): SheetRef;
  setTagColor(tag: string, color: Extract<Op, { op: "setTagColor" }>["color"]): SheetRef;
  /** Freezes rows at the top and columns at the left; 0 unfreezes, undefined keeps. */
  freeze(rows?: number, cols?: number): SheetRef;
  /** Makes this the active tab (view state). */
  activate(): SheetRef;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export function createFluent(wb: Workbook, resolve: (name?: string) => Sheet) {
  const run = (op: Op) => {
    const res = wb.apply([op]);
    if (!res.ok) throw new Error(res.errors.map((e) => e.message).join("\n"));
  };

  function sheetRef(id: string): SheetRef {
    const name = () => {
      const s = wb.getSheet(id);
      if (!s) throw new Error(`tab ${id} no longer exists`);
      return s.name;
    };
    const exec = (op: DistributiveOmit<Op, "tab">): SheetRef => {
      run({ ...op, tab: name() } as Op);
      return ref;
    };
    const ref: SheetRef = {
      get name() {
        return name();
      },
      range: (a1) => rangeRef(ref, a1),
      insertRows: (at, count = 1) => exec({ op: "insertRows", at, count }),
      deleteRows: (at, count = 1) => exec({ op: "deleteRows", at, count }),
      insertColumns: (at, count = 1) => exec({ op: "insertCols", at, count }),
      deleteColumns: (at, count = 1) => exec({ op: "deleteCols", at, count }),
      setColumnWidth: (col, width) => exec({ op: "setColWidth", col, width }),
      rename: (n) => {
        run({ op: "renameTab", tab: name(), name: n });
        return ref;
      },
      delete: () => run({ op: "deleteTab", tab: name() }),
      move: (index) => {
        run({ op: "moveTab", tab: name(), index });
        return ref;
      },
      filter: (column, criterion) => exec({ op: "filter", column, ...criterion }),
      clearFilter: (column) =>
        exec(column === undefined ? { op: "clearFilter" } : { op: "clearFilter", column }),
      sort: (column, dir = "asc") =>
        exec(dir === null ? { op: "sort", column: null } : { op: "sort", column, dir }),
      setTagColor: (tag, color) => exec({ op: "setTagColor", tag, color }),
      freeze: (rows, cols) =>
        exec({
          op: "freeze",
          ...(rows !== undefined && { rows }),
          ...(cols !== undefined && { cols }),
        }),
      activate: () => {
        wb.setActiveTab(id);
        return ref;
      },
    };
    return ref;
  }

  function rangeRef(sheet: SheetRef, a1: string): RangeRef {
    const parsed = parseRange(a1);
    if (!parsed || parsed.sheet !== undefined)
      throw new Error(
        `invalid range "${a1}". Use A1 notation without a tab, like "B2" or "A1:C10"`,
      );
    const body = formatRange(parsed, undefined);
    const rows = parsed.end.row - parsed.start.row + 1;
    const cols = parsed.end.col - parsed.start.col + 1;
    const fill = (f: (r: number, c: number) => CellInput) => {
      if (parsed.wholeCols || parsed.wholeRows)
        throw new Error(`"${a1}" is a whole row/column range; give explicit corners like "A1:A10"`);
      return Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => f(r, c)),
      );
    };
    const write = (op: DistributiveOmit<Op, "tab" | "range">): RangeRef => {
      run({ ...op, range: body, tab: sheet.name } as Op);
      return ref;
    };
    const read = () => wb.read(body, { tab: sheet.name, maxRows: Infinity });
    const ref: RangeRef = {
      a1: body,
      setValues: (values) => write({ op: "set", values }),
      setValue: (value) => write({ op: "set", values: fill(() => value) }),
      setFormula: (formula) =>
        write({
          op: "set",
          values: fill((r, c) => (r || c ? shiftFormula(formula, r, c) : formula)),
        }),
      setBold: (on = true) => write({ op: "format", bold: on }),
      setItalic: (on = true) => write({ op: "format", italic: on }),
      setStrikethrough: (on = true) => write({ op: "format", strike: on }),
      setNumberFormat: (numberFormat, opts) => write({ op: "format", numberFormat, ...opts }),
      clear: () => write({ op: "clear" }),
      getValues: () => read().values,
      getFormulas: () => read().inputs,
      getInputs: () => read().inputs,
    };
    return ref;
  }

  return {
    sheet: (name?: string) => sheetRef(resolve(name).id),
    addSheet(name: string, index?: number): SheetRef {
      run(index === undefined ? { op: "addTab", name } : { op: "addTab", name, index });
      return sheetRef(resolve(name.trim()).id);
    },
  };
}
