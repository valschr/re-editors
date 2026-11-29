// Writes dist/sample.docx with every block type and mark, for opening by hand
// in Word, Google Docs and Pages (plan.md: "check by hand and record it").
// Run from apps/redoc: vpx scripts/docx-sample.ts
import { mkdir, writeFile } from "node:fs/promises";
import { toDOCX } from "../src/core/docx.ts";
import type { Block, Run } from "../src/core/model.ts";
import { makePng, toBase64 } from "../src/core/zip.testutil.ts";

const t = (text: string, marks: Omit<Run, "text"> = {}): Run => ({ text, ...marks });
const png = (w: number, h: number, rgb: [number, number, number]) =>
  `data:image/png;base64,${toBase64(makePng(w, h, rgb))}`;

const blocks: Block[] = [
  { id: "h1", type: "heading", level: 1, runs: [t("Heading 1")] },
  {
    id: "p1",
    type: "paragraph",
    runs: [
      t("A paragraph with "),
      t("bold", { bold: true }),
      t(", "),
      t("italic", { italic: true }),
      t(", "),
      t("strike", { strike: true }),
      t(", "),
      t("inline code", { code: true }),
      t(", a "),
      t("link", { link: "https://example.com/?a=1&b=2" }),
      t(' and escaping: <tag> & "quotes".\nA soft line break.'),
    ],
  },
  { id: "h2", type: "heading", level: 2, runs: [t("Heading 2: lists")] },
  { id: "l1", type: "bullet", level: 0, runs: [t("Bullet")] },
  { id: "l2", type: "bullet", level: 1, runs: [t("Nested bullet")] },
  { id: "l3", type: "bullet", level: 2, runs: [t("Deeper bullet")] },
  { id: "n1", type: "number", level: 0, runs: [t("First (1)")] },
  { id: "n2", type: "number", level: 1, runs: [t("Nested (a)")] },
  { id: "n3", type: "number", level: 1, runs: [t("Nested (b)")] },
  { id: "n4", type: "number", level: 0, runs: [t("Second (2)")] },
  { id: "n5", type: "number", level: 1, runs: [t("Nested restarts (a)")] },
  { id: "p2", type: "paragraph", runs: [t("A paragraph breaks the list.")] },
  { id: "n6", type: "number", level: 0, runs: [t("New list (1)")] },
  { id: "n7", type: "number", level: 0, runs: [t("Continues (2)")] },
  { id: "t1", type: "todo", level: 0, checked: false, runs: [t("Open to-do")] },
  { id: "t2", type: "todo", level: 1, checked: true, runs: [t("Done to-do")] },
  { id: "h3", type: "heading", level: 3, runs: [t("Heading 3: other blocks")] },
  { id: "q1", type: "quote", runs: [t("A quote, "), t("with bold", { bold: true }), t(".")] },
  {
    id: "c1",
    type: "code",
    language: "ts",
    text: 'function greet(name: string) {\n  if (!name) {\n\treturn "tab-indented";\n  }\n  return `hi ${name}`;\n}',
  },
  { id: "d1", type: "divider" },
  {
    id: "tb",
    type: "table",
    header: true,
    rows: [
      [[t("Name")], [t("Qty")], [t("Notes")]],
      [[t("Apples")], [t("3")], [t("Fresh ", {}), t("today", { italic: true })]],
      [[t("Pears")], [t("12")], [t("see "), t("site", { link: "https://example.org" })]],
    ],
  },
  {
    id: "p3",
    type: "paragraph",
    runs: [t("A small and a wide image (scaled to the text width):")],
  },
  {
    id: "i1",
    type: "image",
    src: png(120, 80, [66, 133, 244]),
    alt: "A blue rectangle",
    caption: [t("Figure 1: 120 × 80 px")],
  },
  { id: "i2", type: "image", src: png(1600, 200, [234, 67, 53]), alt: "A wide red bar" },
];

const bytes = await toDOCX({ title: "re/doc sample", blocks }, { author: "re/doc" });
await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
const out = new URL("../dist/sample.docx", import.meta.url);
await writeFile(out, bytes);
console.log(`wrote ${out.pathname} (${bytes.length} bytes)`);
