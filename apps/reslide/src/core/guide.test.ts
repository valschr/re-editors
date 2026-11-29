import { expect, test } from "vite-plus/test";
import { createDeck } from "./deck.ts";
import { AGENT_GUIDE } from "./guide.ts";
import { OP_NAMES, validateOps } from "./ops.ts";
import { opsSchema, opsToolSchema } from "./schema.ts";

/**
 * Conservative token estimate for BPE tokenizers, copied from resheet's
 * guide.test.ts (calibrated there with tiktoken: never below the real count).
 */
export function estimateTokens(text: string): number {
  let n = 0;
  for (const [m] of text.matchAll(/[A-Z]{2,}(?![a-z])|[A-Za-z][a-z]*|\d+|[^\sA-Za-z\d]+/g))
    n += Math.ceil(m.length / (/^(\d|[A-Z]{2})/.test(m) ? 3 : /^[A-Za-z]/.test(m) ? 8 : 1.5));
  return n;
}

test("guide is under 400 tokens and mentions every op", () => {
  expect(estimateTokens(AGENT_GUIDE)).toBeLessThanOrEqual(400);
  for (const op of OP_NAMES) expect(AGENT_GUIDE).toMatch(new RegExp(`\\b${op}\\b`));
});

test("guide covers the gotchas agents hit", () => {
  for (const s of [
    "1920x1080",
    "1-based",
    "prefer ids",
    "role as element id",
    "2 spaces indent",
    "warnings",
    "read(slide)",
  ])
    expect(AGENT_GUIDE).toContain(s);
});

test("guide example is a valid batch that applies", () => {
  const example = AGENT_GUIDE.slice(AGENT_GUIDE.lastIndexOf("\n[") + 1);
  const ops = JSON.parse(example);
  expect(validateOps(ops)).toEqual([]);
  const res = createDeck().apply(ops);
  expect(res.ok && res.warnings).toEqual([]);
});

test("schema lists every op with additionalProperties off", () => {
  const items = opsSchema.items.oneOf;
  expect(items.map((i) => i.properties.op.const).sort()).toEqual([...OP_NAMES].sort());
  for (const i of items) expect(i.additionalProperties).toBe(false);
  expect(opsToolSchema.required).toEqual(["ops"]);
  expect(JSON.parse(JSON.stringify(opsSchema))).toEqual(opsSchema);
});

test("schema fields match the fields apply accepts", () => {
  // Every schema property must be accepted by validateOps (no unknown-field errors).
  for (const item of opsSchema.items.oneOf)
    for (const field of Object.keys(item.properties)) {
      if (field === "op") continue;
      const errs = validateOps([{ op: item.properties.op.const, [field]: "x" }]);
      expect(
        errs.some((e) => e.message.includes(`unknown field "${field}"`)),
        `${item.properties.op.const}.${field}`,
      ).toBe(false);
    }
});
