import { expect, test } from "vite-plus/test";
import { formatComputed, formatNumber } from "./format.ts";

test.each([
  [0, "0"],
  [42, "42"],
  [-3.5, "-3.5"],
  [0.1 + 0.2, "0.3"],
  [1 / 3, "0.333333333333333"],
  [1e21, "1E+21"],
  [1.5e-10, "1.5E-10"],
])("formatNumber(%d) = %s", (n, s) => {
  expect(formatNumber(n)).toBe(s);
});

test("formatComputed", () => {
  expect(formatComputed(null)).toBe("");
  expect(formatComputed(true)).toBe("TRUE");
  expect(formatComputed({ error: "#DIV/0!" })).toBe("#DIV/0!");
  expect(formatComputed("x")).toBe("x");
});
