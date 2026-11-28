import { expect, test } from "vite-plus/test";
import { inputToEditText, parseTypedInput, parseTypedInputFormatted } from "./input.ts";

test.each([
  ["", null],
  ["=SUM(A1:A2)", "=SUM(A1:A2)"],
  ["'007", "'007"],
  ["'=x", "'=x"],
  ["42", 42],
  ["-1.5", -1.5],
  ["1e3", 1000],
  [".5", 0.5],
  ["+5", 5],
  ["  12  ", 12],
  ["1,000", 1000],
  ["1,200", 1200],
  ["-1,234,567.89", -1234567.89],
  ["+12,345.", 12345],
  ["1,00", "1,00"],
  ["1,0000", "1,0000"],
  ["12,34,567", "12,34,567"],
  [",123", ",123"],
  ["1,234e3", "1,234e3"],
  ["5%", 0.05],
  ["12.5%", 0.125],
  ["1.1%", 0.011],
  ["-1,200%", -12],
  [" 50% ", 0.5],
  ["5 %", "5 %"],
  ["%", "%"],
  ["5%%", "5%%"],
  ["$5", "$5"],
  ["12abc", "12abc"],
  ["1e999", "1e999"],
  ["Infinity", "Infinity"],
  ["TRUE", true],
  ["false", false],
  [" True ", true],
  ["hello ", "hello "],
  ["-", "-"],
  [".", "."],
])("parseTypedInput(%j) = %j", (text, expected) => {
  expect(parseTypedInput(text)).toEqual(expected);
});

test("asTags", () => {
  expect(parseTypedInput("a, b ,, A, c", { asTags: true })).toEqual({ tags: ["a", "b", "c"] });
  expect(parseTypedInput(" , ", { asTags: true })).toBeNull();
  expect(parseTypedInput('=HASTAG(A1,"x")', { asTags: true })).toBe('=HASTAG(A1,"x")');
  // In a tag cell, everything (except formulas and forced text) becomes tags.
  expect(parseTypedInput("5", { asTags: true })).toEqual({ tags: ["5"] });
});

test("inputToEditText", () => {
  expect(inputToEditText(undefined)).toBe("");
  expect(inputToEditText(null)).toBe("");
  expect(inputToEditText({ tags: ["a", "b"] })).toBe("a, b");
  expect(inputToEditText(0.1 + 0.2)).toBe("0.3");
  expect(inputToEditText(true)).toBe("TRUE");
  expect(inputToEditText("'007")).toBe("'007");
  expect(inputToEditText("=A1")).toBe("=A1");
});

test("edit text round-trips through parseTypedInput", () => {
  for (const v of [12, -0.5, true, false, "'=x", "=A1+1", "text"])
    expect(parseTypedInput(inputToEditText(v))).toEqual(v);
  expect(parseTypedInput(inputToEditText({ tags: ["a", "b"] }), { asTags: true })).toEqual({
    tags: ["a", "b"],
  });
});

const cur = (currency: string) => ({ kind: "currency", decimals: 2, currency });

test.each([
  ["$1,200.50", { input: 1200.5, numFmt: cur("USD") }],
  ["-$5", { input: -5, numFmt: cur("USD") }],
  ["$-5", { input: -5, numFmt: cur("USD") }],
  ["$ 7", { input: 7, numFmt: cur("USD") }],
  ["€5", { input: 5, numFmt: cur("EUR") }],
  ["£3", { input: 3, numFmt: cur("GBP") }],
  ["1,200 €", { input: 1200, numFmt: cur("EUR") }],
  ["2.5€", { input: 2.5, numFmt: cur("EUR") }],
  ["12%", { input: 0.12, numFmt: { kind: "percent", decimals: 0 } }],
  ["12.5%", { input: 0.125, numFmt: { kind: "percent", decimals: 1 } }],
  [" -1,200% ", { input: -12, numFmt: { kind: "percent", decimals: 0 } }],
  ["2026-12-20", { input: 46376, numFmt: { kind: "date" } }],
  ["2026-12-20 14:30", { input: 46376 + 870 / 1440, numFmt: { kind: "datetime" } }],
  ["14:30", { input: 870 / 1440, numFmt: { kind: "time" } }],
  ["9:05:30", { input: (9 * 3600 + 5 * 60 + 30) / 86400, numFmt: { kind: "time" } }],
  // Not recognised: delegates to parseTypedInput.
  ["$", { input: "$" }],
  ["$$5", { input: "$$5" }],
  ["-$-5", { input: "-$-5" }],
  ["$1e3", { input: "$1e3" }],
  ["5%%", { input: "5%%" }],
  ["2026-02-30", { input: "2026-02-30" }],
  ["2026-13-01", { input: "2026-13-01" }],
  ["24:00", { input: "24:00" }],
  ["12:60", { input: "12:60" }],
  ["42", { input: 42 }],
  ["TRUE", { input: true }],
  ["'$5", { input: "'$5" }],
  ["=A1", { input: "=A1" }],
  ["", { input: null }],
])("parseTypedInputFormatted(%j)", (text, expected) => {
  expect(parseTypedInputFormatted(text)).toEqual(expected);
});

test("parseTypedInputFormatted with asTags makes tags", () => {
  expect(parseTypedInputFormatted("$5, 12%", { asTags: true })).toEqual({
    input: { tags: ["$5", "12%"] },
  });
});
