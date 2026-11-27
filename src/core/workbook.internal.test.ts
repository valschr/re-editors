// Defence in depth: unexpected exceptions while executing ops or recalculating
// roll the batch back and come back as an "internal" error result.
import { expect, test, vi } from "vite-plus/test";
import type { Op } from "./ops.ts";
import { createWorkbook } from "./workbook.ts";

const boom = vi.hoisted(() => ({ rewrite: false, update: false, rebuild: false }));

vi.mock("../formula/index.ts", async (importOriginal) => {
  const m = await importOriginal<typeof import("../formula/index.ts")>();
  return {
    ...m,
    rewriteFormula: (...a: Parameters<typeof m.rewriteFormula>) => {
      if (boom.rewrite) throw new Error("rewrite failed");
      return m.rewriteFormula(...a);
    },
    createEngine: (...a: Parameters<typeof m.createEngine>) => {
      const e = m.createEngine(...a);
      return {
        stats: e.stats,
        rebuild: () => {
          if (boom.rebuild) throw new Error("rebuild failed");
          return e.rebuild();
        },
        update: (keys: Parameters<typeof e.update>[0]) => {
          if (boom.update) throw new Error("update failed");
          return e.update(keys);
        },
      };
    },
  };
});

function setup() {
  boom.rewrite = boom.update = boom.rebuild = false;
  const wb = createWorkbook();
  wb.apply([{ op: "set", range: "A1", values: [[1, "=A1*2"]] }]);
  const events: unknown[] = [];
  wb.subscribe((e) => events.push(e));
  return { wb, events, before: wb.snapshot(), version: wb.version };
}

test.each<[string, keyof typeof boom, Op[], number, string]>([
  [
    "while executing an op",
    "rewrite",
    [
      { op: "set", range: "A1", values: [[5]] },
      { op: "insertRows", at: 1 },
    ],
    1,
    "ops[1]: internal error (rewrite failed); nothing was applied",
  ],
  [
    "in an incremental recalculation",
    "update",
    [{ op: "set", range: "A1", values: [[5]] }],
    -1,
    "batch: internal error (update failed); nothing was applied",
  ],
  [
    "in a rebuild",
    "rebuild",
    [
      { op: "set", range: "A1", values: [[5]] },
      { op: "addTab", name: "New" },
    ],
    -1,
    "batch: internal error (rebuild failed); nothing was applied",
  ],
])("an exception %s rolls the batch back", (_, which, ops, index, message) => {
  const { wb, events, before, version } = setup();
  boom[which] = true;
  const res = wb.apply(ops);
  expect(res).toEqual({
    ok: false,
    errors: [{ index, op: index < 0 ? ops : ops[index], code: "internal", message }],
  });
  boom[which] = false;
  expect(wb.snapshot()).toEqual(before);
  expect(wb.version).toBe(version);
  expect(events).toEqual([]);
  expect(wb.read("B1").values).toEqual([[2]]);
  // The undo stack is unchanged: undo still reverts the setup batch.
  expect(wb.undo()).toBe(true);
  expect(wb.read("A1:B1").values).toEqual([[null, null]]);
});

test("a failing recalculation during undo leaves state and history unchanged", () => {
  const { wb, before } = setup();
  boom.update = true;
  expect(wb.undo()).toBe(false);
  expect(wb.snapshot()).toEqual(before);
  boom.update = false;
  expect(wb.canUndo()).toBe(true);
  expect(wb.undo()).toBe(true);
  expect(wb.read("B1").values).toEqual([[null]]);
});
