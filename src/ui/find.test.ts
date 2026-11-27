import { describe, expect, test } from "vite-plus/test";
import { createWorkbook, type Op } from "../core/index.ts";
import { cellText, findMatches, replaceInput, replaceOps, step } from "./find.ts";
import { viewOf } from "./selection.ts";

function wb(ops: Op[]) {
  const w = createWorkbook();
  expect(w.apply(ops).ok).toBe(true);
  return w;
}

const at = (ms: { row: number; col: number }[]) => ms.map((m) => `${m.row},${m.col}`);

describe("findMatches", () => {
  const w = wb([
    {
      op: "set",
      range: "A1",
      values: [
        ["Apple", "pineapple", 5],
        ["APPLE", { tags: ["apple", "red"] }, "=A1"],
        ["banana", "'apple", "=LEN(B1)"],
      ],
    },
  ]);
  const s = w.activeSheet;
  const v = viewOf(w);

  test("case-insensitive substring by default, row-major", () => {
    expect(at(findMatches(s, v, "apple", {}))).toEqual(["0,0", "0,1", "1,0", "1,1", "1,2", "2,1"]);
  });

  test("match case and entire cell", () => {
    expect(at(findMatches(s, v, "apple", { matchCase: true }))).toEqual(["0,1", "1,1", "2,1"]);
    expect(at(findMatches(s, v, "apple", { whole: true }))).toEqual(["0,0", "1,0", "1,2", "2,1"]);
    expect(at(findMatches(s, v, "apple, red", { whole: true }))).toEqual(["1,1"]);
  });

  test("numbers match their displayed text; formulas by result or formula text", () => {
    expect(at(findMatches(s, v, "9", {}))).toEqual(["2,2"]);
    expect(at(findMatches(s, v, "LEN", {}))).toEqual([]);
    expect(at(findMatches(s, v, "len", { formulas: true }))).toEqual(["2,2"]);
    expect(cellText(s.rows.get(1)!.get(2), { formulas: true })).toBe("=A1");
    expect(findMatches(s, v, "", {})).toEqual([]);
  });

  test("regex characters are literal", () => {
    const w2 = wb([{ op: "set", range: "A1", values: [["a.b"], ["axb"], ["(x)"]] }]);
    const v2 = viewOf(w2);
    expect(at(findMatches(w2.activeSheet, v2, "a.b", {}))).toEqual(["0,0"]);
    expect(at(findMatches(w2.activeSheet, v2, "(x)", {}))).toEqual(["2,0"]);
  });

  test("filtered and sorted view: displayed rows only, in display order", () => {
    const w2 = wb([
      {
        op: "set",
        range: "A1",
        values: [
          ["Name x", "Status"],
          ["x 3", "keep"],
          ["x 1", "keep"],
          ["x 2", "drop"],
        ],
      },
      { op: "filter", column: "B", equals: "keep" },
      { op: "sort", column: "A", dir: "asc" },
    ]);
    const ms = findMatches(w2.activeSheet, viewOf(w2), "x", {});
    expect(ms).toEqual([
      { row: 0, col: 0, d: 0 },
      { row: 2, col: 0, d: 1 },
      { row: 1, col: 0, d: 2 },
    ]);
  });
});

describe("step", () => {
  const ms = [
    { row: 0, col: 1, d: 0 },
    { row: 2, col: 0, d: 2 },
    { row: 2, col: 3, d: 2 },
  ];
  test("next and previous from a position, wrapping", () => {
    expect(step(ms, 0, 0, 1)).toBe(0);
    expect(step(ms, 0, 1, 1)).toBe(1);
    expect(step(ms, 2, 3, 1)).toBe(0);
    expect(step(ms, 2, 3, -1)).toBe(1);
    expect(step(ms, 0, 1, -1)).toBe(2);
    expect(step([], 0, 0, 1)).toBe(-1);
  });
});

describe("replace", () => {
  test("text, numbers and apostrophe text are rebuilt like typed input", () => {
    expect(replaceInput("Apple pie", "apple", "Cherry", {})).toBe("Cherry pie");
    expect(replaceInput("a-a", "A", "b", {})).toBe("b-b");
    expect(replaceInput("a-a", "A", "b", { matchCase: true })).toBeUndefined();
    expect(replaceInput("x5", "x", "", {})).toBe(5);
    expect(replaceInput(15, "1", "2", {})).toBe(25);
    expect(replaceInput("'x5", "x", "", {})).toBe("'5");
    expect(replaceInput(true, "true", "false", {})).toBe(false);
    expect(replaceInput("a$&b", "$&", "$1", {})).toBe("a$1b");
    expect(replaceInput("ab", "a", "", { whole: true })).toBeUndefined();
    expect(replaceInput("ab", "ab", "", { whole: true })).toBeNull();
  });

  test("formulas only when searching formulas", () => {
    expect(replaceInput("=SUM(A1)", "A1", "B1", {})).toBeUndefined();
    expect(replaceInput("=SUM(A1)", "a1", "B1", { formulas: true })).toBe("=SUM(B1)");
  });

  test("tags are replaced per name, deduplicated", () => {
    expect(replaceInput({ tags: ["open", "paid"] }, "open", "done", {})).toEqual({
      tags: ["done", "paid"],
    });
    expect(replaceInput({ tags: ["open", "paid"] }, "open", "PAID", {})).toEqual({
      tags: ["PAID"],
    });
    expect(replaceInput({ tags: ["open"] }, "open", "", {})).toBeNull();
    expect(replaceInput({ tags: ["open"] }, "x", "y", {})).toBeUndefined();
  });

  test("replaceOps builds one set per changed cell", () => {
    const w = wb([
      {
        op: "set",
        range: "A1",
        values: [
          ["cat", "=A1"],
          ["dog", "cat"],
        ],
      },
    ]);
    const s = w.activeSheet;
    const ms = findMatches(s, viewOf(w), "cat", {});
    expect(ms).toHaveLength(3);
    const ops = replaceOps(s, ms, "cat", "cow", {});
    expect(ops).toEqual([
      { op: "set", tab: "Sheet1", range: "A1", values: [["cow"]] },
      { op: "set", tab: "Sheet1", range: "B2", values: [["cow"]] },
    ]);
  });
});
