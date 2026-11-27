import { describe, expect, test } from "vite-plus/test";
import {
  parseClipboard,
  parseDelimited,
  serializeDelimited,
  sheetToRows,
  toClipboard,
} from "./csv.ts";
import { createSheet, putCell } from "./model.ts";

describe("parseDelimited", () => {
  test.each([
    ["", []],
    ["a", [["a"]]],
    [
      "a,b\nc,d",
      [
        ["a", "b"],
        ["c", "d"],
      ],
    ],
    [
      "a,b\r\nc,d\r\n",
      [
        ["a", "b"],
        ["c", "d"],
      ],
    ],
    ["a\rb\r", [["a"], ["b"]]],
    ["a,b\n", [["a", "b"]]],
    ["a\n\n", [["a"], [""]]],
    [
      "a,,\n,b",
      [
        ["a", "", ""],
        ["", "b"],
      ],
    ],
    ['"x, y","say ""hi"""', [["x, y", 'say "hi"']]],
    ['"line1\nline2\r\nline3",z', [["line1\nline2\r\nline3", "z"]]],
    ['"",""\n', [["", ""]]],
    ['"unterminated\n', [["unterminated\n"]]],
    ["﻿a,b", [["a", "b"]]],
  ])("comma %j", (text, rows) => {
    expect(parseDelimited(text, ",")).toEqual(rows);
  });

  test("auto-detect", () => {
    expect(parseDelimited("a\tb\nc\td")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parseDelimited("a\tb,c\nd")).toEqual([["a\tb", "c"], ["d"]]);
    expect(parseDelimited("a,b\nc\td", "auto")).toEqual([["a", "b"], ["c\td"]]);
    expect(parseDelimited("﻿a\tb")).toEqual([["a", "b"]]);
  });

  test("tab with quoted fields", () => {
    expect(parseDelimited('"a\tb"\t"c\nd"\n', "\t")).toEqual([["a\tb", "c\nd"]]);
  });
});

describe("serializeDelimited", () => {
  test("quotes only when needed", () => {
    expect(
      serializeDelimited(
        [
          ["a", "b,c", 'q"'],
          ["x\ny", "", "z\r"],
        ],
        ",",
      ),
    ).toBe('a,"b,c","q"""\n"x\ny",,"z\r"');
    expect(serializeDelimited([["a,b", "c\td"]], "\t")).toBe('a,b\t"c\td"');
  });
  test("round trip preserves quoted fields, commas and line breaks", () => {
    const rows = [
      ["Name", "Note", "Quote"],
      ["Smith, John", "line 1\nline 2", 'He said "hi"'],
      ["", "crlf\r\nhere", ",,,"],
      ["  spaced  ", "", '"'],
    ];
    for (const d of [",", "\t"] as const)
      expect(parseDelimited(serializeDelimited(rows, d), d)).toEqual(rows);
    expect(parseDelimited(serializeDelimited(rows, ","))).toEqual(rows);
  });
});

describe("sheetToRows", () => {
  test("empty sheet", () => {
    expect(sheetToRows(createSheet("s", "S"))).toEqual([]);
  });
  test("computed values, trimmed", () => {
    const s = createSheet("s", "S");
    putCell(s, 0, 0, { input: "Item" });
    putCell(s, 0, 2, { input: "Tags" });
    putCell(s, 1, 0, { input: 1.5 });
    putCell(s, 1, 1, { input: "=A2*2", value: 3 });
    putCell(s, 1, 2, { input: { tags: ["a", "b"] } });
    putCell(s, 2, 1, { input: "'=x" });
    putCell(s, 3, 0, { input: true });
    putCell(s, 3, 1, { input: "=1/0", value: { error: "#DIV/0!" } });
    putCell(s, 9, 9, { input: "", style: { bold: true } });
    expect(sheetToRows(s)).toEqual([
      ["Item", "", "Tags"],
      ["1.5", "3", "a, b"],
      ["", "=x", ""],
      ["TRUE", "#DIV/0!", ""],
    ]);
    expect(sheetToRows(s, { formulas: true })).toEqual([
      ["Item", "", "Tags"],
      ["1.5", "=A2*2", "a, b"],
      ["", "'=x", ""],
      ["TRUE", "=1/0", ""],
    ]);
  });
  test("sheet to CSV round trip", () => {
    const s = createSheet("s", "S");
    putCell(s, 0, 0, { input: "a,b" });
    putCell(s, 1, 1, { input: 'multi\nline "q"' });
    const csv = serializeDelimited(sheetToRows(s), ",");
    expect(csv).toBe('"a,b",\n,"multi\nline ""q"""');
    expect(parseDelimited(csv)).toEqual([
      ["a,b", ""],
      ["", 'multi\nline "q"'],
    ]);
  });
});

describe("clipboard", () => {
  test("Excel/Sheets TSV with trailing newline", () => {
    expect(parseClipboard("a\tb\r\n1\t2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseClipboard("one,two")).toEqual([["one,two"]]);
    expect(parseClipboard('"x\ny"\tz\n')).toEqual([["x\ny", "z"]]);
  });
  test("CRLF and lone CR inside quoted cells become LF", () => {
    expect(parseClipboard('"a\r\nb\rc"\t"d"\r\n1\t2\r\n')).toEqual([
      ["a\nb\nc", "d"],
      ["1", "2"],
    ]);
  });
  test("toClipboard", () => {
    expect(
      toClipboard([
        ["a", "b\nc"],
        ["1", "x,y"],
      ]),
    ).toBe('a\t"b\nc"\n1\tx,y');
    expect(parseClipboard(toClipboard([["a", "b\tc"]]))).toEqual([["a", "b\tc"]]);
  });
});
