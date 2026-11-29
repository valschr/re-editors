// 2,000 blocks (about 100 pages): first render and per-keystroke cost in
// happy-dom. Not a browser profile (no layout or paint); the numbers are logged
// for DESIGN.md and guarded loosely against regressions.

import { cleanup } from "@testing-library/preact";
import { afterEach, expect, test } from "vite-plus/test";
import { setup, tick } from "./testing.tsx";

afterEach(() => cleanup());

test("2,000 blocks render, and typing in block 1,500 stays cheap", async () => {
  const md = Array.from({ length: 2000 }, (_, i) =>
    i % 20 === 0
      ? `## Section ${i / 20 + 1}`
      : i % 7 === 0
        ? `- item ${i} with *emphasis*`
        : `Paragraph ${i} with **bold** text and a [link](https://x.y).`,
  ).join("\n\n");
  let t0 = performance.now();
  const t = setup(md);
  await tick();
  const renderMs = performance.now() - t0;
  expect(t.root.querySelectorAll("[data-dc-path]").length).toBe(2000);

  const id = t.doc.blocks[1500]!.id;
  t.caret(id, 3);
  const keys = 100;
  t0 = performance.now();
  for (let i = 0; i < keys; i++) {
    t.input("insertText", "x");
    await tick(); // let Preact commit, as a browser frame would
  }
  const perKey = (performance.now() - t0) / keys;
  console.log(
    `2,000 blocks: first render ${renderMs.toFixed(0)} ms; typing ${perKey.toFixed(2)} ms per keystroke (happy-dom)`,
  );
  expect(t.doc.getBlock(id)).toBeDefined();
  expect(perKey).toBeLessThan(50);
});
