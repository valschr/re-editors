import { describe, expect, test } from "vite-plus/test";
import { diffSnapshots } from "./diff.ts";
import { createWorkbook } from "./workbook.ts";

describe("diffSnapshots", () => {
  test("identical snapshots are the same", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[1, "=A1*2"]] }]);
    const d = diffSnapshots(wb.snapshot(), wb.snapshot());
    expect(d.same).toBe(true);
    expect(d.cells).toEqual([]);
  });

  test("reports cell inputs, styles and recalculated values in row order", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[1, "=A1*2", "x"]] }]);
    const a = wb.snapshot();
    wb.apply([
      { op: "set", range: "A1", values: [[5]] },
      { op: "format", range: "C1", bold: true },
      { op: "set", range: "A3", values: [["new"]] },
      { op: "clear", range: "C2" },
    ]);
    const d = diffSnapshots(a, wb.snapshot());
    expect(d.same).toBe(false);
    expect(d.cells.map((c) => [c.cell, c.input, c.style, c.value])).toEqual([
      ["A1", true, false, false],
      ["B1", false, false, true],
      ["C1", false, true, false],
      ["A3", true, false, false],
    ]);
    expect(d.cells[0]).toMatchObject({
      tab: "Sheet1",
      address: "Sheet1!A1",
      before: { input: 1 },
      after: { input: 5 },
    });
    expect(d.cells[1]).toMatchObject({ before: { value: 2 }, after: { value: 10 } });
    expect(d.cells[3]!.before).toBeNull();
  });

  test("tabs added, removed and renamed (by id), and sheet settings", () => {
    const wb = createWorkbook();
    wb.apply([
      { op: "addTab", name: "Old" },
      { op: "addTab", name: "Gone" },
    ]);
    const a = wb.snapshot();
    wb.apply([
      { op: "renameTab", tab: "Old", name: "New Name" },
      { op: "deleteTab", tab: "Gone" },
      { op: "addTab", name: "Fresh" },
      { op: "set", tab: "New Name", range: "B2", values: [["hi"]] },
      { op: "freeze", tab: "Sheet1", rows: 1 },
      { op: "setColWidth", tab: "Sheet1", col: "A", width: 150 },
    ]);
    const d = diffSnapshots(a, wb.snapshot());
    expect(d.addedTabs).toEqual(["Fresh"]);
    expect(d.removedTabs).toEqual(["Gone"]);
    expect(d.renamedTabs).toEqual([{ from: "Old", to: "New Name" }]);
    expect(d.cells.map((c) => c.address)).toEqual(["'New Name'!B2"]);
    expect(d.settings).toEqual([{ tab: "Sheet1", changed: ["colWidths", "frozen"] }]);
  });

  test("matches by name when ids are missing; address case and key order do not matter", () => {
    const d = diffSnapshots(
      {
        version: 1,
        sheets: [{ name: "S", cells: { a1: { input: 1, style: { bold: true, italic: true } } } }],
      },
      {
        version: 1,
        sheets: [{ name: "S", cells: { A1: { style: { italic: true, bold: true }, input: 1 } } }],
      },
    );
    expect(d.same).toBe(true);
  });
});
