import { expect, test } from "vite-plus/test";
import { createWorkbook } from "../core/index.ts";
import { copyRange, pasteOps } from "./clipboard.ts";

function sample() {
  const wb = createWorkbook();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        ["a", 1],
        [true, "=A2+B1"],
      ],
    },
    { op: "format", range: "B2", bold: true },
  ]);
  return wb;
}

test("copyRange writes displayed values as TSV", () => {
  const wb = sample();
  const clip = copyRange(wb.activeSheet, { r1: 0, c1: 0, r2: 1, c2: 1 });
  expect(clip.text).toBe("a\t1\nTRUE\t2");
  expect(clip.cells[1]![1]!.input).toBe("=A2+B1");
});

test("internal paste shifts relative references and keeps styles", () => {
  const wb = sample();
  const clip = copyRange(wb.activeSheet, { r1: 1, c1: 1, r2: 1, c2: 1 });
  const ops = pasteOps(clip.text, clip, { r1: 3, c1: 2, r2: 3, c2: 2 }, "Sheet1");
  expect(ops).toEqual([
    { op: "clear", tab: "Sheet1", range: "C4" },
    { op: "set", tab: "Sheet1", range: "C4", values: [["=B4+C3"]] },
    { op: "format", tab: "Sheet1", range: "C4", bold: true },
  ]);
  expect(wb.apply(ops).ok).toBe(true);
});

test("cut pastes formulas unchanged", () => {
  const wb = sample();
  const clip = copyRange(wb.activeSheet, { r1: 1, c1: 1, r2: 1, c2: 1 }, true);
  const ops = pasteOps(clip.text, clip, { r1: 5, c1: 5, r2: 5, c2: 5 }, "Sheet1");
  expect(ops[1]).toMatchObject({ values: [["=A2+B1"]] });
});

test("external text is typed-converted and padded", () => {
  const ops = pasteOps("x\t1\nTRUE\n'007\t=SUM(A1)", null, { r1: 2, c1: 2, r2: 2, c2: 2 }, "S");
  expect(ops).toEqual([
    {
      op: "set",
      tab: "S",
      range: "C3",
      values: [
        ["x", 1],
        [true, null],
        ["'007", "=SUM(A1)"],
      ],
    },
  ]);
});

test("a block tiles over a selection that is a multiple of its size", () => {
  const ops = pasteOps("7", null, { r1: 0, c1: 0, r2: 1, c2: 2 }, "S");
  expect(ops[0]).toMatchObject({
    values: [
      [7, 7, 7],
      [7, 7, 7],
    ],
  });
  expect(pasteOps("1\t2", null, { r1: 0, c1: 0, r2: 2, c2: 2 }, "S")[0]).toMatchObject({
    values: [[1, 2]],
  });
  expect(pasteOps("", null, { r1: 0, c1: 0, r2: 0, c2: 0 }, "S")).toEqual([]);
});
