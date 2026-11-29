// Every operation three ways: a valid case, an invalid case with its message, and its undo.

import { describe, expect, test } from "vite-plus/test";
import { createDoc, type Doc } from "./document.ts";
import type { Op } from "./ops.ts";

function seeded(): Doc {
  const doc = createDoc();
  const res = doc.apply([
    { op: "setTitle", title: "Q3 review" },
    {
      op: "insert",
      markdown:
        "# Summary\n\nRevenue grew **12%** while costs stayed flat.\n\n## Next steps\n\n- [ ] Close the hiring plan\n- [ ] Send the board deck\n\n| Item | Cost |\n|---|---|\n| Rent | 1200 |",
    },
  ]);
  if (!res.ok) throw new Error(JSON.stringify(res.errors));
  return doc;
}

/** Applies ops, checks success, undoes, and checks the document is back to where it was. */
function roundTrip(doc: Doc, ops: Op[]) {
  const before = JSON.stringify(doc.snapshot().blocks) + doc.title;
  const res = doc.apply(ops);
  expect(res.ok, JSON.stringify(res)).toBe(true);
  const after = JSON.stringify(doc.snapshot().blocks) + doc.title;
  expect(doc.undo()).toBe(true);
  expect(JSON.stringify(doc.snapshot().blocks) + doc.title).toBe(before);
  expect(doc.redo()).toBe(true);
  expect(JSON.stringify(doc.snapshot().blocks) + doc.title).toBe(after);
  return res;
}

function fails(doc: Doc, ops: unknown[], message: RegExp | string) {
  const before = JSON.stringify(doc.snapshot());
  const res = doc.apply(ops as Op[]);
  expect(res.ok).toBe(false);
  if (res.ok) return;
  const text = res.errors.map((e) => e.message).join("\n");
  if (typeof message === "string") expect(text).toContain(message);
  else expect(text).toMatch(message);
  expect(JSON.stringify(doc.snapshot())).toBe(before);
}

const md = (doc: Doc) => doc.toMarkdown();

test("seed ids are b1..b6 in order", () => {
  const doc = seeded();
  expect(doc.blocks.map((b) => `${b.id}:${b.type}`)).toEqual([
    "b1:heading",
    "b2:paragraph",
    "b3:heading",
    "b4:todo",
    "b5:todo",
    "b6:table",
  ]);
});

describe("insert", () => {
  test("valid: markdown at end, after, before; blocks with ids", () => {
    const doc = seeded();
    const res = roundTrip(doc, [
      { op: "insert", markdown: "Closing words." },
      {
        op: "insert",
        after: "b3",
        blocks: [{ id: "risks", type: "heading", level: 2, markdown: "Risks" }],
      },
      { op: "insert", before: "b1", markdown: "> Draft" },
    ]);
    expect(res.ok && res.inserted).toEqual(["b7", "risks", "b8"]);
    expect(doc.blocks.map((b) => b.id)).toEqual([
      "b8",
      "b1",
      "b2",
      "b3",
      "risks",
      "b4",
      "b5",
      "b6",
      "b7",
    ]);
  });

  test("positions refer to the document after earlier ops", () => {
    const doc = createDoc();
    doc.apply([
      { op: "insert", blocks: [{ id: "a", type: "paragraph", markdown: "A" }] },
      { op: "insert", after: "a", blocks: [{ id: "b", type: "paragraph", markdown: "B" }] },
      { op: "insert", before: "b", markdown: "middle" },
    ]);
    expect(md(doc)).toBe("A\n\nmiddle\n\nB");
  });

  test("invalid: unknown position, duplicate id, bad id, id comments, both fields", () => {
    const doc = seeded();
    fails(
      doc,
      [{ op: "insert", after: "b99", markdown: "x" }],
      'ops[0]: no block "b99". Last block is "b6"; use doc.outline() or read() to find ids',
    );
    fails(doc, [{ op: "insert", after: "b", markdown: "x" }], 'Did you mean "b1"?');
    fails(
      doc,
      [{ op: "insert", blocks: [{ id: "b2", type: "paragraph" }] }],
      'block id "b2" is already used',
    );
    fails(
      doc,
      [
        {
          op: "insert",
          blocks: [
            { id: "x", type: "paragraph" },
            { id: "x", type: "paragraph" },
          ],
        },
      ],
      'block id "x" is already used',
    );
    fails(
      doc,
      [{ op: "insert", blocks: [{ id: "Bad Id", type: "paragraph" }] }],
      "is invalid: use a lowercase letter",
    );
    fails(doc, [{ op: "insert", markdown: "## Plan <!-- b4 -->" }], "block id comment");
    fails(doc, [{ op: "insert", markdown: "x", blocks: [] }], 'exactly one of "markdown"');
    fails(
      doc,
      [{ op: "insert", after: "b1", before: "b2", markdown: "x" }],
      'give "after" or "before", not both',
    );
    fails(doc, [{ op: "insert", blocks: [{ type: "paragrph" }] }], 'Did you mean "paragraph"?');
    fails(
      doc,
      [{ op: "insert", blocks: [{ type: "paragraph", checked: true }] }],
      '"checked" applies to todo blocks only',
    );
    fails(
      doc,
      [{ op: "insert", blocks: [{ type: "heading", level: 5 }] }],
      "level must be an integer 1-3",
    );
    fails(
      doc,
      [{ op: "insert", blocks: [{ type: "image", src: "javascript:x" }] }],
      "src must be a data:image",
    );
  });

  test("a failed op later in the batch rolls back earlier ones and keeps ids unused", () => {
    const doc = seeded();
    fails(
      doc,
      [
        { op: "insert", markdown: "new" },
        { op: "delete", block: "nope" },
      ],
      'ops[1]: no block "nope"',
    );
    const res = doc.apply({ op: "insert", markdown: "again" });
    expect(res.ok && res.inserted).toEqual(["b7"]);
  });

  test("ids are never reused after a delete", () => {
    const doc = seeded();
    doc.apply({ op: "delete", block: "b6" });
    const res = doc.apply({ op: "insert", markdown: "x" });
    expect(res.ok && res.inserted).toEqual(["b7"]);
  });

  test("agent ids that look generated move the counter past them", () => {
    const doc = createDoc();
    doc.apply({ op: "insert", blocks: [{ id: "b5", type: "paragraph", markdown: "five" }] });
    const res = doc.apply({ op: "insert", markdown: "next" });
    expect(res.ok && res.inserted).toEqual(["b6"]);
  });
});

describe("replace", () => {
  test("valid: first block keeps the id", () => {
    const doc = seeded();
    const res = roundTrip(doc, [
      { op: "replace", block: "b2", markdown: "Revenue grew.\n\nCosts fell." },
    ]);
    expect(res.ok && res.inserted).toEqual(["b7"]);
    expect(doc.blocks[1]).toEqual({
      id: "b2",
      type: "paragraph",
      runs: [{ text: "Revenue grew." }],
    });
  });

  test("invalid: different id for the first block, unknown block", () => {
    const doc = seeded();
    fails(
      doc,
      [{ op: "replace", block: "b2", blocks: [{ id: "other", type: "paragraph" }] }],
      'keeps the id "b2"',
    );
    fails(doc, [{ op: "replace", block: "zz", markdown: "x" }], 'no block "zz"');
  });
});

describe("update", () => {
  test("valid: type change keeps text; level, checked, text", () => {
    const doc = seeded();
    roundTrip(doc, [
      { op: "update", block: "b2", type: "quote" },
      { op: "update", block: "b4", checked: true, level: 1 },
      { op: "update", block: "b3", markdown: "Next *steps*", level: 3 },
      { op: "update", block: "b5", type: "number" },
    ]);
    expect(doc.getBlock("b2")).toMatchObject({
      type: "quote",
      runs: [
        { text: "Revenue grew " },
        { text: "12%", bold: true },
        { text: " while costs stayed flat." },
      ],
    });
    expect(doc.getBlock("b4")).toMatchObject({ type: "todo", checked: true, level: 1 });
    expect(doc.getBlock("b3")).toEqual({
      id: "b3",
      type: "heading",
      level: 3,
      runs: [{ text: "Next " }, { text: "steps", italic: true }],
    });
    expect(doc.getBlock("b5")).toEqual({
      id: "b5",
      type: "number",
      level: 0,
      runs: [{ text: "Send the board deck" }],
    });
  });

  test("valid: text to code and back, image caption from text", () => {
    const doc = seeded();
    roundTrip(doc, [
      { op: "update", block: "b2", type: "code", language: "txt" },
      { op: "update", block: "b1", type: "image", src: "https://x.y/z.png" },
    ]);
    expect(doc.getBlock("b2")).toEqual({
      id: "b2",
      type: "code",
      language: "txt",
      text: "Revenue grew 12% while costs stayed flat.",
    });
    expect(doc.getBlock("b1")).toEqual({
      id: "b1",
      type: "image",
      src: "https://x.y/z.png",
      caption: [{ text: "Summary" }],
    });
  });

  test("invalid: field for another type, impossible conversion, nothing to change", () => {
    const doc = seeded();
    fails(
      doc,
      [{ op: "update", block: "b2", checked: true }],
      '"checked" applies to todo blocks only, not paragraph',
    );
    fails(
      doc,
      [{ op: "update", block: "b6", type: "paragraph" }],
      'cannot turn table "b6" into paragraph; use replace',
    );
    fails(doc, [{ op: "update", block: "b2", type: "divider" }], "while it has text");
    fails(doc, [{ op: "update", block: "b2" }], "at least one field");
    fails(doc, [{ op: "update", block: "b2", colour: "red" }], 'unknown field "colour"');
  });
});

describe("delete", () => {
  test("valid: one block and a range", () => {
    const doc = seeded();
    const res = roundTrip(doc, [
      { op: "delete", block: "b1" },
      { op: "delete", from: "b4", to: "b5" },
    ]);
    expect(res.ok && res.deleted).toEqual(["b1", "b4", "b5"]);
    expect(doc.blocks.map((b) => b.id)).toEqual(["b2", "b3", "b6"]);
  });

  test("invalid: reversed range, missing to", () => {
    const doc = seeded();
    fails(doc, [{ op: "delete", from: "b5", to: "b4" }], '"from" (b5) comes after "to" (b4)');
    fails(doc, [{ op: "delete", from: "b4" }], 'needs both "from" and "to"');
    fails(doc, [{ op: "delete" }], 'needs "block", or "from" and "to"');
  });
});

describe("move", () => {
  test("valid: block and range, after and before", () => {
    const doc = seeded();
    roundTrip(doc, [
      { op: "move", block: "b6", before: "b1" },
      { op: "move", from: "b4", to: "b5", after: "b6" },
    ]);
    expect(doc.blocks.map((b) => b.id)).toEqual(["b6", "b4", "b5", "b1", "b2", "b3"]);
  });

  test("moved blocks count as changed, not inserted or deleted", () => {
    const doc = seeded();
    const res = doc.apply({ op: "move", block: "b6", before: "b1" });
    expect(res).toEqual({ ok: true, changed: ["b6"], inserted: [], deleted: [] });
  });

  test("invalid: target inside the moved range, no target", () => {
    const doc = seeded();
    fails(
      doc,
      [{ op: "move", from: "b3", to: "b5", after: "b4" }],
      "it is one of the moved blocks",
    );
    fails(doc, [{ op: "move", block: "b3" }], 'needs "after" or "before"');
  });
});

describe("replaceText", () => {
  test("valid: single match keeps marks; all matches across blocks and cells", () => {
    const doc = seeded();
    roundTrip(doc, [
      { op: "replaceText", find: "12%", replace: "14%" },
      { op: "replaceText", find: "e", replace: "E", all: true, matchCase: true, block: "b6" },
    ]);
    expect(doc.getBlock("b2")).toMatchObject({
      runs: [
        { text: "Revenue grew " },
        { text: "14%", bold: true },
        { text: " while costs stayed flat." },
      ],
    });
    expect(md(doc)).toContain("| ItEm | Cost |\n| --- | --- |\n| REnt | 1200 |");
  });

  test("invalid: not found suggests the closest text; ambiguous lists blocks", () => {
    const doc = seeded();
    fails(
      doc,
      [{ op: "replaceText", find: "Revenu grow", replace: "x" }],
      '"Revenu grow" not found. Closest: "Revenue grew" in "b2".',
    );
    fails(
      doc,
      [{ op: "replaceText", find: "costs  STAYED", replace: "x", matchCase: true }],
      'Closest: "costs stayed" in "b2"',
    );
    fails(
      doc,
      [{ op: "replaceText", find: "the", replace: "a" }],
      '"the" matches 2 times (in b4, b5); set "all": true, give "block"',
    );
  });
});

describe("mark", () => {
  test("valid: set and remove marks, links, whole block", () => {
    const doc = seeded();
    roundTrip(doc, [
      { op: "mark", block: "b2", find: "costs", italic: true, link: "https://x.y" },
      { op: "mark", block: "b2", find: "12%", bold: false },
      { op: "mark", block: "b1", strike: true },
    ]);
    expect(md(doc)).toContain("Revenue grew 12% while [*costs*](https://x.y) stayed flat.");
    expect(md(doc)).toContain("# ~~Summary~~");
  });

  test("invalid: no marks, code block, not found", () => {
    const doc = seeded();
    fails(doc, [{ op: "mark", block: "b2", find: "costs" }], "mark needs at least one of");
    fails(doc, [{ op: "mark", block: "b2", find: "kosts", bold: true }], 'Closest: "costs"');
    doc.apply({ op: "insert", blocks: [{ id: "c", type: "code", text: "x" }] });
    fails(doc, [{ op: "mark", block: "c", bold: true }], 'block "c" is a code');
  });
});

describe("tables", () => {
  test("valid: setCell, rows and columns", () => {
    const doc = seeded();
    roundTrip(doc, [
      { op: "tableRows", block: "b6", action: "insert", at: 3, count: 2 },
      { op: "setCell", block: "b6", row: 3, col: 1, markdown: "**Food**" },
      { op: "tableCols", block: "b6", action: "insert", at: 2 },
      { op: "tableRows", block: "b6", action: "delete", at: 4 },
      { op: "tableCols", block: "b6", action: "delete", at: 2 },
    ]);
    expect(md(doc)).toContain("| Item | Cost |\n| --- | --- |\n| Rent | 1200 |\n| **Food** |  |");
  });

  test("invalid: outside the table, not a table, deleting everything", () => {
    const doc = seeded();
    fails(
      doc,
      [{ op: "setCell", block: "b6", row: 5, col: 1, markdown: "x" }],
      'outside table "b6" (2 rows × 2 cols)',
    );
    fails(
      doc,
      [{ op: "setCell", block: "b2", row: 1, col: 1, markdown: "x" }],
      'block "b2" is a paragraph, not a table',
    );
    fails(
      doc,
      [{ op: "tableRows", block: "b6", action: "delete", at: 1, count: 2 }],
      "cannot delete every row",
    );
    fails(
      doc,
      [{ op: "tableCols", block: "b6", action: "insert", at: 9 }],
      "has 2 columns; use 1-3",
    );
    fails(
      doc,
      [{ op: "tableCols", block: "b6", action: "add", at: 1 }],
      '"action" must be "insert" or "delete"',
    );
    fails(
      doc,
      [{ op: "setCell", block: "b6", row: 0, col: 1, markdown: "x" }],
      '"row" must be an integer from 1',
    );
  });
});

describe("setTitle", () => {
  test("valid and undo", () => {
    const doc = seeded();
    roundTrip(doc, [{ op: "setTitle", title: "Q4 review" }]);
    expect(doc.title).toBe("Q4 review");
  });
  test("invalid", () => {
    fails(seeded(), [{ op: "setTitle", title: 4 }], '"title" must be a string');
  });
});

test("unknown op names suggest the closest", () => {
  fails(seeded(), [{ op: "insrt", markdown: "x" }], 'unknown op "insrt". Did you mean "insert"?');
  fails(seeded(), ["x"], "each op must be an object");
});

test("every op error names its index, and shape errors are all reported", () => {
  const res = seeded().apply([
    { op: "insert", markdown: "x" },
    { op: "delete" },
    { op: "setTitle" },
  ] as Op[]);
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.errors.map((e) => e.index)).toEqual([1, 2]);
});
