// Writes dist/sample.pptx with every layout, element type, list, link, table,
// image, notes and a hidden slide, for checking by hand in PowerPoint, Keynote
// and Google Slides (plan.md, pptx export).
import { mkdirSync, writeFileSync } from "node:fs";
import { createDeck } from "../src/core/deck.ts";
import { makePng, toBase64 } from "../src/core/zip.testutil.ts";

const png = `data:image/png;base64,${toBase64(makePng(160, 90, [45, 212, 191]))}`;
const deck = createDeck();
const res = deck.apply([
  { op: "setTitle", title: "re/slide sample" },
  { op: "setTheme", theme: "slate" },
  {
    op: "addSlide",
    id: "cover",
    layout: "title",
    content: { title: "Q3 review", subtitle: "Finance · Oct 2026" },
  },
  {
    op: "addSlide",
    id: "numbers",
    layout: "title-body",
    content: {
      title: "Highlights",
      body: "- Revenue **+12%**\n- Costs *flat*\n  - Hiring ~~paused~~ `slowed`\n- See [details](https://example.com)\n1. First\n2. Second",
    },
  },
  {
    op: "addElement",
    slide: "numbers",
    type: "shape",
    id: "badge",
    shape: "rounded",
    x: 1500,
    y: 80,
    w: 320,
    h: 96,
    fill: "accent",
    text: "On track",
  },
  { op: "setNotes", slide: "numbers", text: "Mention the hiring pause.\n- and the **budget**" },
  {
    op: "addSlide",
    id: "cols",
    layout: "two-column",
    content: { title: "Before / after", left: "- Manual\n- Slow", right: "- Automated\n- Fast" },
  },
  {
    op: "addSlide",
    id: "sec",
    layout: "section",
    content: { title: "Part two", subtitle: "Details" },
  },
  {
    op: "addSlide",
    id: "pic",
    layout: "image-text",
    content: { title: "A picture", body: "With text beside it", image: png },
  },
  {
    op: "addSlide",
    id: "q",
    layout: "quote",
    content: { body: "Simple things should be simple.", subtitle: "Alan Kay" },
  },
  { op: "addSlide", id: "free", layout: "blank" },
  {
    op: "addElement",
    slide: "free",
    type: "table",
    id: "tbl",
    x: 160,
    y: 160,
    w: 1000,
    h: 300,
    cells: [
      ["Region", "Sales", "Δ"],
      ["North", "**12**", "+3%"],
      ["South", "9", "-1%"],
    ],
  },
  {
    op: "addElement",
    slide: "free",
    type: "shape",
    id: "circle",
    shape: "ellipse",
    x: 1300,
    y: 160,
    w: 300,
    h: 300,
    fill: "#f59e0b",
    text: "Ellipse",
  },
  {
    op: "addElement",
    slide: "free",
    type: "shape",
    id: "line",
    shape: "line",
    x: 160,
    y: 600,
    w: 1440,
    h: 0,
  },
  {
    op: "addElement",
    slide: "free",
    type: "image",
    id: "logo",
    x: 160,
    y: 700,
    w: 300,
    h: 300,
    src: png,
    fit: "contain",
  },
  {
    op: "addElement",
    slide: "free",
    type: "text",
    id: "note",
    x: 600,
    y: 700,
    w: 1000,
    h: 300,
    text: "Free text, *right aligned*",
    style: { align: "right", size: "lg", color: "accent" },
  },
  { op: "addSlide", id: "hidden", layout: "title-body", content: { title: "Hidden slide" } },
  { op: "hideSlide", slide: "hidden", hidden: true },
  { op: "setBackground", slide: "hidden", color: "#7c2d12" },
]);
if (!res.ok) throw new Error(JSON.stringify(res.errors, null, 2));
mkdirSync("dist", { recursive: true });
writeFileSync("dist/sample.pptx", await deck.toPPTX());
console.log(
  `wrote dist/sample.pptx (${deck.slides.length} slides); warnings: ${
    deck
      .lint()
      .map((w) => w.code)
      .join(", ") || "none"
  }`,
);
