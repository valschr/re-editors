import { describe, expect, test } from "vite-plus/test";
import type { ChangeEvent } from "./workbook.ts";
import { createWorkbook } from "./workbook.ts";

const val = (wb: ReturnType<typeof createWorkbook>, a1: string) => wb.read(a1).values[0]![0];

describe("apply origins", () => {
  test("change events carry the origin, also on undo and redo", () => {
    const wb = createWorkbook();
    const seen: [ChangeEvent["source"], string | undefined][] = [];
    wb.subscribe((e) => seen.push([e.source, e.origin]));
    wb.apply([{ op: "set", range: "A1", values: [[1]] }], { origin: "agent" });
    wb.apply([{ op: "set", range: "A2", values: [[2]] }]);
    wb.undo();
    wb.undo();
    wb.redo();
    expect(seen).toEqual([
      ["apply", "agent"],
      ["apply", undefined],
      ["undo", undefined],
      ["undo", "agent"],
      ["redo", "agent"],
    ]);
  });

  test("undo({ origin }) skips steps of other origins", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [["mine"]] }], { origin: "user" });
    wb.apply([{ op: "set", range: "B1", values: [["agent"]] }], { origin: "agent" });
    wb.apply([{ op: "set", range: "C1", values: [["=A1&B1"]] }], { origin: "agent" });
    expect(wb.canUndo({ origin: "user" })).toBe(true);
    expect(wb.undo({ origin: "user" })).toBe(true);
    expect(val(wb, "A1")).toBeNull();
    expect(val(wb, "B1")).toBe("agent");
    expect(val(wb, "C1")).toBe("agent"); // dependent formula recalculated
    expect(wb.canUndo({ origin: "user" })).toBe(false);
    expect(wb.redo({ origin: "user" })).toBe(true);
    expect(val(wb, "C1")).toBe("mineagent");
    // Plain undo takes the newest step of any origin (the redone one, now on top).
    expect(wb.undo()).toBe(true);
    expect(val(wb, "A1")).toBeNull();
    expect(wb.undo()).toBe(true);
    expect(val(wb, "C1")).toBeNull();
  });

  test("steps without an origin match { origin: undefined }", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[1]] }]);
    wb.apply([{ op: "set", range: "A2", values: [[2]] }], { origin: "agent" });
    expect(wb.undo({ origin: undefined })).toBe(true);
    expect(val(wb, "A1")).toBeNull();
    expect(val(wb, "A2")).toBe(2);
  });

  test("refuses when a later step of another origin depends on it", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [["mine"]] }], { origin: "user" });
    wb.apply([{ op: "set", range: "A1", values: [["agent"]] }], { origin: "agent" });
    expect(wb.canUndo({ origin: "user" })).toBe(false);
    expect(wb.undo({ origin: "user" })).toBe(false);
    expect(val(wb, "A1")).toBe("agent");

    const wb2 = createWorkbook();
    wb2.apply([{ op: "set", range: "A5", values: [["mine"]] }], { origin: "user" });
    wb2.apply([{ op: "insertRows", at: 1, count: 1 }], { origin: "agent" });
    expect(wb2.undo({ origin: "user" })).toBe(false);
    expect(val(wb2, "A6")).toBe("mine");

    const wb3 = createWorkbook();
    wb3.apply([{ op: "insertRows", at: 1, count: 1 }], { origin: "user" });
    wb3.apply([{ op: "set", range: "C3", values: [[1]] }], { origin: "agent" });
    expect(wb3.undo({ origin: "user" })).toBe(false);

    const wb4 = createWorkbook();
    wb4.apply([{ op: "setColWidth", tab: "Sheet1", col: "A", width: 200 }], { origin: "user" });
    wb4.apply([{ op: "freeze", rows: 1 }], { origin: "agent" });
    expect(wb4.undo({ origin: "user" })).toBe(false);
    // A layout step below cell-only steps of others can be undone.
    const wb5 = createWorkbook();
    wb5.apply([{ op: "setColWidth", tab: "Sheet1", col: "A", width: 200 }], { origin: "user" });
    wb5.apply([{ op: "set", range: "B2", values: [[1]] }], { origin: "agent" });
    expect(wb5.undo({ origin: "user" })).toBe(true);
    expect(wb5.snapshot().sheets[0]!.colWidths).toEqual({});
    expect(val(wb5, "B2")).toBe(1);
  });

  test("a new step clears redo only for its own origin", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[1]] }], { origin: "user" });
    wb.undo({ origin: "user" });
    wb.apply([{ op: "set", range: "B1", values: [[2]] }], { origin: "agent" });
    expect(wb.canRedo({ origin: "user" })).toBe(true);
    wb.apply([{ op: "set", range: "C1", values: [[3]] }], { origin: "user" });
    expect(wb.canRedo({ origin: "user" })).toBe(false);
    // Without origins, any new step clears redo as before.
    const wb2 = createWorkbook();
    wb2.apply([{ op: "set", range: "A1", values: [[1]] }]);
    wb2.undo();
    wb2.apply([{ op: "set", range: "B1", values: [[2]] }]);
    expect(wb2.canRedo()).toBe(false);
  });
});
