import { describe, expect, test } from "vite-plus/test";
import { addFormat, END_COL, END_ROW, shiftFormats, subtractFormats } from "./formats.ts";
import { styleAt } from "./model.ts";
import { createWorkbook } from "./workbook.ts";
import { toXLSX, xlsxParts } from "./xlsx.ts";

const style = (wb: ReturnType<typeof createWorkbook>, a1: string) => wb.read(a1).styles[a1];

describe("format ranges", () => {
  test("a whole column or big block is one range, not a styled cell per address", () => {
    const wb = createWorkbook();
    expect(wb.apply([{ op: "format", range: "A1:Z100000", bold: true }]).ok).toBe(true);
    expect(wb.apply([{ op: "format", range: "C:C", italic: true }]).ok).toBe(true);
    const s = wb.activeSheet;
    expect(s.rows.size).toBe(0);
    expect(wb.cellCount).toBe(0);
    expect(s.formats).toEqual([
      { r1: 0, c1: 0, r2: 99_999, c2: 25, style: { bold: true } },
      { r1: 0, c1: 2, r2: END_ROW, c2: 2, style: { italic: true } },
    ]);
    expect(style(wb, "C500")).toEqual({ bold: true, italic: true });
    expect(style(wb, "C200000")).toEqual({ italic: true });
    expect(style(wb, "AA1")).toBeUndefined();
    expect(s.rowCount).toBe(100_000);
  });

  test("small formats stay on cells; a cell's own style overrides ranges, false included", () => {
    const wb = createWorkbook();
    wb.apply([
      { op: "set", range: "A1", values: [[1], [2]] },
      { op: "format", range: "A:A", bold: true, numberFormat: "percent" },
      { op: "format", range: "A2", bold: false, numberFormat: "general" },
    ]);
    expect(wb.getCell("Sheet1", 1, 0)!.style).toEqual({ bold: false, numFmt: null });
    expect(style(wb, "A1")).toEqual({ bold: true, numFmt: { kind: "percent" } });
    expect(style(wb, "A2")).toBeUndefined();
    // A later range wins over older cell styles inside it.
    wb.apply([{ op: "format", range: "A:A", bold: true }]);
    expect(style(wb, "A2")).toEqual({ bold: true });
    expect(wb.getCell("Sheet1", 1, 0)!.style).toEqual({ numFmt: null });
  });

  test("relative number formats keep each filled cell's own kind", () => {
    const wb = createWorkbook();
    wb.apply([
      { op: "set", range: "A1", values: [[0.5], [3]] },
      { op: "format", range: "A1", numberFormat: "percent" },
      { op: "format", range: "A:A", decimals: 2 },
    ]);
    expect(style(wb, "A1")).toEqual({ numFmt: { kind: "percent", decimals: 2 } });
    expect(style(wb, "A2")).toEqual({ numFmt: { kind: "number", decimals: 2 } });
  });

  test("clear removes the block from ranges; undo restores them", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "format", range: "A1:J10000", italic: true }]);
    wb.apply([{ op: "clear", range: "C3:D4" }]);
    expect(style(wb, "C3")).toBeUndefined();
    expect(style(wb, "E3")).toEqual({ italic: true });
    expect(wb.activeSheet.formats).toHaveLength(4);
    wb.undo();
    expect(style(wb, "C3")).toEqual({ italic: true });
    expect(wb.activeSheet.formats).toHaveLength(1);
    wb.apply([{ op: "clear", range: "A:J" }]);
    expect(wb.activeSheet.formats).toEqual([]);
  });

  test("inserting and deleting rows and columns moves, grows and shrinks ranges", () => {
    const wb = createWorkbook();
    wb.apply([
      { op: "format", range: "B5:C9000", bold: true },
      { op: "format", range: "E:E", italic: true },
    ]);
    wb.apply([{ op: "insertRows", at: 6, count: 2 }]);
    expect(wb.activeSheet.formats[0]).toMatchObject({ r1: 4, r2: 9001 });
    wb.apply([{ op: "deleteRows", at: 1, count: 10 }]);
    expect(wb.activeSheet.formats[0]).toMatchObject({ r1: 0, r2: 8991 });
    wb.apply([{ op: "insertCols", at: "A" }]);
    expect(wb.activeSheet.formats.map((f) => [f.c1, f.c2])).toEqual([
      [2, 3],
      [5, 5],
    ]);
    expect(wb.activeSheet.formats[1]).toMatchObject({ r1: 0, r2: END_ROW }); // still the whole column
    wb.apply([{ op: "deleteCols", at: "F" }]);
    expect(wb.activeSheet.formats).toHaveLength(1);
  });

  test("addFormat drops what newer ranges override and merges equal bounds", () => {
    const a = { r1: 0, c1: 0, r2: 9, c2: 9, style: { bold: true, italic: true } };
    const b = { r1: 0, c1: 0, r2: 99, c2: 99, style: { bold: false } };
    expect(addFormat([a], b)).toEqual([{ ...a, style: { italic: true } }]); // bold:false with nothing below is dropped
    const c = addFormat([a], { ...a, style: { strike: true } });
    expect(c).toEqual([{ ...a, style: { bold: true, italic: true, strike: true } }]);
    expect(subtractFormats([a], { r1: 0, c1: 0, r2: END_ROW, c2: END_COL })).toEqual([]);
    expect(shiftFormats([a], "row", 2, 5, false)).toEqual([{ ...a, r2: 4 }]);
  });

  test("snapshots keep ranges and patches; xlsx writes column styles and ranged cells", async () => {
    const wb = createWorkbook();
    wb.apply([
      { op: "set", range: "A1", values: [["x", 2]] },
      { op: "format", range: "B:B", bold: true },
      { op: "format", range: "A1:A5000", italic: true },
      { op: "format", range: "B1", bold: false },
    ]);
    const snap = wb.snapshot();
    expect(snap.sheets[0]!.formats).toEqual([
      { range: "B:B", style: { bold: true } },
      { range: "A1:A5000", style: { italic: true } },
    ]);
    expect(snap.sheets[0]!.cells!.B1).toEqual({ input: 2, style: { bold: false } });
    const back = createWorkbook(JSON.stringify(snap));
    expect(styleAt(back.activeSheet, 0, 1)).toBeUndefined();
    expect(styleAt(back.activeSheet, 7, 1)).toEqual({ bold: true });
    expect(styleAt(back.activeSheet, 4999, 0)).toEqual({ italic: true });
    const sheet = new Map(xlsxParts(wb.state)).get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toMatch(/<col min="2" max="2" style="\d+"\/>/);
    expect(sheet).toContain('<c r="A1" s="'); // italic from the range
    expect(sheet).toContain('<c r="B1"><v>2</v></c>'); // its own style turns bold off
    expect((await toXLSX(wb.state)).length).toBeGreaterThan(0);
    expect(() =>
      createWorkbook({
        version: 1,
        sheets: [{ name: "S", formats: [{ range: "Q!A1", style: {} }] }],
      }),
    ).toThrow(/formats\[0\]\.range/);
  });
});
