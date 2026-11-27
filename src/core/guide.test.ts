import { expect, test } from "vite-plus/test";
import { AGENT_GUIDE } from "./guide.ts";
import { TAG_COLORS } from "./model.ts";
import { validateOps } from "./ops.ts";

/**
 * Conservative token estimate for BPE tokenizers (GPT cl100k/o200k style;
 * Claude's is similar in kind). Text splits into pieces, each costing:
 * - an ALL-CAPS run or a digit run: 1 token per 3 characters (vocabularies
 *   split these: COUNTTAG, 2026);
 * - a word (camelCase splits into words: insertRows = insert + Rows):
 *   1 token per 8 letters, at least 1;
 * - a run of other non-space characters: 1 token per 1.5 characters (JSON
 *   punctuation such as `":"` merges in real tokenizers, so this over-counts).
 * Whitespace is free (BPE attaches it to the next piece).
 * Calibrated with tiktoken on every .md and .ts file in this repo: the estimate
 * never fell below the cl100k_base or o200k_base count (ratio 1.00 to 1.47).
 * On this guide it is about 10% above the real count.
 */
export function estimateTokens(text: string): number {
  let n = 0;
  for (const [m] of text.matchAll(/[A-Z]{2,}(?![a-z])|[A-Za-z][a-z]*|\d+|[^\sA-Za-z\d]+/g))
    n += Math.ceil(m.length / (/^(\d|[A-Z]{2})/.test(m) ? 3 : /^[A-Za-z]/.test(m) ? 8 : 1.5));
  return n;
}

test("token estimator over-counts known samples", () => {
  // Real counts (cl100k and o200k agree): 3, 10, 5, 4.
  expect(estimateTokens("hello world.")).toBe(3);
  expect(estimateTokens('{"op":"set","range":"A1"}')).toBe(15);
  expect(estimateTokens("SUBSTITUTE 2026")).toBe(6);
  expect(estimateTokens("insertRows/deleteRows")).toBe(5);
});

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
  "freeze",
];

test("guide is short and mentions every op", () => {
  expect(AGENT_GUIDE.length).toBeLessThanOrEqual(1450);
  expect(estimateTokens(AGENT_GUIDE)).toBeLessThanOrEqual(400);
  for (const op of OPS) expect(AGENT_GUIDE).toMatch(new RegExp(`\\b${op}\\b`));
  for (const word of ["Budget!A1", "'My Sheet'!A1", "HASTAG", "COUNTTAG", "tags", "Row 1"])
    expect(AGENT_GUIDE).toContain(word);
});

test("guide covers the gotchas agents hit", () => {
  for (const s of [
    "addTab makes the new tab active", // later ops without "tab" go there
    "quote names with spaces",
    "=DATE(y,m,d)",
    "totals too",
    "index?(0=first)",
    "in(array)",
    "col(letter)",
    "(no commas)",
    "snapshot",
  ])
    expect(AGENT_GUIDE).toContain(s);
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
