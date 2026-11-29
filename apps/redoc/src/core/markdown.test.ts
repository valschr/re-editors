import { describe, expect, test } from "vite-plus/test";
import { blocksToMarkdown, inlineToMarkdown, parseInline, parseMarkdown } from "./markdown.ts";
import type { Block, Run } from "./model.ts";
import { normalize } from "./text.ts";

const strip = (blocks: Block[]) => blocks.map(({ id: _id, ...rest }) => rest);
const md = (src: string) => strip(parseMarkdown(src).blocks);

describe("inline", () => {
  test("marks", () => {
    expect(parseInline("a **b** *c* ~~d~~ `e` [f](https://x.y)")).toEqual([
      { text: "a " },
      { text: "b", bold: true },
      { text: " " },
      { text: "c", italic: true },
      { text: " " },
      { text: "d", strike: true },
      { text: " " },
      { text: "e", code: true },
      { text: " " },
      { text: "f", link: "https://x.y" },
    ]);
  });

  test("nested and combined marks", () => {
    expect(parseInline("***both*** and **bold *both***")).toEqual([
      { text: "both", bold: true, italic: true },
      { text: " and " },
      { text: "bold ", bold: true },
      { text: "both", bold: true, italic: true },
    ]);
    expect(parseInline("[**bold link**](/x)")).toEqual([
      { text: "bold link", bold: true, link: "/x" },
    ]);
  });

  test("underscores stay literal inside words", () => {
    expect(parseInline("snake_case_name and _it_")).toEqual([
      { text: "snake_case_name and " },
      { text: "it", italic: true },
    ]);
  });

  test("unmatched delimiters are text", () => {
    expect(parseInline("2 * 3 = 6, **open")).toEqual([{ text: "2 * 3 = 6, **open" }]);
    expect(parseInline("a [b] c")).toEqual([{ text: "a [b] c" }]);
    expect(parseInline("~approx~")).toEqual([{ text: "~approx~" }]);
  });

  test("escapes, code spans and breaks", () => {
    expect(parseInline("\\*not\\* `a ``b`` c` x")).toEqual([
      { text: "*not* " },
      { text: "a ``b`` c", code: true },
      { text: " x" },
    ]);
    expect(parseInline("one\\\ntwo\nthree")).toEqual([{ text: "one\ntwo three" }]);
    expect(parseInline("one  \ntwo")).toEqual([{ text: "one\ntwo" }]);
  });

  test("bare URLs and autolinks", () => {
    expect(parseInline("see https://example.com/a_(b). or <mailto:x@y.z>")).toEqual([
      { text: "see " },
      { text: "https://example.com/a_(b)", link: "https://example.com/a_(b)" },
      { text: ". or " },
      { text: "mailto:x@y.z", link: "mailto:x@y.z" },
    ]);
  });

  test("link destinations", () => {
    expect(parseInline('[a](<with space> "t") [b](/p(1))')).toEqual([
      { text: "a", link: "with space" },
      { text: " " },
      { text: "b", link: "/p(1)" },
    ]);
  });

  const roundTrips: Run[][] = [
    [{ text: "plain * text _ with ` symbols [x] <y> | ~z~ \\" }],
    [{ text: "a", bold: true }, { text: "b", bold: true, italic: true }, { text: "c" }],
    [
      { text: "a", italic: true },
      { text: "b", bold: true },
    ],
    [
      { text: "x", strike: true, bold: true },
      { text: "y", strike: true },
    ],
    [{ text: "tick ` inside", code: true }, { text: " and " }, { text: "`edge", code: true }],
    [
      { text: "link ", link: "https://a.b/c d" },
      { text: "bold", bold: true, link: "https://a.b/c d" },
    ],
    [{ text: "https://raw.example", link: "https://raw.example" }],
    [{ text: "not a link: https://example.com" }],
    [{ text: "line\nbreak" }],
    [{ text: "a(b)", link: "/x(1)" }],
  ];
  test.each(roundTrips.map((r) => [inlineToMarkdown(r), r] as const))(
    "round trip %s",
    (src, runs) => {
      expect(parseInline(src)).toEqual(normalize(runs));
    },
  );

  test("a newline inside inline code becomes a line break between two code spans (lossy)", () => {
    const out = inlineToMarkdown([{ text: "code\nline", code: true }]);
    expect(parseInline(out)).toEqual([
      { text: "code", code: true },
      { text: "\n" },
      { text: "line", code: true },
    ]);
  });

  test("whitespace at mark edges moves outside the delimiters", () => {
    const out = inlineToMarkdown([{ text: "a" }, { text: " bold ", bold: true }, { text: "b" }]);
    expect(out).toBe("a **bold** b");
    expect(parseInline(out)).toEqual([
      { text: "a " },
      { text: "bold", bold: true },
      { text: " b" },
    ]);
  });
});

describe("blocks", () => {
  test("headings, paragraphs, dividers", () => {
    expect(md("# One\n\nText\nmore\n\n---\n\n#### Deep\n\nSetext\n===")).toEqual([
      { type: "heading", level: 1, runs: [{ text: "One" }] },
      { type: "paragraph", runs: [{ text: "Text more" }] },
      { type: "divider" },
      { type: "heading", level: 3, runs: [{ text: "Deep" }] },
      { type: "heading", level: 1, runs: [{ text: "Setext" }] },
    ]);
  });

  test("lists with levels, tasks and numbers", () => {
    expect(md("- a\n  - b\n    1. c\n- [ ] d\n- [x] e\n\n1. f\n2. g")).toEqual([
      { type: "bullet", level: 0, runs: [{ text: "a" }] },
      { type: "bullet", level: 1, runs: [{ text: "b" }] },
      { type: "number", level: 2, runs: [{ text: "c" }] },
      { type: "todo", level: 0, checked: false, runs: [{ text: "d" }] },
      { type: "todo", level: 0, checked: true, runs: [{ text: "e" }] },
      { type: "number", level: 0, runs: [{ text: "f" }] },
      { type: "number", level: 0, runs: [{ text: "g" }] },
    ]);
  });

  test("list continuation lines and 4-space nesting", () => {
    expect(md("* one\n  continued\n    * two\n        * three")).toEqual([
      { type: "bullet", level: 0, runs: [{ text: "one continued" }] },
      { type: "bullet", level: 1, runs: [{ text: "two" }] },
      { type: "bullet", level: 2, runs: [{ text: "three" }] },
    ]);
  });

  test("quotes, code, images and tables", () => {
    expect(
      md(
        '> quoted **text**\n> more\n\n```ts\nconst a = 1;\n\n  b();\n```\n\n![Alt](https://x/y.png "A *caption*")\n\n| A | B |\n|---|:-:|\n| 1 | `x \\| y` |\n| 2 |',
      ),
    ).toEqual([
      {
        type: "quote",
        runs: [{ text: "quoted " }, { text: "text", bold: true }, { text: " more" }],
      },
      { type: "code", language: "ts", text: "const a = 1;\n\n  b();" },
      {
        type: "image",
        src: "https://x/y.png",
        alt: "Alt",
        caption: [{ text: "A " }, { text: "caption", italic: true }],
      },
      {
        type: "table",
        header: true,
        rows: [
          [[{ text: "A" }], [{ text: "B" }]],
          [[{ text: "1" }], [{ text: "x | y", code: true }]],
          [[{ text: "2" }], []],
        ],
      },
    ]);
  });

  test("id comments set ids; title comment sets the title", () => {
    const parsed = parseMarkdown(
      "<!-- title: Report -->\n\n## Next <!-- b4 -->\n\n<!-- code-1 -->\n```\nx\n```\n\n<!-- b9: empty -->\n\n- item <!-- li -->",
    );
    expect(parsed.title).toBe("Report");
    expect(parsed.blocks.map((b) => [b.id, b.type])).toEqual([
      ["b4", "heading"],
      ["code-1", "code"],
      ["b9", "paragraph"],
      ["li", "bullet"],
    ]);
  });
});

// ------------------------------------------------------------------ round trips

let seed = 7;
const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const WORDS = [
  "alpha",
  "beta",
  "x*y",
  "a_b",
  "[c]",
  "`q`",
  "#1",
  "1.",
  "-",
  "|",
  "~",
  "<b>",
  "50%",
  "foo:",
  "é",
];

function randomRuns(): Run[] {
  const n = 1 + Math.floor(rand() * 4);
  const runs: Run[] = [];
  for (let i = 0; i < n; i++) {
    const words = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => pick(WORDS)).join(" ");
    const r: Run = { text: (i > 0 ? " " : "") + words };
    // Marks never start or end with whitespace in these samples (that case is lossy by design).
    if (rand() < 0.3) r.bold = true;
    if (rand() < 0.3) r.italic = true;
    if (rand() < 0.15) r.strike = true;
    if (rand() < 0.15) r.code = true;
    if (rand() < 0.1) r.link = pick(["https://a.b/c", "/rel", "#anchor"]);
    if (i > 0 && (r.bold || r.italic || r.strike || r.code || r.link)) {
      runs.push({ text: " " });
      r.text = r.text.slice(1);
    }
    runs.push(r);
  }
  return normalize(runs);
}

function randomBlock(): Block {
  const type = pick([
    "heading",
    "paragraph",
    "bullet",
    "number",
    "todo",
    "quote",
    "code",
    "divider",
    "table",
    "image",
  ] as const);
  const id = "";
  switch (type) {
    case "heading":
      return { id, type, level: pick([1, 2, 3] as const), runs: randomRuns() };
    case "paragraph":
    case "quote":
      return { id, type, runs: randomRuns() };
    case "bullet":
    case "number":
      return { id, type, level: 0, runs: randomRuns() };
    case "todo":
      return { id, type, level: 0, checked: rand() < 0.5, runs: randomRuns() };
    case "code":
      return { id, type, language: "js", text: "let a = `x`;\n```\n  indented" };
    case "divider":
      return { id, type };
    case "table":
      return {
        id,
        type,
        header: true,
        rows: [
          [randomRuns(), randomRuns()],
          [randomRuns(), []],
        ],
      };
    case "image":
      return { id, type, src: "https://img.example/a.png", alt: "pic [1]", caption: randomRuns() };
  }
}

test("random documents round trip through Markdown", () => {
  for (let k = 0; k < 300; k++) {
    const blocks = Array.from({ length: 1 + Math.floor(rand() * 8) }, randomBlock);
    // Give list items levels that are reachable (at most one deeper than the item before).
    let prevLevel = -1;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i]!;
      if (b.type === "bullet" || b.type === "number" || b.type === "todo") {
        const level = Math.min(3, Math.floor(rand() * (prevLevel + 2))) as 0 | 1 | 2 | 3;
        blocks[i] = { ...b, level };
        prevLevel = level;
      } else prevLevel = -1;
    }
    const text = blocksToMarkdown(blocks);
    expect(md(text), text).toEqual(strip(blocks));
  }
});

test("read() form round trips ids, including empty paragraphs", () => {
  const blocks: Block[] = [
    { id: "h", type: "heading", level: 2, runs: [{ text: "Title" }] },
    { id: "e", type: "paragraph", runs: [] },
    { id: "c", type: "code", text: "x" },
    { id: "t", type: "table", header: true, rows: [[[{ text: "a" }]], [[{ text: "b" }]]] },
    { id: "d", type: "divider" },
    { id: "n1", type: "number", level: 0, runs: [{ text: "one" }] },
    { id: "n2", type: "number", level: 1, runs: [{ text: "two\nlines" }] },
  ];
  expect(parseMarkdown(blocksToMarkdown(blocks, { ids: true })).blocks).toEqual(blocks);
});

test("numbered lists are renumbered and nested with the marker width", () => {
  const blocks: Block[] = [
    { id: "a", type: "number", level: 0, runs: [{ text: "a" }] },
    { id: "b", type: "number", level: 1, runs: [{ text: "b" }] },
    { id: "c", type: "number", level: 0, runs: [{ text: "c" }] },
    { id: "d", type: "paragraph", runs: [{ text: "p" }] },
    { id: "e", type: "number", level: 0, runs: [{ text: "e" }] },
  ];
  expect(blocksToMarkdown(blocks)).toBe("1. a\n   1. b\n2. c\n\np\n\n1. e");
});

test("text that looks like block syntax is escaped", () => {
  const blocks: Block[] = [
    { id: "", type: "paragraph", runs: [{ text: "# not a heading" }] },
    { id: "", type: "paragraph", runs: [{ text: "1. not a list\n- nor this\n---" }] },
    { id: "", type: "paragraph", runs: [{ text: "> nor a quote" }] },
  ];
  expect(md(blocksToMarkdown(blocks))).toEqual(strip(blocks));
});
