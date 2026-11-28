import { describe, expect, test } from "vite-plus/test";
import type { Op } from "./ops.ts";
import { createWorkbook, type Workbook } from "./workbook.ts";

function ok(wb: Workbook, ops: unknown) {
  const res = wb.apply(ops as Op[]);
  if (!res.ok) throw new Error(res.errors.map((e) => e.message).join("\n"));
  return res;
}

function fail(wb: Workbook, ops: unknown) {
  const before = wb.snapshot();
  const res = wb.apply(ops as Op[]);
  if (res.ok) throw new Error("expected failure");
  expect(wb.snapshot()).toEqual(before);
  return res.errors;
}

/** Applies ops, checks undo restores the snapshot and redo re-creates it. */
function roundTrip(wb: Workbook, ops: unknown) {
  const before = wb.snapshot();
  ok(wb, ops);
  const after = wb.snapshot();
  expect(after).not.toEqual(before);
  expect(wb.undo()).toBe(true);
  expect(wb.snapshot()).toEqual(before);
  expect(wb.redo()).toBe(true);
  expect(wb.snapshot()).toEqual(after);
  return after;
}

const vals = (wb: Workbook, range: string) => wb.read(range).values;

describe("set", () => {
  test("writes a block from the top-left and grows the sheet", () => {
    const wb = createWorkbook();
    roundTrip(wb, [
      {
        op: "set",
        range: "Z1000",
        values: [
          [1, 2],
          ["a", true],
        ],
      },
    ]);
    expect(wb.activeSheet.rowCount).toBe(1001);
    expect(wb.activeSheet.colCount).toBe(27);
    expect(vals(wb, "Z1000:AA1001")).toEqual([
      [1, 2],
      ["a", true],
    ]);
  });
  test("strings are never converted; tags, null and apostrophes", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "A1:D1", values: [["12", "TRUE", { tags: [" a ", "b", "a"] }, "'=x"]] },
    ]);
    expect(wb.read("A1:D1").values).toEqual([["12", "TRUE", "a, b", "=x"]]);
    expect(wb.read("A1:D1").inputs).toEqual([["12", "TRUE", { tags: ["a", "b"] }, "'=x"]]);
    ok(wb, [{ op: "set", range: "A2", values: [[{ tags: ["a", "A", " Paid ", "paid", "b"] }]] }]);
    expect(wb.read("A2").inputs).toEqual([[{ tags: ["a", "Paid", "b"] }]]);
  });
  test("tag names cannot contain commas", () => {
    const wb = createWorkbook();
    const [e] = fail(wb, [{ op: "set", range: "A1", values: [[{ tags: ["ok", "has,comma"] }]] }]);
    expect(e!.code).toBe("invalid_values");
    expect(e!.message).toContain("tag names cannot contain commas");
    expect(fail(wb, [{ op: "setTagColor", tag: "a,b", color: "red" }])[0]!.code).toBe(
      "invalid_field",
    );
    ok(wb, [{ op: "set", range: "A1", values: [[null]] }]);
    expect(wb.getCell("Sheet1", 0, 0)).toBeUndefined();
  });
  test("keeps style when the value changes or is cleared", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "A1", values: [["x"]] },
      { op: "format", range: "A1", bold: true },
      { op: "set", range: "A1", values: [["y"]] },
    ]);
    expect(wb.getCell("Sheet1", 0, 0)).toEqual({ input: "y", style: { bold: true } });
    ok(wb, [{ op: "set", range: "A1", values: [[null]] }]);
    expect(wb.getCell("Sheet1", 0, 0)).toEqual({ input: "", style: { bold: true } });
    expect(wb.read("A1").inputs).toEqual([[null]]);
  });
  test("shape errors", () => {
    const wb = createWorkbook();
    const errs = fail(wb, [
      { op: "set", range: "A1", values: [1, 2] },
      { op: "set", range: "A1", values: [[1, 2], [3]] },
      { op: "set", range: "A1:B2", values: [[1, 2]] },
      { op: "set", range: "A1", values: [[NaN]] },
      { op: "set", range: "A1", values: [[{ tag: "x" }]] },
      { op: "set", range: "A0", values: [[1]] },
      { op: "set", values: [[1]] },
      { op: "set", range: "A:A", values: [[1]] },
    ]);
    expect(errs.map((e) => e.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(errs[0]!.message).toContain("wrap one row in another array");
    expect(errs[1]!.message).toBe(
      "ops[1]: set.values row 2 has 1 values but row 1 has 2; every row needs the same length (use null for empty cells)",
    );
    expect(errs[2]!.message).toContain(
      'set.values is 1x2 (rows x columns) but range "A1:B2" is 2x2',
    );
    expect(errs[3]!.message).toContain("numbers must be finite");
    expect(errs[5]!.message).toBe(
      'ops[5]: set.range must be an A1 range like "B2", "A1:C10", "A:C" or "Budget!A1:C3", got "A0"',
    );
    expect(errs[6]!.message).toBe(
      'ops[6]: set needs "range": an A1 range like "B2", "A1:C10", "A:C" or "Budget!A1:C3"',
    );
  });
  test("multi-cell range matching values", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "B2:C2", values: [[1, 2]] }]);
    expect(vals(wb, "B2:C2")).toEqual([[1, 2]]);
  });
});

describe("clear", () => {
  test("removes values and styles; undo", () => {
    const wb = createWorkbook();
    ok(wb, [
      {
        op: "set",
        range: "A1",
        values: [
          [1, 2],
          [3, 4],
        ],
      },
      { op: "format", range: "A1:B2", bold: true },
    ]);
    roundTrip(wb, [{ op: "clear", range: "A1:A2" }]);
    expect(wb.read("A1:B2").inputs).toEqual([
      [null, 2],
      [null, 4],
    ]);
    expect(wb.getCell("Sheet1", 0, 0)).toBeUndefined();
    roundTrip(wb, [{ op: "clear", range: "A:B" }]);
    expect(wb.activeSheet.rows.size).toBe(0);
  });
  test("invalid", () => {
    const errs = fail(createWorkbook(), [{ op: "clear", range: "nope" }]);
    expect(errs[0]!.code).toBe("invalid_field");
  });
});

describe("format", () => {
  test("sets and removes flags; undo", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [["x"]] }]);
    roundTrip(wb, [{ op: "format", range: "A1:B1", bold: true, italic: true }]);
    expect(wb.read("A1:B1").styles).toEqual({
      A1: { bold: true, italic: true },
      B1: { bold: true, italic: true },
    });
    roundTrip(wb, [{ op: "format", range: "A1:B1", bold: false, italic: false }]);
    expect(wb.getCell("Sheet1", 0, 0)).toEqual({ input: "x" });
    expect(wb.getCell("Sheet1", 0, 1)).toBeUndefined();
  });
  test("invalid", () => {
    const errs = fail(createWorkbook(), [
      { op: "format", range: "A1" },
      { op: "format", range: "A1", bold: "yes" },
      { op: "format", range: "A1", bolt: true },
    ]);
    expect(errs[0]!.message).toBe(
      "ops[0]: format needs at least one of bold, italic, strike (true sets, false removes), numberFormat, decimals, currency",
    );
    expect(errs[1]!.message).toBe('ops[1]: format.bold must be true or false, got "yes"');
    expect(errs[2]!.message).toBe(
      'ops[2]: format has no field "bolt". Fields: tab, range, bold, italic, strike, numberFormat, decimals, currency. Did you mean "bold"?',
    );
  });
});

describe("rows and columns", () => {
  test("insertRows shifts cells; undo", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1], [2], [3]] }]);
    roundTrip(wb, [{ op: "insertRows", at: 2, count: 2 }]);
    expect(vals(wb, "A1:A5").flat()).toEqual([1, null, null, 2, 3]);
    expect(wb.activeSheet.rowCount).toBe(1002);
  });
  test("deleteRows shifts cells; undo", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1], [2], [3], [4]] }]);
    roundTrip(wb, [{ op: "deleteRows", at: 2, count: 2 }]);
    expect(vals(wb, "A1:A3").flat()).toEqual([1, 4, null]);
    expect(wb.activeSheet.rowCount).toBe(998);
  });
  test("row errors", () => {
    const wb = createWorkbook();
    const errs = fail(wb, [{ op: "insertRows", at: 0 }]);
    expect(errs[0]!.message).toBe("ops[0]: insertRows.at must be a 1-based row number, got 0");
    expect(fail(wb, [{ op: "deleteRows", at: 1001 }])[0]!.message).toBe(
      'ops[0]: row 1001 does not exist; "Sheet1" has 1000 rows (1-1000)',
    );
    expect(fail(wb, [{ op: "insertRows", at: 1002 }])[0]!.code).toBe("out_of_range");
  });
  test("deleteRows past the end is an error; insert may append at rowCount + 1", () => {
    const wb = createWorkbook();
    const [e] = fail(wb, [{ op: "deleteRows", at: 999, count: 5 }]);
    expect(e!.code).toBe("out_of_range");
    expect(e!.message).toBe(
      'ops[0]: rows 999-1003 are beyond the sheet "Sheet1" (1000 rows); delete within 1-1000',
    );
    ok(wb, [{ op: "deleteRows", at: 999, count: 2 }]);
    expect(wb.activeSheet.rowCount).toBe(998);
    ok(wb, [{ op: "insertRows", at: 999, count: 2 }]);
    expect(wb.activeSheet.rowCount).toBe(1000);
    expect(fail(wb, [{ op: "insertRows", at: 1002 }])[0]!.message).toContain("insert at 1-1001");
  });
  test("insertCols shifts cells, widths, filters, sort; undo", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "A1", values: [["a", "b", "c"]] },
      { op: "setColWidth", col: "B", width: 200 },
      { op: "filter", column: "C", equals: "x" },
      { op: "sort", column: "B", dir: "desc" },
    ]);
    roundTrip(wb, [{ op: "insertCols", at: "B" }]);
    expect(vals(wb, "A1:D1")).toEqual([["a", null, "b", "c"]]);
    const s = wb.activeSheet;
    expect(s.colWidths).toEqual({ 2: 200 });
    expect(s.filters).toEqual([{ col: 3, kind: "equals", value: "x" }]);
    expect(s.sort).toEqual({ col: 2, dir: "desc" });
    expect(s.colCount).toBe(27);
  });
  test("deleteCols drops the column's filter and sort; undo", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "A1", values: [["a", "b", "c"]] },
      { op: "filter", column: "B", equals: "x" },
      { op: "sort", column: "B", dir: "asc" },
      { op: "setColWidth", col: "C", width: 50 },
    ]);
    roundTrip(wb, [{ op: "deleteCols", at: "B" }]);
    expect(vals(wb, "A1:C1")).toEqual([["a", "c", null]]);
    expect(wb.activeSheet.filters).toEqual([]);
    expect(wb.activeSheet.sort).toBeUndefined();
    expect(wb.activeSheet.colWidths).toEqual({ 1: 50 });
  });
  test("column errors", () => {
    const wb = createWorkbook();
    expect(fail(wb, [{ op: "insertCols", at: 2 }])[0]!.message).toBe(
      'ops[0]: insertCols.at must be a column letter like "C", got 2',
    );
    expect(fail(wb, [{ op: "deleteCols", at: "AA" }])[0]!.message).toBe(
      'ops[0]: column AA does not exist; "Sheet1" has columns A-Z',
    );
    expect(fail(wb, [{ op: "deleteCols", at: "Y", count: 3 }])[0]!.message).toBe(
      'ops[0]: columns Y-AA are beyond the sheet "Sheet1" (26 columns, A-Z)',
    );
    ok(wb, [{ op: "insertCols", at: "AA" }]);
    expect(wb.activeSheet.colCount).toBe(27);
    expect(fail(wb, [{ op: "insertCols", at: "AC" }])[0]!.code).toBe("out_of_range");
    ok(wb, [{ op: "deleteCols", at: "Z", count: 2 }]);
    expect(wb.activeSheet.colCount).toBe(25);
  });
});

describe("setColWidth", () => {
  test("valid, undo", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "setColWidth", col: "C", width: 180.4 }]);
    expect(wb.activeSheet.colWidths).toEqual({ 2: 180 });
  });
  test("invalid", () => {
    expect(fail(createWorkbook(), [{ op: "setColWidth", col: "C", width: -1 }])[0]!.message).toBe(
      "ops[0]: setColWidth.width must be a width in pixels (1-5000), got -1",
    );
  });
});

describe("tabs", () => {
  test("addTab becomes active; sequential set; undo", () => {
    const wb = createWorkbook();
    roundTrip(wb, [
      { op: "addTab", name: "Budget" },
      { op: "set", range: "A1", values: [["x"]] },
    ]);
    expect(wb.activeSheet.name).toBe("Budget");
    expect(wb.read("Budget!A1").values).toEqual([["x"]]);
    expect(wb.read("Sheet1!A1").values).toEqual([[null]]);
    ok(wb, [{ op: "addTab", name: "First", index: 0 }]);
    expect(wb.state.sheets.map((s) => s.name)).toEqual(["First", "Sheet1", "Budget"]);
  });
  test("redo of addTab keeps the sheet id", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "addTab", name: "B" }]);
    const id = wb.getSheet("B")!.id;
    wb.undo();
    wb.redo();
    expect(wb.getSheet("B")!.id).toBe(id);
  });
  test("addTab errors", () => {
    const wb = createWorkbook();
    expect(fail(wb, [{ op: "addTab", name: "sheet1" }])[0]!.message).toBe(
      'ops[0]: a tab named "sheet1" already exists (names are case-insensitive). Tabs: Sheet1',
    );
    expect(fail(wb, [{ op: "addTab", name: "a/b" }])[0]!.code).toBe("invalid_field");
    expect(fail(wb, [{ op: "addTab", name: "X", index: 5 }])[0]!.message).toBe(
      "ops[0]: index 5 is out of range; use 0-1 (0 = first)",
    );
  });
  test("renameTab; undo", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "renameTab", tab: "Sheet1", name: "Data" }]);
    expect(wb.activeSheet.name).toBe("Data");
    ok(wb, [{ op: "renameTab", tab: "Data", name: "DATA" }]);
    expect(wb.activeSheet.name).toBe("DATA");
  });
  test("renameTab errors", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "addTab", name: "Budget" },
      { op: "addTab", name: "Q2" },
    ]);
    expect(
      fail(wb, [null, {}, { op: "renameTab", tab: "Budgte", name: "X" }])[1]!.message,
    ).toContain('ops[1]: missing "op". Valid ops: set, clear,');
    expect(
      fail(wb, [
        { op: "set", range: "A1", values: [[1]] },
        { op: "renameTab", tab: "Budgte", name: "X" },
      ])[0]!.message,
    ).toBe('ops[1]: unknown tab "Budgte". Tabs: Sheet1, Budget, Q2. Did you mean "Budget"?');
    expect(fail(wb, [{ op: "renameTab", tab: "Q2", name: "budget" }])[0]!.code).toBe(
      "duplicate_tab",
    );
    expect(fail(wb, [{ op: "renameTab", name: "x" }])[0]!.message).toBe(
      'ops[0]: renameTab needs "tab": a tab name',
    );
  });
  test("deleteTab; undo; refuses the last tab", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "addTab", name: "B" },
      { op: "set", range: "A1", values: [[1]] },
    ]);
    roundTrip(wb, [{ op: "deleteTab", tab: "B" }]);
    expect(wb.activeSheet.name).toBe("Sheet1");
    expect(wb.getSheet("B")).toBeUndefined();
    wb.undo();
    expect(wb.read("B!A1").values).toEqual([[1]]);
    expect(wb.activeSheet.name).toBe("B");
    expect(
      fail(wb, [
        { op: "deleteTab", tab: "B" },
        { op: "deleteTab", tab: "Sheet1" },
      ])[0]!.message,
    ).toBe('ops[1]: cannot delete "Sheet1": it is the only tab. Add another tab first');
  });
  test("moveTab; undo; errors", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "addTab", name: "B" },
      { op: "addTab", name: "C" },
    ]);
    roundTrip(wb, [{ op: "moveTab", tab: "C", index: 0 }]);
    expect(wb.state.sheets.map((s) => s.name)).toEqual(["C", "Sheet1", "B"]);
    expect(fail(wb, [{ op: "moveTab", tab: "C", index: 3 }])[0]!.message).toBe(
      "ops[0]: index 3 is out of range; use 0-2 (0 = first)",
    );
  });
  test("tab via range prefix, quoted names and conflicts", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "addTab", name: "My Sheet" }]);
    ok(wb, [{ op: "set", range: "'My Sheet'!B2", values: [[5]] }]);
    ok(wb, [{ op: "set", tab: "my sheet", range: "B3", values: [[6]] }]);
    expect(wb.read("B2:B3", { tab: "My Sheet" }).values).toEqual([[5], [6]]);
    expect(
      fail(wb, [{ op: "set", tab: "Sheet1", range: "'My Sheet'!B2", values: [[5]] }])[0]!.code,
    ).toBe("invalid_field");
  });
});

describe("filter, clearFilter, sort", () => {
  test("filter adds or replaces; undo", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "filter", column: "C", hasTag: "open" }]);
    roundTrip(wb, [{ op: "filter", column: "C", in: ["a", 1] }]);
    expect(wb.activeSheet.filters).toEqual([{ col: 2, kind: "in", value: ["a", 1] }]);
    roundTrip(wb, [{ op: "filter", column: "A", gt: 3 }]);
    expect(wb.activeSheet.filters).toHaveLength(2);
  });
  test("filter errors", () => {
    const errs = fail(createWorkbook(), [
      { op: "filter", column: "C" },
      { op: "filter", column: "C", equals: 1, contains: "x" },
      { op: "filter", column: "1", equals: 1 },
      { op: "filter", column: "C", gt: "5" },
    ]);
    expect(errs[0]!.message).toBe(
      "ops[0]: filter needs exactly one of equals, contains, gt, lt, hasTag, in",
    );
    expect(errs[1]!.message).toBe(
      "ops[1]: filter needs exactly one of equals, contains, gt, lt, hasTag, in, got equals and contains",
    );
    expect(errs[2]!.message).toBe(
      'ops[2]: filter.column must be a column letter like "C", got "1"',
    );
    expect(errs[3]!.message).toBe('ops[3]: filter.gt must be a number, got "5"');
  });
  test("clearFilter one or all; undo", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "filter", column: "A", equals: 1 },
      { op: "filter", column: "B", equals: 2 },
    ]);
    roundTrip(wb, [{ op: "clearFilter", column: "A" }]);
    expect(wb.activeSheet.filters.map((f) => f.col)).toEqual([1]);
    roundTrip(wb, [{ op: "clearFilter" }]);
    expect(wb.activeSheet.filters).toEqual([]);
    expect(fail(wb, [{ op: "clearFilter", column: 3 }])[0]!.code).toBe("invalid_field");
  });
  test("sort sets and removes; undo; errors", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "sort", column: "B", dir: "desc" }]);
    expect(wb.activeSheet.sort).toEqual({ col: 1, dir: "desc" });
    roundTrip(wb, [{ op: "sort", column: null }]);
    expect(wb.activeSheet.sort).toBeUndefined();
    expect(fail(wb, [{ op: "sort", column: "B", dir: "up" }])[0]!.message).toBe(
      'ops[0]: sort.dir must be "asc" or "desc", got "up"',
    );
    expect(fail(wb, [{ op: "sort", column: "B" }])[0]!.message).toBe(
      'ops[0]: sort needs "dir": "asc" or "desc"',
    );
  });
  test("visibleRows follows filters and is invalidated on change", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "A1", values: [["n"], [3], [1], [2]] },
      { op: "sort", column: "A", dir: "asc" },
    ]);
    const rows = wb.visibleRows()!;
    expect(rows.slice(0, 4)).toEqual([0, 2, 3, 1]);
    expect(wb.visibleRows()).toBe(rows);
    ok(wb, [{ op: "filter", column: "A", gt: 1 }]);
    expect(wb.visibleRows()).toEqual([0, 3, 1]);
    wb.undo();
    wb.undo();
    expect(wb.visibleRows()).toBeNull();
  });
});

describe("setTagColor", () => {
  test("valid, undo", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "setTagColor", tag: "paid", color: "green" }]);
    expect(wb.activeSheet.tagColors).toEqual({ paid: "green" });
  });
  test("invalid lists palette keys", () => {
    expect(
      fail(createWorkbook(), [{ op: "setTagColor", tag: "paid", color: "lime" }])[0]!.message,
    ).toBe(
      'ops[0]: setTagColor.color must be a palette key: gray, red, orange, yellow, green, teal, blue, purple, got "lime"',
    );
  });
});

describe("batch validation", () => {
  test("unknown op with suggestion", () => {
    const errs = fail(createWorkbook(), [{ op: "sett", range: "A1", values: [[1]] }]);
    expect(errs[0]!.message).toBe(
      'ops[0]: unknown op "sett". Valid ops: set, clear, format, insertRows, deleteRows, insertCols, deleteCols, setColWidth, addTab, renameTab, deleteTab, moveTab, filter, clearFilter, sort, setTagColor, freeze. Did you mean "set"?',
    );
    expect(errs[0]!.code).toBe("unknown_op");
  });
  test("reports every shape error, and nothing is applied", () => {
    const wb = createWorkbook();
    const errs = fail(wb, [
      { op: "set", range: "A1", values: [[1]] },
      { op: "nope" },
      { op: "clear" },
      { op: "insertRows", at: 1.5 },
    ]);
    expect(errs.map((e) => e.index)).toEqual([1, 2, 3]);
    expect(wb.canUndo()).toBe(false);
  });
  test("a contextual failure late in the batch rolls back everything", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [["keep"]] }]);
    let notified = 0;
    wb.subscribe(() => notified++);
    const version = wb.version;
    fail(wb, [
      { op: "addTab", name: "New" },
      {
        op: "set",
        range: "A1:B2",
        values: [
          [1, 2],
          [3, 4],
        ],
      },
      { op: "insertRows", at: 1 },
      { op: "renameTab", tab: "Sheet1", name: "Renamed" },
      { op: "format", tab: "Renamed", range: "A1", bold: true },
      { op: "deleteTab", tab: "Missing" },
    ]);
    expect(notified).toBe(0);
    expect(wb.version).toBe(version);
    expect(wb.state.sheets.map((s) => s.name)).toEqual(["Sheet1"]);
    expect(wb.activeSheet.name).toBe("Sheet1");
    expect(wb.read("A1").values).toEqual([["keep"]]);
    // Undo still refers to the earlier batch.
    wb.undo();
    expect(wb.read("A1").values).toEqual([[null]]);
  });
  test("non-array batch, empty batch, single op", () => {
    const wb = createWorkbook();
    expect(wb.apply([])).toEqual({ ok: true, changed: [], formulaErrors: [] });
    expect(wb.canUndo()).toBe(false);
    expect(wb.apply({ op: "set", range: "A1", values: [[1]] }).ok).toBe(true);
    const res = wb.apply("set" as never);
    expect(res.ok).toBe(false);
  });
});

describe("format: number formats", () => {
  const style = (wb: Workbook, a1: string) => wb.read(a1).styles[a1];

  test("numberFormat sets, decimals/currency adjust, general removes; undoable", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1.5, 2, 3]] }]);
    roundTrip(wb, [{ op: "format", range: "A1:B1", numberFormat: "percent", decimals: 1 }]);
    expect(style(wb, "A1")).toEqual({ numFmt: { kind: "percent", decimals: 1 } });
    roundTrip(wb, [{ op: "format", range: "A1:C1", decimals: 3 }]);
    expect(style(wb, "B1")).toEqual({ numFmt: { kind: "percent", decimals: 3 } });
    expect(style(wb, "C1")).toEqual({ numFmt: { kind: "number", decimals: 3 } });
    roundTrip(wb, [{ op: "format", range: "A1", currency: "EUR" }]);
    expect(style(wb, "A1")).toEqual({ numFmt: { kind: "currency", decimals: 3, currency: "EUR" } });
    roundTrip(wb, [{ op: "format", range: "B1", numberFormat: "date", bold: true }]);
    expect(style(wb, "B1")).toEqual({ bold: true, numFmt: { kind: "date" } });
    // decimals leave date formats alone
    expect(wb.apply([{ op: "format", range: "B1", decimals: 1 }]).ok).toBe(true);
    expect(style(wb, "B1")).toEqual({ bold: true, numFmt: { kind: "date" } });
    roundTrip(wb, [{ op: "format", range: "A1:C1", numberFormat: "general" }]);
    expect(wb.read("A1:C1").styles).toEqual({ B1: { bold: true } });
    expect(wb.getCell("Sheet1", 0, 0)).toEqual({ input: 1.5 });
  });

  test("applies to empty cells; general on them removes the style-only cell", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "format", range: "D4", numberFormat: "currency" }]);
    expect(wb.getCell("Sheet1", 3, 3)).toEqual({
      input: "",
      style: { numFmt: { kind: "currency" } },
    });
    ok(wb, [{ op: "set", range: "D4", values: [[5]] }]);
    expect(style(wb, "D4")).toEqual({ numFmt: { kind: "currency" } });
    ok(wb, [
      { op: "set", range: "E4", values: [[null]] },
      { op: "format", range: "D4", numberFormat: "general" },
    ]);
    expect(wb.getCell("Sheet1", 3, 3)).toEqual({ input: 5 });
  });

  test("read styles are copies", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "format", range: "A1", numberFormat: "number" }]);
    style(wb, "A1")!.numFmt!.decimals = 7;
    expect(style(wb, "A1")).toEqual({ numFmt: { kind: "number" } });
  });

  test("invalid fields and combinations", () => {
    const errs = fail(createWorkbook(), [
      { op: "format", range: "A1", numberFormat: "money" },
      { op: "format", range: "A1", decimals: 11 },
      { op: "format", range: "A1", currency: "eur" },
      { op: "format", range: "A1", numberFormat: "general", decimals: 2 },
      { op: "format", range: "A1", numberFormat: "percent", currency: "EUR" },
      { op: "format", range: "A1", numberFormat: "date", decimals: 2 },
    ]);
    expect(errs.map((e) => e.message)).toEqual([
      'ops[0]: format.numberFormat must be one of "general", "number", "percent", "currency", "date", "datetime", "time", got "money"',
      "ops[1]: format.decimals must be a whole number from 0 to 10, got 11",
      'ops[2]: format.currency must be a 3-letter uppercase ISO 4217 code like "USD", "EUR" or "GBP", got "eur"',
      'ops[3]: format: numberFormat "general" takes no decimals or currency; give only numberFormat',
      'ops[4]: format: currency needs numberFormat "currency" (or no numberFormat), got "percent"',
      'ops[5]: format: decimals apply to numberFormat number, percent, currency, not "date"',
    ]);
  });
});

describe("freeze", () => {
  test("sets, keeps omitted counts, unfreezes; undoable", () => {
    const wb = createWorkbook();
    roundTrip(wb, [{ op: "freeze", rows: 1, cols: 2 }]);
    expect([wb.activeSheet.frozenRows, wb.activeSheet.frozenCols]).toEqual([1, 2]);
    roundTrip(wb, [{ op: "freeze", rows: 3 }]);
    expect([wb.activeSheet.frozenRows, wb.activeSheet.frozenCols]).toEqual([3, 2]);
    roundTrip(wb, [{ op: "freeze", cols: 0 }]);
    expect(wb.snapshot().sheets[0]).toMatchObject({ frozenRows: 3 });
    expect(wb.snapshot().sheets[0]).not.toHaveProperty("frozenCols");
    // No change: no layout change either.
    expect(wb.apply([{ op: "freeze", rows: 3 }]).ok).toBe(true);
  });

  test("validation", () => {
    const wb = createWorkbook();
    const errs = fail(wb, [
      { op: "freeze" },
      { op: "freeze", rows: -1 },
      { op: "freeze", cols: 51 },
      { op: "freeze", rows: 1.5 },
    ]);
    expect(errs.map((e) => e.message)).toEqual([
      "ops[0]: freeze needs rows, cols or both (a count; 0 unfreezes)",
      "ops[1]: freeze.rows must be a row count from 0 to 1000 (0 unfreezes), got -1",
      "ops[2]: freeze.cols must be a column count from 0 to 50 (0 unfreezes), got 51",
      "ops[3]: freeze.rows must be a row count from 0 to 1000 (0 unfreezes), got 1.5",
    ]);
    expect(fail(wb, [{ op: "freeze", cols: 27 }])[0]!.message).toBe(
      'ops[0]: cannot freeze 27 columns: "Sheet1" has 26 columns; use 0-26',
    );
    ok(wb, [
      { op: "addTab", name: "T" },
      { op: "deleteRows", tab: "T", at: 3, count: 998 },
    ]);
    expect(fail(wb, [{ op: "freeze", tab: "T", rows: 3 }])[0]!.code).toBe("out_of_range");
  });

  test("insert/delete keep the counts, clamped to the sheet size", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "freeze", rows: 5, cols: 3 }]);
    ok(wb, [
      { op: "insertRows", at: 1, count: 2 },
      { op: "deleteCols", at: "A" },
    ]);
    expect([wb.activeSheet.frozenRows, wb.activeSheet.frozenCols]).toEqual([5, 3]);
    roundTrip(wb, [
      { op: "deleteRows", at: 3, count: 1000 },
      { op: "deleteCols", at: "B", count: 24 },
    ]);
    expect(wb.activeSheet.rowCount).toBe(2);
    expect(wb.activeSheet.colCount).toBe(1);
    expect([wb.activeSheet.frozenRows, wb.activeSheet.frozenCols]).toEqual([2, 1]);
  });
});
