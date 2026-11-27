import { describe, expect, test } from "vite-plus/test";
import { formatComputed, formatNumber, formatValue } from "./format.ts";
import type { NumFmt } from "./model.ts";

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

describe("formatValue", () => {
  test.each([
    [1234.567, { kind: "number" }, "1,234.57"],
    [1234.567, { kind: "number", decimals: 0 }, "1,235"],
    [-0.5, { kind: "number", decimals: 3 }, "-0.500"],
    [0.125, { kind: "percent" }, "13%"],
    [0.125, { kind: "percent", decimals: 1 }, "12.5%"],
    [1200.5, { kind: "currency" }, "$1,200.50"],
    [-3, { kind: "currency", currency: "EUR" }, "-€3.00"],
    [5, { kind: "currency", currency: "GBP", decimals: 0 }, "£5"],
    [46376, { kind: "date" }, "2026-12-20"],
    [46376.75, { kind: "date" }, "2026-12-20"],
    [46376.6041666667, { kind: "datetime" }, "2026-12-20 14:30"],
    [46376.9999999, { kind: "datetime" }, "2026-12-21 00:00"],
    [0.6041666667, { kind: "time" }, "14:30"],
    [46376.25, { kind: "time" }, "06:00"],
    [1, { kind: "date" }, "1900-01-01"],
    [61, { kind: "date" }, "1900-03-01"],
  ] as [number, NumFmt, string][])("%d as %o = %s", (v, fmt, s) => {
    expect(formatValue(v, fmt, "en-US")).toBe(s);
  });

  test("non-numbers, no format and out-of-range dates fall back to general", () => {
    expect(formatValue(1234.5)).toBe("1234.5");
    expect(formatValue("x", { kind: "currency" }, "en-US")).toBe("x");
    expect(formatValue(true, { kind: "number" }, "en-US")).toBe("TRUE");
    expect(formatValue(null, { kind: "number" }, "en-US")).toBe("");
    expect(formatValue({ error: "#N/A" }, { kind: "percent" }, "en-US")).toBe("#N/A");
    expect(formatValue(-1, { kind: "date" }, "en-US")).toBe("-1");
    expect(formatValue(3e6, { kind: "datetime" }, "en-US")).toBe("3000000");
  });

  test("the locale applies to number, percent and currency only", () => {
    expect(formatValue(1234.5, { kind: "number" }, "de-DE")).toBe("1.234,50");
    expect(formatValue(46376, { kind: "date" }, "de-DE")).toBe("2026-12-20");
  });
});
