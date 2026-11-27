import { describe, expect, test } from "vite-plus/test";
import { putCell } from "../core/model.ts";
import { createEngine } from "./index.ts";
import { book, set, value } from "./test-utils.ts";

const CYCLE = { error: "#CYCLE!", message: "circular reference" };

describe("recalculation", () => {
  test("10,000-formula chain: editing the middle recomputes only dependents", () => {
    const state = book({ Sheet1: {} });
    const sheet = state.sheets[0]!;
    set(sheet, "A1", 1);
    for (let i = 2; i <= 10_000; i++) set(sheet, `A${i}`, `=A${i - 1}+1`);
    const engine = createEngine(state);
    expect(engine.rebuild()).toHaveLength(9_999);
    expect(value(sheet, "A10000")).toBe(10_000);

    const before = engine.stats.evaluations;
    const key = set(sheet, "A5000", 0);
    const changed = engine.update([key]);
    expect(changed).toHaveLength(5_000);
    expect(engine.stats.evaluations - before).toBe(5_000);
    expect(Math.min(...changed.map((k) => k.row))).toBe(5_000); // A5001
    expect(value(sheet, "A4999")).toBe(4_999);
    expect(value(sheet, "A5001")).toBe(1);
    expect(value(sheet, "A10000")).toBe(5_000);

    // Editing the last cell recomputes nothing else.
    expect(engine.update([set(sheet, "A10000", 1)])).toEqual([]);
  });

  test("range precedents: a change inside a large range recomputes the formula", () => {
    const state = book({ Sheet1: { B1: "=SUM(A1:A50000)", B2: "=COUNT(A:A)", C1: "=B1*2" } });
    const sheet = state.sheets[0]!;
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(sheet, "B1")).toBe(0);
    const changed = engine.update([set(sheet, "A30000", 7)]);
    expect(changed).toHaveLength(3);
    expect(value(sheet, "B1")).toBe(7);
    expect(value(sheet, "B2")).toBe(1);
    expect(value(sheet, "C1")).toBe(14);
    // Outside the range: nothing recomputed.
    expect(engine.update([set(sheet, "D1", 5)])).toEqual([]);
    // Wide (whole-row) ranges.
    engine.update([set(sheet, "E2", "=SUM(1:1)")]);
    expect(value(sheet, "E2")).toBe(7 + 14 + 5);
    expect(engine.update([set(sheet, "D1", 6)])).toHaveLength(1);
    expect(value(sheet, "E2")).toBe(27);
  });

  test("running totals: nested ranges sharing an anchor", () => {
    const state = book({ Sheet1: {} });
    const sheet = state.sheets[0]!;
    for (let i = 1; i <= 100; i++) {
      set(sheet, `A${i}`, 1);
      set(sheet, `B${i}`, `=SUM($A$1:A${i})`);
    }
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(sheet, "B100")).toBe(100);
    expect(engine.update([set(sheet, "A50", 2)])).toHaveLength(51);
    expect(value(sheet, "B49")).toBe(49);
    expect(value(sheet, "B100")).toBe(101);
    // Dropping one range of the group keeps the chain intact.
    engine.update([set(sheet, "B60", 0)]);
    expect(engine.update([set(sheet, "A55", 3)])).toHaveLength(45);
    expect(value(sheet, "B100")).toBe(103);
    // A cycle through the chain: A3 reads B5, which sums A1:A5.
    engine.update([set(sheet, "A3", "=B5")]);
    expect(value(sheet, "A3")).toEqual(CYCLE);
    expect(value(sheet, "B5")).toEqual(CYCLE);
    expect(value(sheet, "B3")).toEqual(CYCLE); // reads A3
    expect(value(sheet, "B2")).toBe(2);
  });

  test("cross-sheet dependencies", () => {
    const state = book({ Data: { A1: 2 }, "My Sheet": { A1: "=Data!A1*10", A2: "='data'!A1+A1" } });
    const data = state.sheets[0]!;
    const mine = state.sheets[1]!;
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(mine, "A2")).toBe(22);
    expect(engine.update([set(data, "A1", 3)])).toHaveLength(2);
    expect(value(mine, "A1")).toBe(30);
    expect(value(mine, "A2")).toBe(33);
  });

  test("formula replaced by a value, cleared cells, and new formulas", () => {
    const state = book({ Sheet1: { A1: 5, A2: "=A1*2", A3: "=A2+1" } });
    const sheet = state.sheets[0]!;
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(sheet, "A3")).toBe(11);

    engine.update([set(sheet, "A2", 100)]);
    expect(value(sheet, "A3")).toBe(101);
    expect(sheet.rows.get(1)!.get(0)!.value).toBeUndefined();

    engine.update([set(sheet, "A2", null)]);
    expect(value(sheet, "A3")).toBe(1);

    engine.update([set(sheet, "A2", "=A1+A1")]);
    expect(value(sheet, "A3")).toBe(11);
    // Old precedents are dropped: A1 no longer feeds A2 after it becomes a constant formula.
    engine.update([set(sheet, "A2", "=1")]);
    expect(engine.update([set(sheet, "A1", 9)])).toEqual([]);

    putCell(sheet, 0, 0, undefined);
    expect(engine.update([{ sheetId: "s1", row: 0, col: 0 }])).toEqual([]);
  });

  test("a blank formula result reads as 0", () => {
    const state = book({ Sheet1: { A1: "=B1", A2: '=IF(TRUE,B1,"x")' } });
    createEngine(state).rebuild();
    expect(value(state.sheets[0]!, "A1")).toBe(0);
    expect(value(state.sheets[0]!, "A2")).toBe(0);
  });

  test("volatile TODAY/NOW recompute on every update", () => {
    let now = new Date(2024, 0, 15);
    const state = book({ Sheet1: { A1: "=TODAY()", A2: "=A1+1", B1: 1, B2: "=B1" } });
    const sheet = state.sheets[0]!;
    const engine = createEngine(state, { now: () => now });
    engine.rebuild();
    expect(value(sheet, "A2")).toBe(45307);
    now = new Date(2024, 0, 16);
    const changed = engine.update([]);
    expect(changed.map((k) => k.row)).toEqual([0, 1]);
    expect(value(sheet, "A2")).toBe(45308);
  });

  test("tags are read through HASTAG and COUNTTAG", () => {
    const state = book({
      Sheet1: {
        A1: { tags: ["Paid"] },
        B1: '=HASTAG(A1,"paid")',
        B2: '=COUNTTAG(A:A,"paid")',
        B3: "=A1",
      },
    });
    const sheet = state.sheets[0]!;
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(sheet, "B1")).toBe(true);
    expect(value(sheet, "B2")).toBe(1);
    expect(value(sheet, "B3")).toBe("Paid");
    engine.update([set(sheet, "A1", { tags: ["open"] })]);
    expect(value(sheet, "B1")).toBe(false);
    expect(value(sheet, "B2")).toBe(0);
  });

  test("rebuild after a tab is added resolves references to it", () => {
    const state = book({ Sheet1: { A1: "=Later!A1+1" } });
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(state.sheets[0]!, "A1")).toMatchObject({ error: "#REF!" });
    const later = book({ Later: { A1: 41 } }).sheets[0]!;
    later.id = "s9";
    state.sheets.push(later);
    engine.rebuild();
    expect(value(state.sheets[0]!, "A1")).toBe(42);
  });
});

describe("cycles", () => {
  test("self-reference", () => {
    const state = book({ Sheet1: { A1: "=A1+1", A2: "=SUM(A1:A3)" } });
    createEngine(state).rebuild();
    expect(value(state.sheets[0]!, "A1")).toEqual(CYCLE);
    expect(value(state.sheets[0]!, "A2")).toEqual(CYCLE);
  });

  test("two-cell cycle plus dependents, then breaking it", () => {
    const state = book({
      Sheet1: { A1: "=B1", B1: "=A1", C1: "=A1+1", D1: "=IFERROR(C1,0)", E1: 3 },
    });
    const sheet = state.sheets[0]!;
    const engine = createEngine(state);
    engine.rebuild();
    expect(value(sheet, "A1")).toEqual(CYCLE);
    expect(value(sheet, "B1")).toEqual(CYCLE);
    expect(value(sheet, "C1")).toEqual(CYCLE);
    expect(value(sheet, "D1")).toBe(0);

    engine.update([set(sheet, "B1", "=E1")]);
    expect(value(sheet, "A1")).toBe(3);
    expect(value(sheet, "B1")).toBe(3);
    expect(value(sheet, "C1")).toBe(4);
    expect(value(sheet, "D1")).toBe(4);

    engine.update([set(sheet, "E1", "=C1")]); // A1 -> B1 -> E1 -> C1 -> A1
    for (const a of ["A1", "B1", "C1", "E1"]) expect(value(sheet, a)).toEqual(CYCLE);
  });

  test("a 10,000-cell cycle does not overflow the stack", () => {
    const state = book({ Sheet1: {} });
    const sheet = state.sheets[0]!;
    for (let i = 1; i <= 10_000; i++) set(sheet, `A${i}`, `=A${i === 10_000 ? 1 : i + 1}`);
    set(sheet, "B1", "=A5000*2");
    const engine = createEngine(state);
    expect(engine.rebuild()).toHaveLength(10_001);
    expect(value(sheet, "A1")).toEqual(CYCLE);
    expect(value(sheet, "B1")).toEqual(CYCLE);
  });
});

describe("changed cells", () => {
  test("rebuild and update return only formula cells whose value changed", () => {
    const state = book({
      Sheet1: { A1: 1, B1: "=A1*2", C1: "=IF(A1>0,1/0,SQRT(-1))", D1: "=MAX(A1,5)" },
      Other: { A1: '=Sheet1!B1&"x"', B1: '=IF(Sheet1!A1>5,-"a",-"b")' },
    });
    const sheet = state.sheets[0]!;
    const engine = createEngine(state);
    expect(engine.rebuild()).toHaveLength(5); // first load: every formula is new
    expect(engine.rebuild()).toEqual([]);
    const keys = (ks: { sheetId: string; row: number; col: number }[]) =>
      ks.map((k) => `${k.sheetId}:${k.row},${k.col}`).sort();
    // B1 and Other!A1 change; C1 (same error), D1 (still 5) and Other!B1 do not.
    expect(keys(engine.update([set(sheet, "A1", 2)]))).toEqual(["s1:0,1", "s2:0,0"]);
    // Errors compare by code and message.
    expect(keys(engine.update([set(sheet, "A1", 6)]))).toEqual([
      "s1:0,1",
      "s1:0,3",
      "s2:0,0",
      "s2:0,1",
    ]);
    expect(keys(engine.update([set(sheet, "A1", -1)]))).toEqual([
      "s1:0,1",
      "s1:0,2",
      "s1:0,3",
      "s2:0,0",
      "s2:0,1",
    ]);
  });
});

describe("limits", () => {
  test("a 4,096-term chain at the length limit evaluates; one character more is #VALUE!", () => {
    const at = "=" + "1+".repeat(4095) + "1";
    const refs = "=" + "A1+".repeat(2047) + "A1"; // 8,192 characters
    const state = book({
      Sheet1: { A1: 2, B1: at, B2: at + "0", B3: refs, B4: "=" + "1-".repeat(4095) + "1" },
    });
    const sheet = state.sheets[0]!;
    createEngine(state).rebuild();
    expect(value(sheet, "B1")).toBe(4096);
    expect(value(sheet, "B2")).toEqual({
      error: "#VALUE!",
      message: "formula is too long (max 8192 characters)",
    });
    expect(value(sheet, "B3")).toBe(4096);
    expect(value(sheet, "B4")).toBe(1 - 4095);
  });

  test("64 levels of nesting evaluate, including operator chains at every level", () => {
    const level = "SUM(1,1=1&1+1*1^";
    const deep = (n: number) => "=" + level.repeat(n) + "1" + ")".repeat(n);
    const parens = (n: number) => "=" + "(".repeat(n) + "1+1" + ")".repeat(n);
    const state = book({ Sheet1: { A1: deep(64), A2: deep(65), A3: parens(64), A4: parens(65) } });
    const sheet = state.sheets[0]!;
    createEngine(state).rebuild();
    expect(typeof value(sheet, "A1")).toBe("number");
    expect(value(sheet, "A3")).toBe(2);
    for (const a of ["A2", "A4"])
      expect(value(sheet, a)).toEqual({
        error: "#VALUE!",
        message: "formula is nested too deeply (max 64 levels)",
      });
  });
});
