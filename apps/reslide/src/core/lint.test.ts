import { expect, test } from "vite-plus/test";
import { createDeck } from "./deck.ts";
import { estimateTextHeight, wrapLines } from "./lint.ts";
import { parseParagraphs } from "./markdown.ts";

function deck() {
  const d = createDeck();
  const r = d.apply([
    {
      op: "addSlide",
      id: "a",
      layout: "title-body",
      content: { title: "Plan", body: "- One\n- Two" },
    },
  ]);
  if (!r.ok) throw new Error();
  return d;
}

test("a clean slide has no warnings", () => {
  expect(deck().lint("a")).toEqual([]);
});

test("overflow: too much text for the box", () => {
  const d = deck();
  const r = d.apply({
    op: "setText",
    slide: "a",
    element: "title",
    text: "A very long title ".repeat(12),
  });
  expect(r.ok && r.warnings.map((w) => [w.code, w.element])).toEqual([["overflow", "title"]]);
  expect(r.ok && r.warnings[0]!.message).toMatch(
    /^slide "a" \(1\): text in "title" overflows its box \(needs about \d+ px of height, has 144\); shorten it/,
  );
  // A smaller size fixes it.
  const r2 = d.apply({ op: "updateElement", slide: "a", element: "title", style: { size: "xs" } });
  expect(r2.ok && r2.warnings).toEqual([]);
});

test("overflow: tables and shapes", () => {
  const d = deck();
  const r = d.apply([
    {
      op: "addElement",
      slide: "a",
      type: "table",
      id: "t",
      x: 0,
      y: 900,
      w: 400,
      h: 60,
      cells: [["a"], ["b"], ["c"]],
    },
    {
      op: "addElement",
      slide: "a",
      type: "shape",
      id: "s",
      shape: "rect",
      x: 1600,
      y: 0,
      w: 100,
      h: 40,
      text: "Much too long",
    },
  ]);
  expect(r.ok && r.warnings.map((w) => w.code + ":" + w.element)).toEqual([
    "overflow:t",
    "overflow:s",
  ]);
});

test("offCanvas", () => {
  const d = deck();
  const r = d.apply({
    op: "addElement",
    slide: "a",
    type: "shape",
    id: "s",
    shape: "rect",
    x: 1800,
    y: 10,
    w: 300,
    h: 40,
  });
  expect(r.ok && r.warnings.map((w) => w.code)).toEqual(["offCanvas"]);
  expect(r.ok && r.warnings[0]!.message).toContain(
    '"s" (x 1800, y 10, w 300, h 40) extends past the 1920×1080 canvas',
  );
});

test("overlap: two text elements", () => {
  const d = deck();
  const r = d.apply({
    op: "addElement",
    slide: "a",
    type: "text",
    id: "n",
    x: 100,
    y: 300,
    w: 400,
    h: 100,
    text: "Note",
  });
  expect(r.ok && r.warnings.map((w) => [w.code, w.element, w.other])).toEqual([
    ["overlap", "body", "n"],
  ]);
  // Touching edges do not count, nor does an empty placeholder.
  const ok = d.apply({ op: "updateElement", slide: "a", element: "n", y: 1010 - 1, h: 60 });
  expect(ok.ok && ok.warnings.filter((w) => w.code === "overlap")).toEqual([]);
});

test("emptyPlaceholder", () => {
  const d = createDeck();
  const r = d.apply({
    op: "addSlide",
    id: "c",
    layout: "image-text",
    content: { title: "Hi", body: "x" },
  });
  expect(r.ok && r.warnings.map((w) => [w.code, w.element])).toEqual([
    ["emptyPlaceholder", "image"],
  ]);
  expect(r.ok && r.warnings[0]!.message).toContain("fill it with updateElement src or delete it");
});

test("tooMuchText", () => {
  const d = deck();
  const r = d.apply({
    op: "updateElement",
    slide: "a",
    element: "body",
    style: { size: "xs" },
  });
  expect(r.ok && r.warnings).toEqual([]);
  const words = Array.from({ length: 70 }, (_, i) => `w${i}`).join(" ");
  const r2 = d.apply({ op: "setText", slide: "a", element: "body", text: words });
  expect(r2.ok && r2.warnings.map((w) => w.code)).toEqual(["tooMuchText"]);
  expect(r2.ok && r2.warnings[0]!.message).toBe(
    'slide "a" (1) has 71 words; slides read best under 60: split it or move detail to the notes',
  );
});

test("warnings cover only touched slides; lint() covers the deck", () => {
  const d = deck();
  d.apply({
    op: "addElement",
    slide: "a",
    type: "shape",
    id: "s",
    shape: "rect",
    x: 1900,
    y: 0,
    w: 100,
    h: 40,
  });
  const r = d.apply({ op: "addSlide", id: "b", layout: "blank" });
  expect(r.ok && r.warnings).toEqual([]);
  expect(d.lint().map((w) => w.code)).toEqual(["offCanvas"]);
  expect(d.read().slides[0]!.warnings).toBe(1);
});

test("estimate: wrapping and list indent", () => {
  const p = parseParagraphs("The quick brown fox jumps over the lazy dog")[0]!;
  expect(wrapLines(p, 10_000, 36, "sans")).toBe(1);
  expect(wrapLines(p, 300, 36, "sans")).toBeGreaterThan(2);
  const plain = estimateTextHeight(parseParagraphs("word ".repeat(40)), 600, 36, "sans");
  const listed = estimateTextHeight(
    parseParagraphs("    - " + "word ".repeat(40)),
    600,
    36,
    "sans",
  );
  expect(listed).toBeGreaterThan(plain);
});

test("apply lists at most 100 warnings and counts the rest", () => {
  const d = createDeck();
  const ops = [{ op: "addSlide", id: "z", layout: "blank" }] as Parameters<typeof d.apply>[0] &
    object[];
  for (let i = 0; i < 120; i++)
    (ops as object[]).push({
      op: "addElement",
      slide: "z",
      type: "shape",
      shape: "rect",
      x: 2000,
      y: 0,
      w: 10,
      h: 10,
    });
  const r = d.apply(ops);
  expect(r.ok && r.warnings.length).toBe(100);
  expect(r.ok && r.moreWarnings).toBe(20);
});
