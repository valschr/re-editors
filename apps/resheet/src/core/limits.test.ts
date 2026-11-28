import { describe, expect, test } from "vite-plus/test";
import { createWorkbook } from "./workbook.ts";

const code = (r: ReturnType<ReturnType<typeof createWorkbook>["apply"]>) =>
  r.ok ? "ok" : r.errors[0]!.code;

describe("limits", () => {
  test("maxCells and maxTouchedCells stop a batch while it runs; nothing changes", () => {
    const wb = createWorkbook(undefined, { limits: { maxCells: 10, maxTouchedCells: 6 } });
    expect(code(wb.apply([{ op: "set", range: "A1", values: [[1, 2, 3, 4, 5]] }]))).toBe("ok");
    const r = wb.apply([{ op: "set", range: "A2", values: [[1, 2, 3, 4, 5, 6]] }]);
    expect(!r.ok && r.errors[0]!.message).toMatch(/maxCells/);
    const wide = createWorkbook(undefined, { limits: { maxTouchedCells: 6 } });
    const w = wide.apply([{ op: "set", range: "A2", values: [[1, 2, 3, 4, 5, 6, 7]] }]);
    expect(!w.ok && w.errors[0]!.message).toMatch(/maxTouchedCells/);
    expect(wide.cellCount).toBe(0);
    expect(wb.cellCount).toBe(5);
    expect(wb.read("A2").values[0]![0]).toBeNull();
    // Clearing frees room; overwriting does not add cells.
    expect(code(wb.apply([{ op: "set", range: "A1", values: [[9, 9, 9, 9, 9]] }]))).toBe("ok");
    wb.apply([{ op: "deleteRows", at: 1 }]);
    expect(wb.cellCount).toBe(0);
    wb.undo();
    expect(wb.cellCount).toBe(5);
  });

  test("maxRows, maxCols and maxTabs", () => {
    const wb = createWorkbook(undefined, { limits: { maxRows: 2000, maxCols: 30, maxTabs: 2 } });
    expect(code(wb.apply([{ op: "set", range: "A2001", values: [[1]] }]))).toBe("limit_exceeded");
    expect(code(wb.apply([{ op: "format", range: "AE1", bold: true }]))).toBe("limit_exceeded");
    expect(code(wb.apply([{ op: "insertRows", at: 1, count: 1001 }]))).toBe("limit_exceeded");
    expect(code(wb.apply([{ op: "insertCols", at: "A", count: 5 }]))).toBe("limit_exceeded");
    expect(code(wb.apply([{ op: "addTab", name: "B" }]))).toBe("ok");
    expect(code(wb.apply([{ op: "addTab", name: "C" }]))).toBe("limit_exceeded");
    expect(wb.limits).toMatchObject({ maxRows: 2000, maxCols: 30, maxTabs: 2, maxCells: Infinity });
  });

  test("maxFormatRanges counts format ranges per tab", () => {
    const wb = createWorkbook(undefined, { limits: { maxFormatRanges: 2 } });
    wb.apply([{ op: "format", range: "A:A", bold: true }]);
    wb.apply([{ op: "format", range: "B:B", bold: true }]);
    expect(code(wb.apply([{ op: "format", range: "C:C", bold: true }]))).toBe("limit_exceeded");
  });

  test("a snapshot over the limits throws", () => {
    const snap = { version: 1 as const, sheets: [{ name: "S", cells: { A1: 1, B1: 2, C1: 3 } }] };
    expect(() => createWorkbook(snap, { limits: { maxCells: 2 } })).toThrow(/3 cells \(limit 2\)/);
    expect(createWorkbook(snap, { limits: { maxCells: 3 } }).cellCount).toBe(3);
  });
});
