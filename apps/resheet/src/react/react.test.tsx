import { createElement, act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vite-plus/test";
import { createWorkbook, Spreadsheet, type Op, type SpreadsheetHandle } from "./index.tsx";

// The plan's example batch (plan.md, "Agent interface").
const EXAMPLE: Op[] = [
  { op: "addTab", name: "Budget" },
  {
    op: "set",
    range: "A1",
    values: [
      ["Item", "Cost", "Status"],
      ["Rent", 1200, { tags: ["paid"] }],
      ["Food", 450, { tags: ["open", "urgent"] }],
    ],
  },
  { op: "set", range: "B4", values: [["=SUM(B2:B3)"]] },
  { op: "format", range: "A1:C1", bold: true },
  { op: "filter", column: "C", hasTag: "open" },
];

let root: Root | undefined;
let host: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host?.remove();
});

function mount(props: Parameters<typeof Spreadsheet>[0]) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Spreadsheet, props)));
}

test("mounts the Preact spreadsheet and forwards the handle", () => {
  const ref = createRef<SpreadsheetHandle>();
  const wb = createWorkbook();
  mount({ workbook: wb, height: 320, ref });

  const wrapper = host.querySelector("[data-resheet-react]");
  expect(wrapper).not.toBeNull();
  expect(wrapper!.childElementCount).toBeGreaterThan(0);

  const handle = ref.current!;
  expect(handle.workbook).toBe(wb);
  let result!: ReturnType<SpreadsheetHandle["apply"]>;
  act(() => {
    result = handle.apply(EXAMPLE);
  });
  expect(result.ok).toBe(true);

  const read = handle.read("A1:C4", { tab: "Budget" });
  expect(read.values.map((row) => row.slice(0, 2))).toEqual([
    ["Item", "Cost"],
    ["Rent", 1200],
    ["Food", 450],
    [null, 1650],
  ]);
  expect(read.inputs[2]![2]).toEqual({ tags: ["open", "urgent"] });
  expect(read.styles.A1).toEqual({ bold: true });
  expect(handle.snapshot().sheets.map((s) => s.name)).toEqual(["Sheet1", "Budget"]);
  // The handle drives the same workbook the app passed in.
  expect(wb.read("B4", { tab: "Budget" }).values).toEqual([[1650]]);
});

test("re-renders with new props and unmounts cleanly", () => {
  const ref = createRef<SpreadsheetHandle>();
  mount({ initialSnapshot: { version: 1, sheets: [{ name: "Data", cells: { A1: 1 } }] }, ref });
  const wb = ref.current!.workbook;
  expect(ref.current!.read("A1").values).toEqual([[1]]);

  act(() =>
    root!.render(
      createElement(Spreadsheet, {
        initialSnapshot: { version: 1, sheets: [{ name: "Data", cells: { A1: 1 } }] },
        className: "my-sheet",
        height: 300,
        ref,
      }),
    ),
  );
  expect(host.querySelector(".my-sheet")).not.toBeNull();
  // Same Preact tree, same workbook: state survives a React re-render.
  expect(ref.current!.workbook).toBe(wb);

  act(() => root!.unmount());
  root = undefined;
  expect(host.innerHTML).toBe("");
  expect(ref.current).toBeNull();
});
