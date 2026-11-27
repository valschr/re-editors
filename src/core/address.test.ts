import { describe, expect, test } from "vite-plus/test";
import {
  colToIndex,
  formatRange,
  indexToCol,
  parseCellAddress,
  parseRange,
  quoteSheetName,
  splitSheet,
  toBounds,
} from "./address.ts";

describe("columns", () => {
  test.each([
    ["A", 0],
    ["Z", 25],
    ["AA", 26],
    ["AZ", 51],
    ["BA", 52],
    ["XFD", 16383],
  ])("%s <-> %i", (letters, index) => {
    expect(colToIndex(letters)).toBe(index);
    expect(indexToCol(index)).toBe(letters);
  });
  test("invalid", () => {
    expect(colToIndex("")).toBe(-1);
    expect(colToIndex("A1")).toBe(-1);
    expect(colToIndex("XFE")).toBe(-1);
  });
});

describe("cells", () => {
  test("parse", () => {
    expect(parseCellAddress("B2")).toEqual({ row: 1, col: 1 });
    expect(parseCellAddress("$c$10")).toEqual({ row: 9, col: 2 });
    expect(parseCellAddress("A0")).toBeNull();
    expect(parseCellAddress("1A")).toBeNull();
  });
});

describe("ranges", () => {
  test("single and block", () => {
    expect(parseRange("B2")).toEqual({ start: { row: 1, col: 1 }, end: { row: 1, col: 1 } });
    expect(parseRange("C3:A1")).toEqual({ start: { row: 0, col: 0 }, end: { row: 2, col: 2 } });
  });
  test("sheet prefixes", () => {
    expect(parseRange("Budget!B4")?.sheet).toBe("Budget");
    expect(parseRange("'My Sheet'!A1:B2")?.sheet).toBe("My Sheet");
    expect(parseRange("'It''s'!A1")?.sheet).toBe("It's");
    expect(splitSheet("'bad!A1")).toBeNull();
  });
  test("whole columns and rows", () => {
    const cols = parseRange("A:C")!;
    expect(cols.wholeCols).toBe(true);
    expect(toBounds(cols, 100, 26)).toEqual({ r1: 0, c1: 0, r2: 99, c2: 2 });
    const rows = parseRange("2:3")!;
    expect(rows.wholeRows).toBe(true);
    expect(toBounds(rows, 100, 26)).toEqual({ r1: 1, c1: 0, r2: 2, c2: 25 });
  });
  test("invalid", () => {
    for (const bad of ["", "A1:B2:C3", "A:1", "Sheet!", "!A1", "A1:"])
      expect(parseRange(bad)).toBeNull();
  });
  test("format round trip", () => {
    for (const t of ["B2", "A1:C10", "A:C", "2:5", "Budget!B4", "'My Sheet'!A1:B2"])
      expect(formatRange(parseRange(t)!)).toBe(t);
  });
  test("quoting", () => {
    expect(quoteSheetName("Budget")).toBe("Budget");
    expect(quoteSheetName("My Sheet")).toBe("'My Sheet'");
    expect(quoteSheetName("Q1")).toBe("'Q1'");
    expect(quoteSheetName("It's")).toBe("'It''s'");
  });
});
