import { describe, expect, test } from "vite-plus/test";
import { computeVisibleRows, matchesFilter } from "./filter.ts";
import { type Cell, type CellInput, type Filter, createSheet, putCell } from "./model.ts";

function sheetOf(col: CellInput[], rowCount = col.length + 1) {
  const s = createSheet("s1", "S");
  s.rowCount = rowCount;
  putCell(s, 0, 0, { input: "Header" });
  col.forEach((v, i) => {
    if (v !== null) putCell(s, i + 1, 0, { input: v });
  });
  return s;
}
const f = (kind: Filter["kind"], value: Filter["value"]): Filter => ({ col: 0, kind, value });
const c = (input: Exclude<CellInput, null>, value?: Cell["value"]): Cell =>
  value === undefined ? { input } : { input, value };

describe("matchesFilter", () => {
  test("empty cells fail every filter", () => {
    for (const kind of ["equals", "contains", "gt", "lt", "hasTag"] as const)
      expect(matchesFilter(undefined, f(kind, kind === "gt" || kind === "lt" ? 0 : ""))).toBe(
        false,
      );
    expect(matchesFilter(c("=A1", null), f("contains", ""))).toBe(false);
    expect(matchesFilter(undefined, f("in", [""]))).toBe(false);
  });
  test("equals", () => {
    expect(matchesFilter(c(5), f("equals", 5))).toBe(true);
    expect(matchesFilter(c("5"), f("equals", 5))).toBe(false);
    expect(matchesFilter(c("Paris"), f("equals", "paris"))).toBe(true);
    expect(matchesFilter(c("Paris"), f("equals", "par"))).toBe(false);
    expect(matchesFilter(c(true), f("equals", true))).toBe(true);
    expect(matchesFilter(c("TRUE"), f("equals", true))).toBe(false);
    expect(matchesFilter(c("'=x"), f("equals", "=X"))).toBe(true);
    expect(matchesFilter(c("=A1*2", 10), f("equals", 10))).toBe(true);
  });
  test("contains uses displayed text", () => {
    expect(matchesFilter(c("Hello World"), f("contains", "WORLD"))).toBe(true);
    expect(matchesFilter(c(1.5), f("contains", ".5"))).toBe(true);
    expect(matchesFilter(c({ tags: ["paid", "urgent"] }), f("contains", "d, u"))).toBe(true);
    expect(matchesFilter(c("abc"), f("contains", "x"))).toBe(false);
  });
  test("gt / lt numbers only", () => {
    expect(matchesFilter(c(5), f("gt", 4))).toBe(true);
    expect(matchesFilter(c(5), f("gt", 5))).toBe(false);
    expect(matchesFilter(c("9"), f("gt", 4))).toBe(false);
    expect(matchesFilter(c(3), f("lt", 4))).toBe(true);
    expect(matchesFilter(c("=1/0", { error: "#DIV/0!" }), f("lt", 4))).toBe(false);
  });
  test("hasTag", () => {
    expect(matchesFilter(c({ tags: ["Open", "x"] }), f("hasTag", "open"))).toBe(true);
    expect(matchesFilter(c({ tags: ["opened"] }), f("hasTag", "open"))).toBe(false);
    expect(matchesFilter(c("open"), f("hasTag", "open"))).toBe(false);
  });
  test("in", () => {
    expect(matchesFilter(c("b"), f("in", ["a", "B"]))).toBe(true);
    expect(matchesFilter(c(2), f("in", [1, 2]))).toBe(true);
    expect(matchesFilter(c(3), f("in", [1, 2]))).toBe(false);
  });
});

describe("computeVisibleRows", () => {
  test("null without filters or sort", () => {
    expect(computeVisibleRows(sheetOf([1, 2]))).toBeNull();
  });
  test("filter keeps header and skips empty rows", () => {
    const s = sheetOf([5, 1, null, 7, "x"], 10);
    s.filters = [f("gt", 2)];
    expect(computeVisibleRows(s)).toEqual([0, 1, 4]);
  });
  test("header is exempt even when it would fail", () => {
    const s = sheetOf([3]);
    s.filters = [f("equals", 3)];
    expect(computeVisibleRows(s)).toEqual([0, 1]);
  });
  test("multiple filters combine with AND", () => {
    const s = sheetOf([1, 2, 3]);
    putCell(s, 1, 1, { input: "a" });
    putCell(s, 2, 1, { input: "b" });
    putCell(s, 3, 1, { input: "a" });
    s.filters = [f("gt", 1), { col: 1, kind: "equals", value: "A" }];
    expect(computeVisibleRows(s)).toEqual([0, 3]);
  });
  test("sort: numbers < text < booleans, blanks and errors last, stable", () => {
    const s = sheetOf(["b", true, 10, null, "A", 2, false, "a"], 9);
    putCell(s, 4, 0, { input: "=1/0", value: { error: "#DIV/0!" } });
    s.sort = { col: 0, dir: "asc" };
    // rows: 1 b, 2 TRUE, 3 10, 4 err, 5 A, 6 2, 7 FALSE, 8 a
    expect(computeVisibleRows(s)).toEqual([0, 6, 3, 5, 8, 1, 7, 2, 4]);
    s.sort = { col: 0, dir: "desc" };
    expect(computeVisibleRows(s)).toEqual([0, 2, 7, 1, 5, 8, 3, 6, 4]);
  });
  test("sort uses formula results and includes blank rows last", () => {
    const s = sheetOf([3, null], 4);
    putCell(s, 3, 0, { input: "=A2-2", value: 1 });
    s.sort = { col: 0, dir: "asc" };
    expect(computeVisibleRows(s)).toEqual([0, 3, 1, 2]);
  });
  test("filter + sort, stored data unchanged", () => {
    const s = sheetOf([5, 1, 9, 3]);
    const before = JSON.stringify([...s.rows].map(([r, m]) => [r, [...m]]));
    s.filters = [f("gt", 2)];
    s.sort = { col: 0, dir: "desc" };
    expect(computeVisibleRows(s)).toEqual([0, 3, 1, 4]);
    expect(JSON.stringify([...s.rows].map(([r, m]) => [r, [...m]]))).toBe(before);
  });
  test("50,000 rows filter + sort", () => {
    const s = createSheet("s", "S");
    s.rowCount = 50_001;
    for (let r = 1; r <= 50_000; r++) {
      putCell(s, r, 0, { input: (r * 7919) % 50_000 });
      putCell(s, r, 1, { input: r % 3 === 0 ? "keep" : "drop" });
    }
    s.filters = [{ col: 1, kind: "equals", value: "keep" }];
    s.sort = { col: 0, dir: "asc" };
    const t = performance.now();
    const rows = computeVisibleRows(s)!;
    const ms = performance.now() - t;
    expect(rows.length).toBe(1 + 16_666);
    for (let i = 2; i < rows.length; i++)
      expect(s.rows.get(rows[i - 1]!)!.get(0)!.input <= s.rows.get(rows[i]!)!.get(0)!.input).toBe(
        true,
      );
    expect(ms).toBeLessThan(500);
  });
});
