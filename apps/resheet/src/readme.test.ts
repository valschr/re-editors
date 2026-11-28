import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { AGENT_GUIDE } from "./core/guide.ts";

test("README contains the current AGENT_GUIDE (run `vp run readme:guide`)", () => {
  const readme = readFileSync("README.md", "utf8"); // vitest runs from the repo root;
  expect(readme).toContain(`\`\`\`text\n${AGENT_GUIDE}\n\`\`\``);
});
