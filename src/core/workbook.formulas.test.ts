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
