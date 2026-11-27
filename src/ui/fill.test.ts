import { describe, expect, test } from "vite-plus/test";
import { createWorkbook, type Op } from "../core/index.ts";
import { fillOps, series } from "./fill.ts";

const vals = (s: [unknown, number][]) => s.map((x) => x[0]);

describe("series", () => {
  test("numbers with a constant step continue, forwards and backwards", () => {
    expect(vals(series([1, 2], 3, false))).toEqual([3, 4, 5]);
    expect(vals(series([10, 8, 6], 2, false))).toEqual([4, 2]);
    expect(vals(series([1, 2], 3, true))).toEqual([0, -1, -2]);
    expect(vals(series([0.1, 0.2], 2, false))).toEqual([0.3, 0.4]);
  });

  test("a single number or an irregular sequence repeats", () => {
    expect(vals(series([5], 3, false))).toEqual([5, 5, 5]);
    expect(vals(series([1, 2, 4], 4, false))).toEqual([1, 2, 4, 1]);
    expect(series([1, 2, 4], 2, true)).toEqual([
      [4, 2],
      [2, 1],
    ]);
  });

  test("text ending in a number", () => {
    expect(vals(series(["Item 1", "Item 2"], 2, false))).toEqual(["Item 3", "Item 4"]);
    expect(vals(series(["Q4", "Q2"], 3, false))).toEqual(["Q0", "Q2", "Q4"]);
    expect(vals(series(["v08", "v09"], 2, false))).toEqual(["v10", "v11"]);
    expect(vals(series(["Item 1"], 2, false))).toEqual(["Item 1", "Item 1"]);
    // Different prefixes: plain repeat.
    expect(vals(series(["A1", "B2"], 2, false))).toEqual(["A1", "B2"]);
  });

  test("text, booleans, tags and blanks repeat cyclically", () => {
    const tags = { tags: ["x"] };
    const out = vals(series(["a", true, null, tags], 5, false));
    expect(out).toEqual(["a", true, null, { tags: ["x"] }, "a"]);
    expect(out[3]).not.toBe(tags);
  });
});

function sheet(seed: Op[]) {
  const wb = createWorkbook();
  expect(wb.apply(seed).ok).toBe(true);
  return { wb, s: wb.activeSheet };
}

describe("fillOps", () => {
  test("fills down: series, copies, shifted formulas with absolute parts kept", () => {
    const { wb, s } = sheet([
      { op: "set", range: "A1", values: [[1, "x", "=A1*$A$1+B$1"]] },
      { op: "set", range: "A2", values: [[2, "y", null]] },
    ]);
    // Source A1:C2 (k=2), target rows 3-4.
    const ops = fillOps(s, s.name, [0, 1, 2, 3], 0, 2, "down", 2);
    expect(wb.apply(ops).ok).toBe(true);
    expect(wb.read("A3:C4").inputs).toEqual([
      [3, "x", "=A3*$A$1+B$1"],
      [4, "y", null],
    ]);
  });

  test("fills up and left", () => {
    const { wb, s } = sheet([{ op: "set", range: "C5", values: [[5], [6]] }]);
    expect(wb.apply(fillOps(s, s.name, [2, 3, 4, 5], 2, 2, "up", 2)).ok).toBe(true);
    expect(wb.read("C3:C4").inputs).toEqual([[3], [4]]);
    expect(wb.apply([{ op: "set", range: "E1", values: [["=F1", "=G1"]] }]).ok).toBe(true);
    expect(wb.apply(fillOps(s, s.name, [0], 2, 5, "left", 2)).ok).toBe(true);
    expect(wb.read("C1:D1").inputs).toEqual([["=D1", "=E1"]]);
  });

  test("fills right with a step per row", () => {
    const { wb, s } = sheet([
      {
        op: "set",
        range: "A1",
        values: [
          [1, 3],
          ["Day 1", "Day 2"],
        ],
      },
    ]);
    expect(wb.apply(fillOps(s, s.name, [0, 1], 0, 3, "right", 2)).ok).toBe(true);
    expect(wb.read("C1:D2").inputs).toEqual([
      [5, 7],
      ["Day 3", "Day 4"],
    ]);
  });

  test("copies styles and number formats; dates continue as numbers", () => {
    const { wb, s } = sheet([
      { op: "set", range: "A1", values: [[46000], [46001]] },
      { op: "format", range: "A1:A2", numberFormat: "date", bold: true },
      { op: "set", range: "A3", values: [["old"]] },
      { op: "format", range: "A3", italic: true },
    ]);
    expect(wb.apply(fillOps(s, s.name, [0, 1, 2, 3], 0, 0, "down", 2)).ok).toBe(true);
    expect(wb.read("A3:A4").inputs).toEqual([[46002], [46003]]);
    for (const r of [2, 3])
      expect(s.rows.get(r)!.get(0)!.style).toEqual({ bold: true, numFmt: { kind: "date" } });
  });

  test("a plain source removes target styles", () => {
    const { wb, s } = sheet([
      { op: "set", range: "A1", values: [["a"], ["b"]] },
      { op: "format", range: "A2", bold: true },
    ]);
    expect(wb.apply(fillOps(s, s.name, [0, 1], 0, 0, "down", 1)).ok).toBe(true);
    expect(s.rows.get(1)!.get(0)).toEqual({ input: "a" });
  });

  test("filtered rows: only the given rows fill, formulas shift by stored offset", () => {
    const { wb, s } = sheet([
      {
        op: "set",
        range: "A1",
        values: [
          [1, "=A1"],
          [9, null],
          [2, null],
          [9, null],
          [3, null],
        ],
      },
    ]);
    // Rows 1, 3, 5 shown (stored 0, 2, 4); source is the first.
    const ops = fillOps(s, s.name, [0, 2, 4], 0, 1, "down", 1);
    expect(ops.filter((o) => o.op === "set")).toHaveLength(2);
    expect(wb.apply(ops).ok).toBe(true);
    expect(wb.read("A1:B5").inputs).toEqual([
      [1, "=A1"],
      [9, null],
      [1, "=A3"],
      [9, null],
      [1, "=A5"],
    ]);
  });

  test("display order: a series follows the displayed order", () => {
    const { wb, s } = sheet([{ op: "set", range: "A4", values: [[1], [2]] }]);
    // Sorted view showing stored rows 3, 4, then 1, 0.
    expect(wb.apply(fillOps(s, s.name, [3, 4, 1, 0], 0, 0, "down", 2)).ok).toBe(true);
    expect(wb.read("A1:A2").inputs).toEqual([[4], [3]]);
  });

  test("nothing to fill", () => {
    const { s } = sheet([{ op: "set", range: "A1", values: [[1]] }]);
    expect(fillOps(s, s.name, [0], 0, 0, "down", 1)).toEqual([]);
  });
});
