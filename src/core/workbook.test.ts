import { describe, expect, test } from "vite-plus/test";
import type { Op } from "./ops.ts";
import { fromSnapshot, toSnapshot, type WorkbookSnapshot } from "./snapshot.ts";
import { type ChangeEvent, createWorkbook, type Workbook } from "./workbook.ts";

function ok(wb: Workbook, ops: unknown) {
  const res = wb.apply(ops as Op[]);
  if (!res.ok) throw new Error(res.errors.map((e) => e.message).join("\n"));
  return res;
}

const EXAMPLE = [
  { op: "addTab", name: "Budget" },
  {
    op: "set",
    range: "A1",
    values: [
      ["Item", "Cost", "Status"],
      ["Rent", 1200, { tags: ["paid"] }],
      ["Food", 450, { tags: ["open", "urgent"] }],
    ],
  },
  { op: "set", range: "B4", values: [["=SUM(B2:B3)"]] },
  { op: "format", range: "A1:C1", bold: true },
  { op: "filter", column: "C", hasTag: "open" },
];

describe("workbook", () => {
  test("new workbook has Sheet1", () => {
    const wb = createWorkbook();
    expect(wb.state.sheets.map((s) => s.name)).toEqual(["Sheet1"]);
    expect(wb.activeSheet.name).toBe("Sheet1");
    expect(wb.canUndo()).toBe(false);
    expect(wb.canRedo()).toBe(false);
  });

  test("the plan's example batch applies and reads back", () => {
    const wb = createWorkbook();
    const res = ok(wb, EXAMPLE);
    expect(res.changed).toContain("Budget!A1");
    expect(res.changed).toContain("Budget!B4");
    const r = wb.read("Budget!A1:C4");
    expect(r.inputs).toEqual([
      ["Item", "Cost", "Status"],
      ["Rent", 1200, { tags: ["paid"] }],
      ["Food", 450, { tags: ["open", "urgent"] }],
      [null, "=SUM(B2:B3)", null],
    ]);
    expect(r.values.slice(0, 3)).toEqual([
      ["Item", "Cost", "Status"],
      ["Rent", 1200, "paid"],
      ["Food", 450, "open, urgent"],
    ]);
    expect(r.styles).toEqual({ A1: { bold: true }, B1: { bold: true }, C1: { bold: true } });
    expect(wb.activeSheet.filters).toEqual([{ col: 2, kind: "hasTag", value: "open" }]);
    expect(wb.visibleRows("Budget")).toEqual([0, 2]);
    // One undo step for the whole batch.
    wb.undo();
    expect(wb.state.sheets.map((s) => s.name)).toEqual(["Sheet1"]);
    expect(wb.canUndo()).toBe(false);
  });

  test("undo/redo stacks: new apply clears redo", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1]] }]);
    ok(wb, [{ op: "set", range: "A1", values: [[2]] }]);
    expect(wb.undo()).toBe(true);
    expect(wb.read("A1").values).toEqual([[1]]);
    expect(wb.canRedo()).toBe(true);
    ok(wb, [{ op: "set", range: "A2", values: [[3]] }]);
    expect(wb.canRedo()).toBe(false);
    expect(wb.redo()).toBe(false);
    wb.undo();
    wb.undo();
    expect(wb.undo()).toBe(false);
    expect(wb.read("A1:A2").values).toEqual([[null], [null]]);
  });

  test("redo targets the tab that was active at apply time", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "addTab", name: "Two" }]);
    wb.setActiveTab("Sheet1");
    ok(wb, [{ op: "set", range: "A1", values: [["x"]] }]);
    wb.undo();
    wb.setActiveTab("Two");
    wb.redo();
    expect(wb.read("Sheet1!A1").values).toEqual([["x"]]);
    expect(wb.read("Two!A1").values).toEqual([[null]]);
  });

  test("subscribe: one notification per batch, undo, redo, view; unsubscribe", () => {
    const wb = createWorkbook();
    const events: ChangeEvent[] = [];
    const off = wb.subscribe((e) => events.push(e));
    const v0 = wb.version;
    ok(wb, [
      { op: "set", range: "A1", values: [[1, 2]] },
      { op: "format", range: "C1", bold: true },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]!.source).toBe("apply");
    expect(events[0]!.structural).toBe(false);
    expect(events[0]!.changed).toEqual(
      expect.arrayContaining([
        { sheetId: "s1", row: 0, col: 0 },
        { sheetId: "s1", row: 0, col: 1 },
        { sheetId: "s1", row: 0, col: 2 },
      ]),
    );
    expect(events[0]!.ops).toHaveLength(2);
    ok(wb, [{ op: "set", range: "B5", values: [[1]] }]);
    expect(events[1]!.structural).toBe(false);
    wb.undo();
    expect(events[2]).toMatchObject({
      source: "undo",
      changed: [{ sheetId: "s1", row: 4, col: 1 }],
    });
    wb.redo();
    expect(events[3]!.source).toBe("redo");
    ok(wb, [{ op: "addTab", name: "T" }]);
    wb.setActiveTab("Sheet1");
    expect(events[5]).toEqual({ changed: [], structural: true, source: "view" });
    expect(wb.version).toBe(v0 + 6);
    expect(() => wb.setActiveTab("Nope")).toThrow('unknown tab "Nope". Tabs: Sheet1, T');
    off();
    ok(wb, [{ op: "set", range: "A1", values: [[9]] }]);
    expect(events).toHaveLength(6);
  });

  test("a throwing listener does not break apply", async () => {
    const wb = createWorkbook();
    let errors = 0;
    const onError = () => errors++;
    process.on("uncaughtException", onError);
    wb.subscribe(() => {
      throw new Error("boom");
    });
    expect(wb.apply([{ op: "set", range: "A1", values: [[1]] }]).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    process.off("uncaughtException", onError);
    expect(wb.read("A1").values).toEqual([[1]]);
  });
});

describe("read", () => {
  test("truncates to 200 rows by default and says so", () => {
    const wb = createWorkbook();
    const r = wb.read("A1:B1000");
    expect(r.values).toHaveLength(200);
    expect(r.truncated).toBe(true);
    expect(r.totalRows).toBe(1000);
    expect(r.range).toBe("A1:B200");
    expect(r.note).toBe(
      "Showing 200 of 1000 rows (A1:B200). Read a smaller range, or pass { maxRows } for more.",
    );
    expect(wb.read("A1:B1000", { maxRows: 1000 }).truncated).toBeUndefined();
    expect(wb.read("A1:A10").truncated).toBeUndefined();
  });
  test("whole columns and no range cover the used part", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "B3", values: [[1, 2]] }]);
    expect(wb.read("A:B").range).toBe("A1:B3");
    expect(wb.read().range).toBe("A1:C3");
    expect(wb.read("2:3").values).toEqual([
      [null, null, null],
      [null, 1, 2],
    ]);
  });
  test("errors on bad range or tab", () => {
    const wb = createWorkbook();
    expect(() => wb.read("A0")).toThrow('invalid range "A0"');
    expect(() => wb.read("Nope!A1")).toThrow('unknown tab "Nope". Tabs: Sheet1');
  });
});

describe("snapshot", () => {
  test("round trip with tags, styles, formulas, widths, filters, sort, tag colors, quoted names", () => {
    const wb = createWorkbook();
    ok(wb, [
      ...EXAMPLE,
      { op: "addTab", name: "My 'Q2' Sheet" },
      { op: "set", range: "A1", values: [["=Budget!B4*2", "'007"]] },
      { op: "format", range: "C3", italic: true, strike: true },
      { op: "setColWidth", col: "B", width: 160 },
      { op: "sort", column: "B", dir: "asc" },
      { op: "setTagColor", tag: "paid", color: "green" },
      { op: "filter", column: "A", in: ["x", 2, true] },
    ]);
    const snap = wb.snapshot();
    const json = JSON.parse(JSON.stringify(snap)) as WorkbookSnapshot;
    expect(json).toEqual(snap);
    const wb2 = createWorkbook(json);
    expect(wb2.snapshot()).toEqual(snap);
    expect(createWorkbook(JSON.stringify(snap)).snapshot()).toEqual(snap);
    expect(snap.activeTab).toBe("My 'Q2' Sheet");
    const q2 = snap.sheets[2]!;
    const { value: _, ...a1 } = q2.cells!.A1 as { value?: unknown };
    expect(a1).toEqual({ input: "=Budget!B4*2" });
    expect(q2.cells).toMatchObject({
      B1: "'007",
      C3: { input: "", style: { italic: true, strike: true } },
    });
    expect(q2.colWidths).toEqual({ B: 160 });
    expect(q2.sort).toEqual({ column: "B", dir: "asc" });
    expect(q2.tagColors).toEqual({ paid: "green" });
    expect(q2.filters).toEqual([{ column: "A", in: ["x", 2, true] }]);
    const budget = snap.sheets[1]!;
    expect(budget.cells!.C2).toEqual({ tags: ["paid"] });
    expect(budget.cells!.A1).toEqual({ input: "Item", style: { bold: true } });
    expect(budget.filters).toEqual([{ column: "C", hasTag: "open" }]);
  });
  test("number formats and frozen panes round-trip", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "A1", values: [[0.25, 46376]] },
      { op: "format", range: "A1", numberFormat: "percent", decimals: 1, bold: true },
      { op: "format", range: "B1:C1", numberFormat: "currency", currency: "EUR" },
      { op: "freeze", rows: 2, cols: 1 },
    ]);
    const snap = wb.snapshot();
    const sheet = snap.sheets[0]!;
    expect(sheet.cells).toEqual({
      A1: { input: 0.25, style: { bold: true, numFmt: { kind: "percent", decimals: 1 } } },
      B1: { input: 46376, style: { numFmt: { kind: "currency", currency: "EUR" } } },
      C1: { input: "", style: { numFmt: { kind: "currency", currency: "EUR" } } },
    });
    expect(sheet).toMatchObject({ frozenRows: 2, frozenCols: 1 });
    const wb2 = createWorkbook(JSON.parse(JSON.stringify(snap)) as WorkbookSnapshot);
    expect(wb2.snapshot()).toEqual(snap);
    expect([wb2.activeSheet.frozenRows, wb2.activeSheet.frozenCols]).toEqual([2, 1]);
    // Snapshots do not share objects with the state.
    (sheet.cells!.A1 as { style: { numFmt: { decimals: number } } }).style.numFmt.decimals = 9;
    expect(wb.read("A1").styles.A1!.numFmt).toEqual({ kind: "percent", decimals: 1 });
    // Unfrozen sheets write no freeze fields.
    expect(createWorkbook().snapshot().sheets[0]).not.toHaveProperty("frozenRows");
  });
  test("invalid number formats and freeze counts in snapshots", () => {
    const load = (sheet: object) => () =>
      fromSnapshot({ version: 1, sheets: [{ name: "A", ...sheet }] });
    expect(load({ cells: { A1: { input: 1, style: { numFmt: { kind: "money" } } } } })).toThrow(
      /sheets\[0\]\.cells\["A1"\]\.style\.numFmt must be like/,
    );
    expect(
      load({ cells: { A1: { input: 1, style: { numFmt: { kind: "number", decimals: 12 } } } } }),
    ).toThrow("decimals must be a whole number from 0 to 10");
    expect(load({ frozenRows: -1 })).toThrow(
      "sheets[0].frozenRows must be a whole number from 0 to 1000",
    );
    expect(load({ frozenCols: 51 })).toThrow(
      "sheets[0].frozenCols must be a whole number from 0 to 50",
    );
    const state = fromSnapshot({
      version: 1,
      sheets: [{ name: "A", rowCount: 3, frozenRows: 10 }],
    });
    expect(state.sheets[0]!.frozenRows).toBe(3);
  });
  test("minimal snapshot loads with defaults", () => {
    const state = fromSnapshot({
      version: 1,
      sheets: [{ name: "A", cells: { B2: 5, Z2000: "x" } }],
    });
    expect(state.sheets[0]!.id).toBe("s1");
    expect(state.sheets[0]!.rowCount).toBe(2000);
    expect(state.activeSheetId).toBe("s1");
    expect(toSnapshot(state).sheets[0]!.cells).toEqual({ B2: 5, Z2000: "x" });
  });
  test("tags on load: names with commas are split, case-insensitive duplicates dropped", () => {
    const state = fromSnapshot({
      version: 1,
      sheets: [
        {
          name: "A",
          cells: {
            A1: { tags: ["has,comma", "Has", " x ", "X", ""] },
            A2: { input: { tags: ["a", "A"] }, style: { bold: true } },
          },
        },
      ],
    });
    expect(toSnapshot(state).sheets[0]!.cells).toEqual({
      A1: { tags: ["has", "comma", "x"] },
      A2: { input: { tags: ["a"] }, style: { bold: true } },
    });
  });
  test("new tabs get unused ids", () => {
    const wb = createWorkbook({ version: 1, sheets: [{ id: "s7", name: "A" }] });
    ok(wb, [{ op: "addTab", name: "B" }]);
    expect(wb.getSheet("B")!.id).toBe("s8");
  });
  test.each([
    [null, 'invalid snapshot:  must be an object like {"version": 1, "sheets": [...]}'],
    ["{", "invalid snapshot: not valid JSON"],
    [{ version: 2, sheets: [] }, "invalid snapshot: version must be 1, got 2"],
    [{ version: 1, sheets: [] }, "invalid snapshot: sheets must be a non-empty array"],
    [{ version: 1, sheets: [{ name: "A" }, { name: "a" }] }, 'sheets[1].name "a" is used twice'],
    [
      { version: 1, sheets: [{ name: "A", cells: { A0: 1 } }] },
      'sheets[0].cells["A0"] key must be a cell address',
    ],
    [
      { version: 1, sheets: [{ name: "A", cells: { A1: [1] } }] },
      'sheets[0].cells["A1"] expected text',
    ],
    [
      { version: 1, sheets: [{ name: "A", cells: { A1: { input: 1, style: { bold: 1 } } } }] },
      "style must be",
    ],
    [
      { version: 1, sheets: [{ name: "A", filters: [{ column: "C" }] }] },
      "sheets[0].filters[0] filter needs exactly one of",
    ],
    [{ version: 1, sheets: [{ name: "A", sort: { column: "C" } }] }, "sheets[0].sort must be like"],
    [
      { version: 1, sheets: [{ name: "A", tagColors: { a: "lime" } }] },
      'tagColors["a"] must be a palette key: gray',
    ],
    [
      { version: 1, activeTab: "B", sheets: [{ name: "A" }] },
      'activeTab "B" is not a tab. Tabs: A',
    ],
  ])("rejects %j", (snap, message) => {
    expect(() => fromSnapshot(snap)).toThrow(message);
  });
});

describe("CSV", () => {
  test("fromCSV creates the tab, converts typed input, and is undoable", () => {
    const wb = createWorkbook();
    const res = wb.fromCSV('name,n,ok\n"a, b",12,TRUE\nc,,=1+1\n', "Data");
    expect(res.ok).toBe(true);
    expect(wb.read("Data!A1:C3").inputs).toEqual([
      ["name", "n", "ok"],
      ["a, b", 12, true],
      ["c", null, "=1+1"],
    ]);
    expect(wb.activeSheet.name).toBe("Data");
    wb.undo();
    expect(wb.getSheet("Data")).toBeUndefined();
  });
  test("fromCSV on an existing tab replaces its content; TSV", () => {
    const wb = createWorkbook();
    ok(wb, [
      {
        op: "set",
        range: "A1",
        values: [
          ["old", "old"],
          ["old", "old"],
        ],
      },
    ]);
    wb.fromCSV("x\t1\n", undefined, { delimiter: "\t" });
    expect(wb.read("A1:B2").inputs).toEqual([
      ["x", 1],
      [null, null],
    ]);
  });
  test("toCSV writes values with quoting", () => {
    const wb = createWorkbook();
    ok(wb, [
      {
        op: "set",
        range: "A1",
        values: [
          ["a,b", 1, { tags: ["x", "y"] }],
          ['q"', null, true],
        ],
      },
    ]);
    expect(wb.toCSV()).toBe('"a,b",1,"x, y"\n"q""",,TRUE');
    expect(wb.toCSV("Sheet1", { delimiter: "\t" })).toBe('a,b\t1\tx, y\n"q"""\t\tTRUE');
    expect(() => wb.toCSV("Nope")).toThrow("unknown tab");
  });
});

describe("fluent API", () => {
  test("builds the same ops", () => {
    const wb = createWorkbook();
    const budget = wb.addSheet("Budget");
    budget
      .range("A1:C1")
      .setValues([["Item", "Cost", "Status"]])
      .setBold(true);
    expect(wb.sheet("Budget").range("A1:C1").getValues()).toEqual([["Item", "Cost", "Status"]]);
    expect(wb.read("Budget!A1").styles).toEqual({ A1: { bold: true } });
    budget.range("B4").setFormula("=SUM(B2:B3)");
    expect(budget.range("B4").getFormulas()).toEqual([["=SUM(B2:B3)"]]);
    budget.range("A2").setValue(5).setItalic().setStrikethrough(true);
    expect(wb.getCell("Budget", 1, 0)).toEqual({ input: 5, style: { italic: true, strike: true } });
    budget.range("A2").clear();
    expect(budget.range("A2").getInputs()).toEqual([[null]]);
    wb.addSheet("Q2");
    wb.sheet("Q2").range("A3").setValue("x");
    wb.sheet("Q2").insertRows(3, 2);
    expect(wb.read("Q2!A5").values).toEqual([["x"]]);
    wb.sheet("Q2").deleteRows(1).insertColumns("A").deleteColumns("A", 1).setColumnWidth("B", 99);
    expect(wb.read("Q2!A4").values).toEqual([["x"]]);
    expect(wb.getSheet("Q2")!.colWidths).toEqual({ 1: 99 });
    const q2 = wb.sheet("Q2").filter("A", { equals: "x" }).sort("A", "desc");
    expect(wb.getSheet("Q2")!.filters).toHaveLength(1);
    q2.clearFilter().sort("A", null).setTagColor("t", "red");
    expect(wb.getSheet("Q2")!.sort).toBeUndefined();
    q2.rename("Quarter").move(0);
    expect(q2.name).toBe("Quarter");
    expect(wb.state.sheets[0]!.name).toBe("Quarter");
    q2.delete();
    expect(wb.getSheet("Quarter")).toBeUndefined();
    expect(wb.sheet().name).toBe("Sheet1");
  });
  test("throws with the apply error message", () => {
    const wb = createWorkbook();
    expect(() => wb.sheet("Nope")).toThrow('unknown tab "Nope". Tabs: Sheet1');
    expect(() =>
      wb
        .sheet()
        .range("A1:B1")
        .setValues([[1]]),
    ).toThrow("set.values is 1x1");
    expect(() => wb.sheet().delete()).toThrow("it is the only tab");
    expect(() => wb.sheet().range("Sheet1!A1")).toThrow("invalid range");
  });
});
