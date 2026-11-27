import { expect, test } from "vite-plus/test";
import { AGENT_GUIDE } from "./guide.ts";
import { TAG_COLORS } from "./model.ts";
import { validateOps } from "./ops.ts";

const OPS = [
  "set",
  "clear",
  "format",
  "insertRows",
  "deleteRows",
  "insertCols",
  "deleteCols",
  "setColWidth",
  "addTab",
  "renameTab",
  "deleteTab",
  "moveTab",
  "filter",
  "clearFilter",
  "sort",
  "setTagColor",
];

test("guide is short and mentions every op", () => {
  expect(AGENT_GUIDE.length).toBeLessThanOrEqual(1300);
  for (const op of OPS) expect(AGENT_GUIDE).toMatch(new RegExp(`\\b${op}\\b`));
  for (const word of ["Budget!A1", "'My Sheet'!A1", "HASTAG", "COUNTTAG", "tags", "Row 1"])
    expect(AGENT_GUIDE).toContain(word);
});

test("guide says how to remove a sort and lists every tag color", () => {
  expect(AGENT_GUIDE).toContain('"column":null removes it');
  expect(validateOps([{ op: "sort", column: null }])).toEqual([]);
  for (const color of TAG_COLORS) expect(AGENT_GUIDE).toMatch(new RegExp(`\\b${color}\\b`));
});

test("guide example is valid JSON ops", () => {
  const example = AGENT_GUIDE.slice(AGENT_GUIDE.lastIndexOf("\n[") + 1);
  const ops = JSON.parse(example) as { op: string }[];
  expect(ops.every((o) => OPS.includes(o.op))).toBe(true);
});
