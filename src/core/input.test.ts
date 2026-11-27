import { expect, test } from "vite-plus/test";
import { inputToEditText, parseTypedInput } from "./input.ts";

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
  ["1,000", "1,000"],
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
