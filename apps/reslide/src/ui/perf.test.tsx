// A rough happy-dom timing for the plan's scale target (200 slides, 50
// elements each). Real browser numbers are in DESIGN.md; this guards against
// regressions such as rendering every thumbnail.
import { cleanup } from "@testing-library/preact";
import { afterEach, expect, test } from "vite-plus/test";
import type { Op } from "../core/ops.ts";
import { setup, tick } from "./testing.tsx";

afterEach(cleanup);

test("200 slides × 50 elements: mount and slide switching stay fast", async () => {
  const ops: Op[] = [];
  for (let s = 0; s < 200; s++) {
    ops.push({
      op: "addSlide",
      id: `s-${s}`,
      layout: "title-body",
      content: { title: `Slide ${s + 1}`, body: "- One\n- Two" },
    });
    for (let e = 0; e < 48; e++)
      ops.push({
        op: "addElement",
        slide: `s-${s}`,
        type: e % 2 ? "shape" : "text",
        ...(e % 2 ? { shape: "rect" as const } : {}),
        x: (e % 8) * 230,
        y: 300 + Math.floor(e / 8) * 120,
        w: 200,
        h: 100,
        text: `Item ${e}`,
      } as Op);
  }
  const t0 = performance.now();
  const t = setup(ops);
  await tick();
  const mountMs = performance.now() - t0;
  const times: number[] = [];
  for (let i = 1; i <= 20; i++) {
    const a = performance.now();
    t.ref.current!.select(`s-${i * 9}`);
    await tick();
    times.push(performance.now() - a);
  }
  times.sort((a, b) => a - b);
  const median = times[10]!;
  console.log(
    `200×50: mount ${mountMs.toFixed(0)} ms, switch median ${median.toFixed(1)} ms, max ${times[19]!.toFixed(1)} ms (happy-dom)`,
  );
  expect(t.root.querySelectorAll(".sl-thumb").length).toBeLessThan(20);
  expect(median).toBeLessThan(200);
}, 30_000);
