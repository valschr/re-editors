import { describe, expect, test } from "vite-plus/test";
import type { Op } from "./ops.ts";
import { createWorkbook } from "./workbook.ts";

const grid = (rows: number, cols: number, f: (r: number, c: number) => number | string) =>
  Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => f(r, c)));

describe("applyAsync", () => {
  test("yields while it works and readers see the old state until it commits", async () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[1], ["=SUM(B:B)"]] }]);
    const events: number[] = [];
    wb.subscribe((e) => events.push(e.changed.length));
    let yields = 0;
    const seen = new Set<string>();
    const timer = setInterval(() => {
      yields++;
      seen.add(`${wb.cellCount}:${JSON.stringify(wb.read("A2").values[0]![0])}`);
    }, 0);
    const res = await wb.applyAsync(
      [{ op: "set", range: "B1", values: grid(20_000, 3, (r) => r) }],
      { sliceMs: 1, origin: "agent" },
    );
    clearInterval(timer);
    expect(res.ok).toBe(true);
    expect(yields).toBeGreaterThan(0);
    // Only the state before the batch, or after it (if a tick ran after the commit).
    const total = (19_999 * 20_000) / 2;
    expect([...seen].every((x) => x === "2:0" || x === `60002:${total}`)).toBe(true);
    expect(seen.has("2:0")).toBe(true);
    expect(events).toHaveLength(1);
    expect(wb.cellCount).toBe(2 + 60_000);
    expect(wb.read("A2").values[0]![0]).toBe((19_999 * 20_000) / 2);
  });

  test("a failing op leaves everything unchanged", async () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[5], ["=A1*2"]] }]);
    const before = JSON.stringify(wb.snapshot());
    const res = await wb.applyAsync([
      { op: "set", range: "A1", values: [[7]] },
      { op: "renameTab", tab: "Nope", name: "X" },
    ]);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.errors[0]!.index).toBe(1);
    expect(JSON.stringify(wb.snapshot())).toBe(before);
    // The engine still describes the live state.
    wb.apply([{ op: "set", range: "A1", values: [[6]] }]);
    expect(wb.read("A2").values[0]![0]).toBe(12);
  });

  test("sync changes report busy while a batch is pending; batches queue in order", async () => {
    const wb = createWorkbook();
    const a = wb.applyAsync([{ op: "set", range: "A1", values: [["first"]] }]);
    const b = wb.applyAsync([{ op: "set", range: "A1", values: [["second"]] }]);
    const sync = wb.apply([{ op: "set", range: "B1", values: [[1]] }]);
    expect(!sync.ok && sync.errors[0]!.code).toBe("busy");
    expect(wb.undo()).toBe(false);
    expect((await a).ok && (await b).ok).toBe(true);
    expect(wb.read("A1").values[0]![0]).toBe("second");
    expect(wb.apply([{ op: "set", range: "B1", values: [[1]] }]).ok).toBe(true);
  });

  test("abort before recalculation drops the batch", async () => {
    const wb = createWorkbook();
    const ctl = new AbortController();
    const p = wb.applyAsync([{ op: "set", range: "A1", values: grid(30_000, 4, (r) => r) }], {
      sliceMs: 1,
      signal: ctl.signal,
    });
    setTimeout(() => ctl.abort(), 0);
    const res = await p;
    expect(!res.ok && res.errors[0]!.code).toBe("aborted");
    expect(wb.cellCount).toBe(0);
  });

  test("undo and redo of an async step; tabs, structure and formats too", async () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [[1], [2], ["=SUM(A1:A2)"]] }]);
    const ops: Op[] = [
      { op: "addTab", name: "Data" },
      { op: "set", tab: "Data", range: "A1", values: [["=Sheet1!A3*10"]] },
      { op: "insertRows", tab: "Sheet1", at: 1 },
      { op: "set", tab: "Sheet1", range: "A1", values: [[100]] },
      { op: "format", tab: "Sheet1", range: "A:A", bold: true },
    ];
    const res = await wb.applyAsync(ops);
    expect(res.ok).toBe(true);
    expect(wb.activeSheet.name).toBe("Data");
    expect(wb.read("Data!A1").values[0]![0]).toBe(30);
    expect(wb.read("Sheet1!A4").inputs[0]![0]).toBe("=SUM(A2:A3)");
    expect(wb.read("Sheet1!A2").styles.A2).toEqual({ bold: true });
    expect(wb.undo()).toBe(true);
    expect(wb.state.sheets.map((s) => s.name)).toEqual(["Sheet1"]);
    expect(wb.activeSheet.name).toBe("Sheet1");
    expect(wb.read("A1:A3").values.flat()).toEqual([1, 2, 3]);
    expect(wb.activeSheet.formats).toEqual([]);
    expect(wb.redo()).toBe(true);
    expect(wb.read("Data!A1").values[0]![0]).toBe(30);
    // A later sync step undoes first, then the async one, in order.
    wb.apply([{ op: "set", tab: "Sheet1", range: "B1", values: [["x"]] }]);
    expect(wb.undo()).toBe(true);
    expect(wb.undo()).toBe(true);
    expect(wb.state.sheets).toHaveLength(1);
  });

  test("an async step cannot be skipped by per-origin undo", async () => {
    const wb = createWorkbook();
    wb.apply([{ op: "set", range: "A1", values: [["mine"]] }], { origin: "user" });
    await wb.applyAsync([{ op: "set", range: "B1", values: [["agent"]] }], { origin: "agent" });
    expect(wb.undo({ origin: "user" })).toBe(false);
    expect(wb.undo({ origin: "agent" })).toBe(true);
    expect(wb.undo({ origin: "user" })).toBe(true);
  });

  test("limits apply inside async batches too", async () => {
    const wb = createWorkbook(undefined, { limits: { maxCells: 100 } });
    const res = await wb.applyAsync([{ op: "set", range: "A1", values: grid(20, 10, () => 1) }]);
    expect(!res.ok && res.errors[0]!.code).toBe("limit_exceeded");
    expect(wb.cellCount).toBe(0);
  });
});
