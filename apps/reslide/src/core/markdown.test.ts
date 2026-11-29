import { expect, test } from "vite-plus/test";
import { listNumbers, paragraphsToMarkdown, parseParagraphs } from "./markdown.ts";

test("lines become paragraphs; markers make lists; indent sets level", () => {
  expect(parseParagraphs("Intro\n\n- a\n  * b\n\t\t- c\n1. one\n2) two\n      - deep")).toEqual([
    { runs: [{ text: "Intro" }] },
    { runs: [{ text: "a" }], list: "bullet" },
    { runs: [{ text: "b" }], list: "bullet", level: 1 },
    { runs: [{ text: "c" }], list: "bullet", level: 2 },
    { runs: [{ text: "one" }], list: "number" },
    { runs: [{ text: "two" }], list: "number" },
    { runs: [{ text: "deep" }], list: "bullet", level: 3 },
  ]);
});

test("inline marks", () => {
  expect(parseParagraphs("**b** *i* ~~s~~ `c` [l](https://x.dev)")[0]!.runs).toEqual([
    { text: "b", bold: true },
    { text: " " },
    { text: "i", italic: true },
    { text: " " },
    { text: "s", strike: true },
    { text: " " },
    { text: "c", code: true },
    { text: " " },
    { text: "l", link: "https://x.dev" },
  ]);
});

test("round trip, including list-like plain text", () => {
  for (const md of [
    "- Revenue **+12%**\n- Costs flat\n  - Hiring paused",
    "1. One\n2. Two\n  1. Sub\n3. Three",
    "\\- not a list\n1\\. nor this",
    "Text with \\*stars\\*",
  ])
    expect(paragraphsToMarkdown(parseParagraphs(md))).toBe(md);
});

test("list numbers count per level and reset", () => {
  const ps = parseParagraphs("1. a\n2. b\n  1. x\n  2. y\n3. c\nplain\n1. again");
  expect(listNumbers(ps)).toEqual([1, 2, 1, 2, 3, 0, 1]);
});
