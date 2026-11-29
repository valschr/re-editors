import { expect, test, vi } from "vite-plus/test";
import { createDoc } from "./document.ts";
import type { ChangeEvent } from "./document.ts";
import type { Op } from "./ops.ts";

const PLAN_EXAMPLE = [
  { op: "setTitle", title: "Q3 review" },
  {
    op: "insert",
    markdown:
      "# Summary\n\nRevenue grew **12%** while costs stayed flat.\n\n## Next steps\n\n- [ ] Close the hiring plan\n- [ ] Send the board deck",
  },
  { op: "replaceText", find: "flat", replace: "flat (−0.4%)" },
  {
    op: "insert",
    after: "b3",
    blocks: [{ id: "risks", type: "heading", level: 2, markdown: "Risks" }],
  },
] satisfies Op[];

test("the plan's example batch", () => {
  const doc = createDoc();
  const res = doc.apply(PLAN_EXAMPLE);
  expect(res).toEqual({
    ok: true,
    changed: ["b1", "b2", "b3", "risks", "b4", "b5"],
    inserted: ["b1", "b2", "b3", "b4", "b5", "risks"],
    deleted: [],
  });
  expect(doc.read()).toBe(
    [
      "<!-- title: Q3 review -->",
      "# Summary <!-- b1 -->",
      "Revenue grew **12%** while costs stayed flat (−0.4%). <!-- b2 -->",
      "## Next steps <!-- b3 -->",
      "## Risks <!-- risks -->",
      "- [ ] Close the hiring plan <!-- b4 -->\n- [ ] Send the board deck <!-- b5 -->",
    ].join("\n\n"),
  );
  expect(doc.outline()).toEqual([
    { id: "b1", level: 1, text: "Summary" },
    { id: "b3", level: 2, text: "Next steps" },
    { id: "risks", level: 2, text: "Risks" },
  ]);
  // One batch is one undo step.
  expect(doc.undo()).toBe(true);
  expect(doc.blocks).toEqual([]);
  expect(doc.title).toBe("");
  expect(doc.canUndo()).toBe(false);
});

test("read() ranges and truncation", () => {
  const doc = createDoc();
  doc.apply({
    op: "insert",
    markdown: Array.from({ length: 250 }, (_, i) => `Para ${i + 1}`).join("\n\n"),
  });
  const full = doc.read();
  expect(full.split("\n\n")).toHaveLength(201);
  expect(full).toContain(
    '<!-- truncated: showed blocks 1-200 of 250 in range (250 in document); continue with read({ from: "b201" }) -->',
  );
  expect(doc.read({ from: "b3", to: "b4" })).toBe("Para 3 <!-- b3 -->\n\nPara 4 <!-- b4 -->");
  expect(doc.read({ from: "b249" })).toBe("Para 249 <!-- b249 -->\n\nPara 250 <!-- b250 -->");
  expect(() => doc.read({ from: "nope" })).toThrow('no block "nope"');
  expect(createDoc().read()).toBe("<!-- the document is empty -->");
});

test("subscribe reports what changed and who changed it", () => {
  const doc = createDoc();
  const events: ChangeEvent[] = [];
  const off = doc.subscribe((e) => events.push(e));
  doc.apply({ op: "insert", markdown: "a\n\nb" }, { origin: "agent" });
  doc.apply({ op: "update", block: "b1", markdown: "A" }, { origin: "user" });
  doc.undo();
  off();
  doc.redo();
  expect(events.map((e) => [e.source, e.origin, e.changed, e.inserted, e.deleted])).toEqual([
    ["apply", "agent", ["b1", "b2"], ["b1", "b2"], []],
    ["apply", "user", ["b1"], [], []],
    ["undo", "user", ["b1"], [], []],
  ]);
});

test("a failed or empty batch emits nothing and records no step", () => {
  const doc = createDoc();
  const listener = vi.fn();
  doc.subscribe(listener);
  doc.apply({ op: "delete", block: "x" });
  doc.apply({ op: "setTitle", title: "" });
  expect(listener).not.toHaveBeenCalled();
  expect(doc.canUndo()).toBe(false);
});

test("mergeKey groups consecutive batches into one undo step within the window", () => {
  const doc = createDoc();
  doc.apply({ op: "insert", blocks: [{ id: "p", type: "paragraph", text: "" }] });
  const t0 = Date.now();
  const now = vi.spyOn(Date, "now");
  now.mockReturnValue(t0);
  doc.apply(
    { op: "update", block: "p", text: "H" },
    { mergeKey: "type:p", meta: { before: 0, after: 1 } },
  );
  now.mockReturnValue(t0 + 500);
  doc.apply(
    { op: "update", block: "p", text: "Hi" },
    { mergeKey: "type:p", meta: { before: 1, after: 2 } },
  );
  now.mockReturnValue(t0 + 2000); // past the window: a new step
  doc.apply(
    { op: "update", block: "p", text: "Hi!" },
    { mergeKey: "type:p", meta: { before: 2, after: 3 } },
  );
  now.mockRestore();
  const sel: unknown[] = [];
  doc.subscribe((e) => sel.push(e.selection));
  doc.undo();
  expect(doc.toMarkdown()).toBe("Hi");
  doc.undo();
  expect(doc.toMarkdown()).toBe("");
  doc.redo();
  expect(doc.toMarkdown()).toBe("Hi");
  expect(sel).toEqual([2, 0, 2]);
});

test("snapshot round trip and validation", () => {
  const doc = createDoc();
  doc.apply(PLAN_EXAMPLE);
  const snap = JSON.parse(JSON.stringify(doc.snapshot()));
  const copy = createDoc(snap);
  expect(copy.read()).toBe(doc.read());
  // nextId survives, so ids are not reused.
  const res = copy.apply({ op: "insert", markdown: "x" });
  expect(res.ok && res.inserted).toEqual(["b6"]);
  expect(() => createDoc({ ...snap, version: 2 })).toThrow("unsupported version");
  expect(() =>
    createDoc({
      ...snap,
      blocks: [
        { id: "a", type: "paragraph", runs: [] },
        { id: "a", type: "divider" },
      ],
    }),
  ).toThrow('duplicate id "a"');
  expect(() =>
    createDoc({ ...snap, blocks: [{ id: "a", type: "heading", level: 7, runs: [] }] }),
  ).toThrow("level must be 1-3");
  // Runs not in normal form are normalized.
  const n = createDoc({
    ...snap,
    blocks: [{ id: "a", type: "paragraph", runs: [{ text: "x" }, { text: "y", bold: false }] }],
  });
  expect(n.blocks[0]).toEqual({ id: "a", type: "paragraph", runs: [{ text: "xy" }] });
});

test("load replaces the document and clears history", () => {
  const doc = createDoc();
  doc.apply({ op: "insert", markdown: "x" });
  const events: string[] = [];
  doc.subscribe((e) => events.push(e.source));
  doc.load({ version: 1, id: "d1", title: "T", blocks: [{ id: "a", type: "divider" }], nextId: 1 });
  expect(doc.canUndo()).toBe(false);
  expect(doc.id).toBe("d1");
  expect(events).toEqual(["load"]);
});

test("toMarkdown and fromMarkdown", () => {
  const doc = createDoc();
  doc.apply(PLAN_EXAMPLE);
  expect(doc.toMarkdown().startsWith("# Q3 review\n\n# Summary")).toBe(true);
  const res = doc.fromMarkdown("<!-- title: New -->\n\n## Fresh <!-- old -->\n\nText");
  expect(res.ok).toBe(true);
  expect(doc.title).toBe("New");
  expect(doc.read()).toBe("<!-- title: New -->\n\n## Fresh <!-- b6 -->\n\nText <!-- b7 -->");
  doc.undo();
  expect(doc.title).toBe("Q3 review");
  expect(doc.blocks).toHaveLength(6);
});

test("fluent API builds the same operations", () => {
  const doc = createDoc();
  doc.setTitle("Notes").append("## Risks\n\n- Supplier delay");
  expect(doc.block("b1").after("Some text").setType("quote").id).toBe("b3");
  doc.replaceText("Supplier", "Vendor", { all: true });
  doc.block("b2").mark("delay", { bold: true }).moveBefore("b1");
  doc.insert("| a | b |\n|---|---|\n| 1 | 2 |", { after: "b3" }).setCell(2, 2, "*two*");
  expect(doc.read()).toBe(
    "<!-- title: Notes -->\n\n- Vendor **delay** <!-- b2 -->\n\n## Risks <!-- b1 -->\n\n> Some text <!-- b3 -->\n\n<!-- b4 -->\n| a | b |\n| --- | --- |\n| 1 | *two* |",
  );
  expect(() => doc.block("zz")).toThrow('no block "zz"');
  expect(() => doc.block("b2").replaceText("nothing", "x")).toThrow('"nothing" not found in "b2"');
  expect(doc.block("b2").read()).toBe("- Vendor **delay** <!-- b2 -->");
  doc.block("b4").delete();
  expect(doc.getBlock("b4")).toBeUndefined();
});

test("apply rejects malformed input", () => {
  const doc = createDoc();
  const res = doc.apply("nope" as never);
  expect(res.ok).toBe(false);
});

test("2,000 blocks: apply stays fast", () => {
  const doc = createDoc();
  const md = Array.from({ length: 2000 }, (_, i) =>
    i % 10 === 0 ? `## Section ${i}` : `Paragraph ${i} with **bold** text.`,
  ).join("\n\n");
  let t = performance.now();
  doc.apply({ op: "insert", markdown: md });
  const insertMs = performance.now() - t;
  t = performance.now();
  for (let i = 0; i < 200; i++)
    doc.apply({ op: "update", block: "b1500", text: `typing ${i}` }, { mergeKey: "k" });
  const perOp = (performance.now() - t) / 200;
  console.log(
    `2,000-block insert: ${insertMs.toFixed(1)} ms; update op on block 1,500: ${perOp.toFixed(3)} ms`,
  );
  expect(perOp).toBeLessThan(5);
});
