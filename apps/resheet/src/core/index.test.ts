import { expect, test } from "vite-plus/test";
import pkg from "../../package.json" with { type: "json" };
import { VERSION } from "./index.ts";

test("VERSION matches package.json", () => {
  expect(VERSION).toBe(pkg.version);
});
