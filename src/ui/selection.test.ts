import { describe, expect, test } from "vite-plus/test";
import { createWorkbook } from "../core/index.ts";
import {
  addrText,
  canPointRef,
  colAt,
  columnHasTags,
  columnTags,
  closeParens,
  completeFn,
  completeTag,
  displayBounds,
  displaySpan,
  fnSuggestions,
  fnToken,
  keyAction,
  moveSel,
  nearestShown,
  runs,
  selBounds,
  selRange,
  selRanges,
  selRows,
  selectionStats,
  single,
  tagSuggestions,
  tagToken,
  toDisplay,
  toStored,
  type View,
} from "./selection.ts";

const plain: View = { rows: 100, cols: 26, order: null };
const filtered: View = { rows: 100, cols: 26, order: [0, 3, 7, 9] };
const k = (
  key: string,
  mods: Partial<Record<"shiftKey" | "ctrlKey" | "metaKey" | "altKey", boolean>> = {},
) =>
  keyAction({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods }, 10);

describe("view mapping", () => {
  test("identity and filtered orders", () => {
    expect(toDisplay(plain, 5)).toBe(5);
    expect(toDisplay(plain, 100)).toBe(-1);
    expect(toStored(plain, 5)).toBe(5);
    expect(toDisplay(filtered, 7)).toBe(2);
    expect(toDisplay(filtered, 4)).toBe(-1);
    expect(toStored(filtered, 3)).toBe(9);
    expect(toStored(filtered, 4)).toBe(-1);
  });

  test("colAt finds the column under an x offset", () => {
    const lefts = [0, 100, 150, 300];
    expect(colAt(lefts, 0)).toBe(0);
    expect(colAt(lefts, 99)).toBe(0);
    expect(colAt(lefts, 100)).toBe(1);
    expect(colAt(lefts, 299)).toBe(2);
    expect(colAt(lefts, 5000)).toBe(2);
    expect(colAt(lefts, -10)).toBe(0);
  });
});

describe("selection ranges", () => {
  test("cells, columns, rows and all", () => {
    expect(selRange(single(1, 1), plain)).toBe("B2");
    expect(selRange({ anchor: { row: 3, col: 2 }, focus: { row: 1, col: 1 } }, plain)).toBe(
      "B2:C4",
    );
    const cols = { anchor: { row: 0, col: 3 }, focus: { row: 0, col: 1 }, mode: "cols" as const };
    expect(selRange(cols, plain)).toBe("B:D");
    expect(selBounds(cols, plain)).toEqual({ r1: 0, r2: 99, c1: 1, c2: 3 });
    expect(
      selRange({ anchor: { row: 4, col: 0 }, focus: { row: 2, col: 0 }, mode: "rows" }, plain),
    ).toBe("3:5");
    expect(selRange({ ...single(4, 4), mode: "all" }, plain)).toBe("A:Z");
  });

  test("display bounds follow the visible order", () => {
    const s = { anchor: { row: 3, col: 0 }, focus: { row: 9, col: 1 } };
    expect(displayBounds(s, filtered)).toEqual({ r1: 1, r2: 3, c1: 0, c2: 1 });
    expect(displayBounds(single(4, 0), filtered)).toBeNull();
    expect(displayBounds({ ...single(0, 2), mode: "cols" }, filtered)).toEqual({
      r1: 0,
      r2: 3,
      c1: 2,
      c2: 2,
    });
  });
});

describe("moving", () => {
  test("moves, clamps and extends", () => {
    expect(moveSel(single(0, 0), plain, 1, 0, false)).toEqual(single(1, 0));
    expect(moveSel(single(0, 0), plain, -1, -1, false)).toEqual(single(0, 0));
    expect(moveSel(single(5, 5), plain, Infinity, 0, false)).toEqual(single(99, 5));
    const ext = moveSel(moveSel(single(1, 1), plain, 1, 0, true), plain, 0, 1, true);
    expect(ext).toEqual({ anchor: { row: 1, col: 1 }, focus: { row: 2, col: 2 } });
  });

  test("moves over visible rows only", () => {
    expect(moveSel(single(3, 0), filtered, 1, 0, false)).toEqual(single(7, 0));
    expect(moveSel(single(9, 0), filtered, -2, 0, false)).toEqual(single(3, 0));
    // A filtered-out anchor starts from the top.
    expect(moveSel(single(5, 0), filtered, 1, 0, false)).toEqual(single(3, 0));
  });

  test("extending a column selection keeps the mode", () => {
    const s = moveSel({ ...single(0, 1), mode: "cols" }, plain, 0, 1, true);
    expect(s.mode).toBe("cols");
    expect(moveSel({ ...single(0, 1), mode: "all" }, plain, 0, 1, true).mode).toBeUndefined();
  });
});

describe("keyAction", () => {
  test("navigation keys", () => {
    expect(k("ArrowDown")).toEqual({ t: "move", dr: 1, dc: 0, extend: false });
    expect(k("ArrowLeft", { shiftKey: true })).toEqual({ t: "move", dr: 0, dc: -1, extend: true });
    expect(k("ArrowUp", { ctrlKey: true })).toMatchObject({ dr: -Infinity });
    expect(k("Tab")).toEqual({ t: "move", dr: 0, dc: 1, extend: false });
    expect(k("Tab", { shiftKey: true })).toEqual({ t: "move", dr: 0, dc: -1, extend: false });
    expect(k("Enter")).toEqual({ t: "move", dr: 1, dc: 0, extend: false });
    expect(k("Enter", { shiftKey: true })).toEqual({ t: "move", dr: -1, dc: 0, extend: false });
    expect(k("PageDown")).toMatchObject({ dr: 10 });
    expect(k("Home", { ctrlKey: true })).toMatchObject({ dr: -Infinity, dc: -Infinity });
  });

  test("editing and commands", () => {
    expect(k("F2")).toEqual({ t: "edit" });
    expect(k("x")).toEqual({ t: "edit", text: "x" });
    expect(k("=")).toEqual({ t: "edit", text: "=" });
    expect(k("Delete")).toEqual({ t: "clear" });
    expect(k("Backspace")).toEqual({ t: "clear" });
    expect(k("z", { ctrlKey: true })).toEqual({ t: "undo" });
    expect(k("Z", { metaKey: true, shiftKey: true })).toEqual({ t: "redo" });
    expect(k("y", { ctrlKey: true })).toEqual({ t: "redo" });
    for (const [key, t] of [
      ["b", "bold"],
      ["i", "italic"],
      ["a", "all"],
      ["c", "copy"],
      ["x", "cut"],
      ["v", "paste"],
      ["d", "filldown"],
      ["r", "fillright"],
    ])
      expect(k(key!, { metaKey: true })).toEqual({ t });
    expect(k("q", { ctrlKey: true })).toBeNull();
    expect(k("Shift", { shiftKey: true })).toBeNull();
    expect(k("x", { altKey: true })).toBeNull();
  });
});

test("canPointRef accepts positions after operators", () => {
  expect(canPointRef("=", 1)).toBe(true);
  expect(canPointRef("=SUM(", 5)).toBe(true);
  expect(canPointRef("=A1+ ", 5)).toBe(true);
  expect(canPointRef("=A1", 3)).toBe(false);
  expect(canPointRef("abc", 3)).toBe(false);
});

describe("tags", () => {
  test("column tags and suggestions", () => {
    const wb = createWorkbook();
    wb.apply([
      {
        op: "set",
        range: "C1",
        values: [
          ["Status"],
          [{ tags: ["paid"] }],
          [{ tags: ["Open", "urgent"] }],
          [{ tags: ["open"] }],
        ],
      },
    ]);
    const s = wb.activeSheet;
    expect(columnTags(s, 2)).toEqual(["paid", "Open", "urgent"]);
    expect(columnHasTags(s, 2)).toBe(true);
    expect(columnHasTags(s, 0)).toBe(false);
    const all = columnTags(s, 2);
    expect(tagSuggestions("", 0, all)).toEqual(all);
    expect(tagSuggestions("u", 1, all)).toEqual(["urgent"]);
    expect(tagSuggestions("paid, ", 6, all)).toEqual(["Open", "urgent"]);
    expect(tagSuggestions("paid", 4, all)).toEqual([]);
  });

  test("token and completion", () => {
    expect(tagToken("paid, ur", 8)).toEqual({ start: 5, end: 8, token: "ur" });
    expect(completeTag("paid, ur", 8, "urgent")).toEqual({ text: "paid, urgent, ", caret: 14 });
    expect(completeTag("u", 1, "urgent")).toEqual({ text: "urgent, ", caret: 8 });
    expect(completeTag("p, x", 1, "paid")).toEqual({ text: "paid, x", caret: 4 });
  });
});

describe("display-row selections", () => {
  test("selRanges: one range per run of shown stored rows; plain views keep one range", () => {
    const s = { anchor: { row: 0, col: 1 }, focus: { row: 9, col: 2 } };
    expect(selRanges(s, filtered)).toEqual(["B1:C1", "B4:C4", "B8:C8", "B10:C10"]);
    expect(selRanges(s, plain)).toEqual(["B1:C10"]);
    const sorted: View = { rows: 6, cols: 3, order: [0, 5, 2, 3, 1, 4] };
    // Display rows 1..3 hold stored 5, 2, 3: runs 3:4 and 6.
    expect(selRanges({ anchor: { row: 5, col: 0 }, focus: { row: 3, col: 0 } }, sorted)).toEqual([
      "A3:A4",
      "A6",
    ]);
    expect(selRanges({ ...single(0, 0), mode: "cols" }, filtered)).toEqual([
      "A1",
      "A4",
      "A8",
      "A10",
    ]);
    expect(selRows({ anchor: { row: 5, col: 0 }, focus: { row: 3, col: 0 } }, sorted)).toEqual([
      5, 2, 3,
    ]);
    expect(runs([5, 2, 3], 0, 1)).toEqual([
      { r1: 2, r2: 3, c1: 0, c2: 1 },
      { r1: 5, r2: 5, c1: 0, c2: 1 },
    ]);
  });
});

describe("hidden rows in filtered and sorted views", () => {
  const sorted: View = { rows: 100, cols: 26, order: [0, 3, 4, 2, 7, 6] };
  test("nearestShown: the row, else the next displayed below, else above", () => {
    expect(nearestShown(filtered, 3)).toBe(3);
    expect(nearestShown(filtered, 4)).toBe(7);
    expect(nearestShown(filtered, 50)).toBe(9);
    expect(nearestShown(sorted, 5)).toBe(6);
    expect(nearestShown(plain, 500)).toBe(99);
  });
  test("displaySpan: min..max display positions of the displayed rows in a range", () => {
    expect(displaySpan(sorted, 2, 3)).toEqual([1, 3]);
    expect(displaySpan(filtered, 1, 2)).toBeNull();
    expect(displaySpan(filtered, 2, 8)).toEqual([1, 2]);
    expect(displaySpan(plain, 5, 1e6)).toEqual([5, 99]);
  });
  test("addrText: one stored run as a range, else active cell and size", () => {
    const s = (r1: number, r2: number, c2 = 1) => ({
      anchor: { row: r1, col: 0 },
      focus: { row: r2, col: c2 },
    });
    expect(addrText(s(3, 6), sorted)).toBe("A4 (5R × 2C)");
    expect(addrText(s(3, 7), sorted)).toBe("A4 (4R × 2C)");
    expect(addrText(s(3, 2), sorted)).toBe("A3:B5");
    expect(addrText(s(3, 3, 0), sorted)).toBe("A4");
    expect(addrText({ ...s(3, 4), mode: "rows" }, sorted)).toBe("4:5");
    expect(addrText(s(3, 6), plain)).toBe("A4:B7");
  });
});

describe("function autocomplete helpers", () => {
  test("fnToken finds a name being typed in function position", () => {
    expect(fnToken("=", 1)).toEqual({ start: 1, token: "" });
    expect(fnToken("=su", 3)).toEqual({ start: 1, token: "su" });
    expect(fnToken("=A1+ro", 6)).toEqual({ start: 4, token: "ro" });
    expect(fnToken("=IF(A1, co", 10)).toEqual({ start: 8, token: "co" });
    expect(fnToken("su", 2)).toBeNull(); // not a formula
    expect(fnToken("=A1", 3)).toBeNull(); // a reference
    expect(fnToken("=SUM(", 5)).toBeNull(); // nothing typed after "("
    expect(fnToken('="su', 4)).toBeNull(); // inside a string
    expect(fnToken('="a"&su', 7)).toEqual({ start: 5, token: "su" });
    expect(fnToken("='My Tab'!A1+su", 15)).toEqual({ start: 13, token: "su" });
    expect(fnToken("='My su", 7)).toBeNull(); // inside a quoted sheet name
    expect(fnToken("=Tab!su", 7)).toBeNull(); // after a sheet prefix
    expect(fnToken("=su(", 3)).toBeNull(); // already followed by "("
  });

  test("fnSuggestions matches by prefix, case-insensitively", () => {
    expect(fnSuggestions("=av", 3)).toEqual(["AVERAGE", "AVERAGEIF", "AVG"]);
    expect(fnSuggestions("=zz", 3)).toEqual([]);
    expect(fnSuggestions("=", 1)).toContain("SUM");
  });

  test("completeFn replaces the token with NAME(", () => {
    expect(completeFn("=su", 3, "SUM")).toEqual({ text: "=SUM(", caret: 5 });
    expect(completeFn("=A1+ro+2", 6, "ROUND")).toEqual({ text: "=A1+ROUND(+2", caret: 10 });
  });
});

test("closeParens appends missing closing parentheses of a formula", () => {
  expect(closeParens("=SUM(A1:A3")).toBe("=SUM(A1:A3)");
  expect(closeParens("=ROUND(AVG(A1:A3")).toBe("=ROUND(AVG(A1:A3))");
  expect(closeParens('=CONCAT("(",A1')).toBe('=CONCAT("(",A1)');
  expect(closeParens("=SUM(A1)")).toBe("=SUM(A1)");
  expect(closeParens("(text")).toBe("(text");
  expect(closeParens('=CONCAT("(')).toBe('=CONCAT("('); // open string: leave as typed
});

describe("selectionStats", () => {
  const wb = createWorkbook();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        ["Item", "Cost"],
        ["Rent", 1200],
        ["Food", 450],
        ["Misc", "n/a"],
        ["Total", "=SUM(B2:B3)"],
      ],
    },
  ]);
  const sheet = () => wb.activeSheet;
  const view = () => ({ rows: 1000, cols: 26, order: wb.visibleRows() });
  const sel = (a: [number, number], f: [number, number], mode?: "cols" | "rows") => ({
    anchor: { row: a[0], col: a[1] },
    focus: { row: f[0], col: f[1] },
    ...(mode ? { mode } : {}),
  });

  test("null for a single cell", () => {
    expect(selectionStats(sheet(), sel([1, 1], [1, 1]), view())).toBeNull();
  });

  test("sums numbers and formula results; text counts but does not add", () => {
    expect(selectionStats(sheet(), sel([1, 1], [4, 1]), view())).toEqual({
      count: 4,
      nums: 3,
      sum: 3300,
    });
  });

  test("whole columns and rows", () => {
    expect(selectionStats(sheet(), sel([0, 1], [0, 1], "cols"), view())).toEqual({
      count: 5,
      nums: 3,
      sum: 3300,
    });
    expect(selectionStats(sheet(), sel([1, 0], [2, 0], "rows"), view())).toEqual({
      count: 4,
      nums: 2,
      sum: 1650,
    });
  });

  test("only displayed rows count in a filtered view", () => {
    wb.apply([{ op: "filter", column: "A", equals: "Food" }]);
    expect(selectionStats(sheet(), sel([0, 1], [0, 1], "cols"), view())).toEqual({
      count: 2,
      nums: 1,
      sum: 450,
    });
    wb.apply([{ op: "clearFilter" }]);
  });
});
