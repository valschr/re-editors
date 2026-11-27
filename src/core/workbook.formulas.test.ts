// Tests that need real formula results from the engine.
import { describe, expect, test } from "vite-plus/test";
import type { Op } from "./ops.ts";
import { createWorkbook, type Workbook } from "./workbook.ts";

function ok(wb: Workbook, ops: unknown) {
  const res = wb.apply(ops as Op[]);
  if (!res.ok) throw new Error(res.errors.map((e) => e.message).join("\n"));
  return res;
}

const input = (wb: Workbook, a1: string) => wb.read(a1).inputs[0]![0];
const value = (wb: Workbook, a1: string) => wb.read(a1).values[0]![0];

describe("formulas through the workbook", () => {
  test("example batch computes the total", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "addTab", name: "Budget" },
      {
        op: "set",
        range: "A1",
        values: [
          ["Item", "Cost"],
          ["Rent", 1200],
          ["Food", 450],
        ],
      },
      { op: "set", range: "B4", values: [["=SUM(B2:B3)"]] },
    ]);
    expect(value(wb, "Budget!B4")).toBe(1650);
  });

  test("changed includes recalculated dependents; formulaErrors reports =1/0", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1, "=A1*2", "=B1+1"]] }]);
    const res = ok(wb, [{ op: "set", range: "A1", values: [[5]] }]);
    expect(res.changed).toEqual(expect.arrayContaining(["Sheet1!A1", "Sheet1!B1", "Sheet1!C1"]));
    expect(value(wb, "C1")).toBe(11);
    const bad = ok(wb, [{ op: "set", range: "D1", values: [["=1/0", "=D1+1"]] }]);
    expect(bad.formulaErrors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cell: "Sheet1!D1", error: "#DIV/0!" }),
        expect.objectContaining({ cell: "Sheet1!E1", error: "#DIV/0!" }),
      ]),
    );
    expect(wb.read("D1").errors[0]).toMatchObject({ cell: "D1", error: "#DIV/0!" });
  });

  test("parse errors carry a message", () => {
    const wb = createWorkbook();
    const res = ok(wb, [{ op: "set", range: "A1", values: [["=FOO(1)"]] }]);
    expect(res.formulaErrors[0]).toMatchObject({ cell: "Sheet1!A1", error: "#NAME?" });
    expect(res.formulaErrors[0]!.message).toBeTruthy();
  });

  test("undo recalculates", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1, "=A1+1"]] }]);
    ok(wb, [{ op: "set", range: "A1", values: [[10]] }]);
    expect(value(wb, "B1")).toBe(11);
    wb.undo();
    expect(value(wb, "B1")).toBe(2);
    wb.redo();
    expect(value(wb, "B1")).toBe(11);
  });

  test("insertRows rewrites =SUM(B2:B3); undo restores the text", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "B2", values: [[1], [2], ["=SUM(B2:B3)"]] }]);
    ok(wb, [{ op: "insertRows", at: 3 }]);
    expect(input(wb, "B5")).toBe("=SUM(B2:B4)");
    expect(value(wb, "B5")).toBe(3);
    ok(wb, [{ op: "set", range: "B3", values: [[10]] }]);
    expect(value(wb, "B5")).toBe(13);
    wb.undo();
    wb.undo();
    expect(input(wb, "B4")).toBe("=SUM(B2:B3)");
    expect(value(wb, "B4")).toBe(3);
  });

  test("deleteRows shrinks ranges and makes deleted refs #REF!", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1], [2], [3], ["=SUM(A1:A3)"], ["=A2"]] }]);
    ok(wb, [{ op: "deleteRows", at: 2 }]);
    expect(input(wb, "A3")).toBe("=SUM(A1:A2)");
    expect(value(wb, "A3")).toBe(4);
    expect(value(wb, "A4")).toEqual(expect.objectContaining({ error: "#REF!" }));
  });

  test("column ops rewrite references in other tabs", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "set", range: "C1", values: [[7]] },
      { op: "addTab", name: "Other" },
      { op: "set", range: "A1", values: [["=Sheet1!C1"]] },
    ]);
    ok(wb, [{ op: "insertCols", tab: "Sheet1", at: "A", count: 2 }]);
    expect(input(wb, "Other!A1")).toBe("=Sheet1!E1");
    expect(value(wb, "Other!A1")).toBe(7);
  });

  test("renameTab and deleteTab rewrite references", () => {
    const wb = createWorkbook();
    ok(wb, [
      { op: "addTab", name: "Data" },
      { op: "set", range: "A1", values: [[3]] },
      { op: "addTab", name: "Calc" },
      { op: "set", range: "A1", values: [["=Data!A1*2"]] },
    ]);
    ok(wb, [{ op: "renameTab", tab: "Data", name: "My Data" }]);
    expect(input(wb, "Calc!A1")).toBe("='My Data'!A1*2");
    expect(value(wb, "Calc!A1")).toBe(6);
    ok(wb, [{ op: "deleteTab", tab: "My Data" }]);
    expect(value(wb, "Calc!A1")).toEqual(expect.objectContaining({ error: "#REF!" }));
    wb.undo();
    expect(input(wb, "Calc!A1")).toBe("='My Data'!A1*2");
    expect(value(wb, "Calc!A1")).toBe(6);
  });

  test("toCSV writes computed values", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[2, "=A1*3"]] }]);
    expect(wb.toCSV()).toBe("2,6");
  });

  test("fluent setFormula fills with shifted references", () => {
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values: [[1], [2], [3]] }]);
    wb.sheet().range("B1:B3").setFormula("=A1*10");
    expect(wb.sheet().range("B1:B3").getFormulas()).toEqual([["=A1*10"], ["=A2*10"], ["=A3*10"]]);
    expect(wb.sheet().range("B1:B3").getValues()).toEqual([[10], [20], [30]]);
  });

  test("single-cell edit in a large sheet stays fast", () => {
    const rows = 50_000;
    const values = Array.from({ length: rows }, (_, i) => [i, `=A${i + 1}*2`]);
    const wb = createWorkbook();
    ok(wb, [{ op: "set", range: "A1", values }]);
    const t = performance.now();
    for (let i = 0; i < 100; i++) ok(wb, [{ op: "set", range: `C${i + 1}`, values: [[i]] }]);
    const per = (performance.now() - t) / 100;
    expect(per).toBeLessThan(5);
  });
});

describe("formula limits through apply", () => {
  test("over-long and deeply nested formulas are error values; the workbook reopens", () => {
    const wb = createWorkbook();
    const long = "=" + "1+".repeat(5000) + "1";
    const refs = "=" + Array.from({ length: 4000 }, (_, i) => `A${i + 2}`).join("+");
    const deep = "=" + "(".repeat(5000) + "1" + ")".repeat(5000);
    const nested = "=" + "(".repeat(65) + "1" + ")".repeat(65);
    const atLimit = "=" + "1+".repeat(4095) + "1";
    const res = ok(wb, [{ op: "set", range: "A1", values: [[long, refs, deep, nested, atLimit]] }]);
    expect(res.formulaErrors.map((e) => [e.cell, e.message])).toEqual([
      ["Sheet1!A1", "formula is too long (max 8192 characters)"],
      ["Sheet1!B1", "formula is too long (max 8192 characters)"],
      ["Sheet1!C1", "formula is too long (max 8192 characters)"],
      ["Sheet1!D1", "formula is nested too deeply (max 64 levels)"],
    ]);
    expect(value(wb, "E1")).toBe(4096);
    expect(wb.canUndo()).toBe(true);
    const reopened = createWorkbook(wb.snapshot());
    expect(reopened.read("A1:E1").values).toEqual(wb.read("A1:E1").values);
    // Structural ops rewrite and re-register them without trouble.
    ok(wb, [
      { op: "insertRows", at: 1 },
      { op: "insertCols", at: "A" },
    ]);
    expect(value(wb, "F2")).toBe(4096);
  });

  test("a snapshot with pathological formulas loads", () => {
    const wb = createWorkbook({
      version: 1,
      sheets: [
        { name: "S", cells: { A1: "=" + "-".repeat(9000) + "1", A2: "=" + "ABS(".repeat(100) } },
      ],
    });
    expect(wb.read("A1:A2").errors.map((e) => e.error)).toEqual(["#VALUE!", "#VALUE!"]);
  });
});

describe("changed and formulaErrors list only what the batch affected", () => {
  const PLAN_EXAMPLE = [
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

  /** A workbook with formulas and errors on two other tabs. */
  function busy() {
    const wb = createWorkbook();
    const col = Array.from({ length: 50 }, (_, i) => [i, `=A${i + 1}*2`]);
    ok(wb, [
      { op: "set", range: "A1", values: col },
      { op: "set", range: "C1", values: [["=1/0", "=FOO()", "=Data!A1+1", "=SUM(A:A)"]] },
      { op: "addTab", name: "Data" },
      { op: "set", range: "A1", values: [[5, "=Sheet1!B50"]] },
    ]);
    return wb;
  }

  test("the plan's example batch reports only its own cells", () => {
    const wb = busy();
    const res = ok(wb, PLAN_EXAMPLE);
    expect(res.changed).toEqual([
      "Budget!A1",
      "Budget!B1",
      "Budget!C1",
      "Budget!A2",
      "Budget!B2",
      "Budget!C2",
      "Budget!A3",
      "Budget!B3",
      "Budget!C3",
      "Budget!B4",
    ]);
    expect(res.formulaErrors).toEqual([]);
  });

  test("moveTab and renameTab with no value changes report nothing; undo/redo notify nothing extra", () => {
    const wb = busy();
    const events: number[] = [];
    wb.subscribe((e) => events.push(e.changed.length));
    expect(ok(wb, [{ op: "moveTab", tab: "Data", index: 0 }])).toEqual({
      ok: true,
      changed: [],
      formulaErrors: [],
    });
    const renamed = ok(wb, [{ op: "renameTab", tab: "Data", name: "Facts" }]);
    expect(renamed.changed).toEqual([]);
    expect(renamed.formulaErrors).toEqual([]);
    expect(wb.read("Sheet1!E1").inputs[0]![0]).toBe("=Facts!A1+1");
    wb.undo();
    wb.redo();
    expect(events).toEqual([0, 0, 0, 0]);
  });

  test("a structural op that changes values reports them", () => {
    const wb = busy();
    const res = ok(wb, [{ op: "deleteTab", tab: "Data" }]);
    expect(res.changed).toEqual(["Sheet1!E1"]);
    expect(res.formulaErrors).toEqual([
      expect.objectContaining({ cell: "Sheet1!E1", error: "#REF!" }),
    ]);
    // Inserting a row above the 50-row column moves cells but changes no values.
    expect(ok(wb, [{ op: "insertRows", at: 1 }]).changed).toEqual([]);
    // Deleting the row holding 1 moves every formula and changes only the sum.
    expect(ok(wb, [{ op: "deleteRows", at: 3 }]).changed).toEqual(["Sheet1!F2"]);
    expect(value(wb, "F2")).toBe(1224);
  });

  test("cells written before a structural op are reported at their final positions", () => {
    const wb = createWorkbook();
    const events: string[][] = [];
    wb.subscribe((e) => events.push(e.changed.map((k) => `${k.row},${k.col}`)));
    const res = ok(wb, [
      { op: "set", range: "A5", values: [[1, 2]] },
      { op: "set", range: "A2", values: [["x"]] },
      { op: "insertRows", at: 3, count: 2 },
      { op: "deleteCols", at: "A" },
      { op: "set", range: "C1", values: [["=A7+1"]] },
    ]);
    expect(res.changed).toEqual(["Sheet1!A7", "Sheet1!C1"]);
    expect(value(wb, "C1")).toBe(3);
    wb.undo();
    wb.redo();
    expect(events.map((e) => [...new Set(e)].sort())).toEqual([
      ["0,2", "6,0"],
      ["0,3", "1,0", "4,0", "4,1"], // undo: C1 was written after column A was deleted
      ["0,2", "6,0"],
    ]);
  });
});
