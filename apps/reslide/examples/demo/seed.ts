// The playground's example deck, built with the same operations an agent sends.
import type { Op } from "../../src/index.ts";

export const SEED: Op[] = [
  { op: "setTitle", title: "Q3 review" },
  { op: "setTheme", theme: "light" },
  {
    op: "addSlide",
    id: "cover",
    layout: "title",
    content: { title: "Q3 review", subtitle: "Finance · October 2026" },
  },
  {
    op: "addSlide",
    id: "numbers",
    layout: "title-body",
    content: {
      title: "Highlights",
      body: "- Revenue **+12%** year over year\n- Costs flat\n  - Hiring paused until January\n- Two new regions live",
    },
  },
  { op: "updateElement", slide: "numbers", element: "title", w: 1300 },
  {
    op: "addElement",
    slide: "numbers",
    type: "shape",
    id: "badge",
    shape: "rounded",
    x: 1500,
    y: 92,
    w: 300,
    h: 96,
    fill: "accent",
    text: "On track",
  },
  {
    op: "setNotes",
    slide: "numbers",
    text: "Mention the hiring pause.\nAsk for questions on regions.",
  },
  {
    op: "addSlide",
    id: "regions",
    layout: "two-column",
    content: {
      title: "Regions",
      left: "**North**\n- Sales 12.4 M\n- Margin 31%",
      right: "**South**\n- Sales 9.1 M\n- Margin 27%",
    },
  },
  {
    op: "addSlide",
    id: "table",
    layout: "title-body",
    content: { title: "By quarter" },
  },
  { op: "deleteElement", slide: "table", element: "body" },
  {
    op: "addElement",
    slide: "table",
    type: "table",
    id: "quarters",
    x: 120,
    y: 260,
    w: 1680,
    h: 420,
    cells: [
      ["Quarter", "Revenue", "Costs", "Margin"],
      ["Q1", "18.2 M", "13.1 M", "28%"],
      ["Q2", "19.0 M", "13.2 M", "31%"],
      ["Q3", "**21.5 M**", "13.3 M", "**38%**"],
    ],
  },
  {
    op: "addSlide",
    id: "next",
    layout: "section",
    content: { title: "What's next", subtitle: "Q4 plan" },
  },
  {
    op: "addSlide",
    id: "quote",
    layout: "quote",
    content: { body: "Make it work, make it right, make it fast.", subtitle: "Kent Beck" },
  },
];
