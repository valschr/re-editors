import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, expect, test } from "vite-plus/test";
import { createWorkbook, type Op } from "../core/index.ts";
import { FilterChips, filterLabel } from "./FilterChips.tsx";
import { fakeUi, Harness } from "./testing.tsx";

afterEach(cleanup);

function setup(ops: Op[] = [], readOnly = false) {
  const wb = createWorkbook();
  wb.apply([{ op: "set", range: "A1", values: [["Item", "Cost", "Status"]] }, ...ops]);
  const ui = fakeUi(wb, readOnly);
  const view = render(<Harness ui={ui} C={FilterChips} />);
  return { wb, ui, view };
}

test("renders nothing without filters or sort", () => {
  const { view } = setup();
  expect(view.container.innerHTML).toBe("");
});

test("labels every filter kind", () => {
  const f = (kind: "equals" | "contains" | "gt" | "lt" | "hasTag" | "in", value: unknown) =>
    filterLabel({ col: 2, kind, value } as Parameters<typeof filterLabel>[0]);
  expect(f("hasTag", "open")).toBe('C: has tag "open"');
  expect(f("gt", 100)).toBe("C: > 100");
  expect(f("lt", 0.5)).toBe("C: < 0.5");
  expect(f("equals", "x")).toBe('C: = "x"');
  expect(f("equals", 7)).toBe("C: = 7");
  expect(f("contains", "ab")).toBe('C: contains "ab"');
  expect(f("in", ["a", 2, true])).toBe("C: is one of 3 values");
  expect(f("in", ["Done"])).toBe('C: = "Done"');
});

test("one chip per filter plus a sort chip; × removes each", () => {
  const { wb } = setup([
    { op: "filter", column: "C", hasTag: "open" },
    { op: "filter", column: "B", gt: 100 },
    { op: "sort", column: "B", dir: "desc" },
  ]);
  const items = screen.getAllByRole("listitem").map((e) => e.textContent);
  expect(items).toEqual(['C: has tag "open"', "B: > 100", "Sorted by B ↓"]);

  fireEvent.click(screen.getByRole("button", { name: "Remove filter B: > 100" }));
  expect(wb.activeSheet.filters.map((f) => f.col)).toEqual([2]);
  fireEvent.click(screen.getByRole("button", { name: "Remove sort" }));
  expect(wb.activeSheet.sort).toBeUndefined();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: 'Remove filter C: has tag "open"' }));
  expect(wb.activeSheet.filters).toEqual([]);
  expect(screen.queryByRole("list")).toBeNull();
});

test("clear filters removes all filters at once", () => {
  const { wb, ui } = setup([
    { op: "filter", column: "A", equals: "x" },
    { op: "filter", column: "B", lt: 3 },
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(wb.activeSheet.filters).toEqual([]);
  expect(ui.focusGrid).toHaveBeenCalled();
});

test("clicking a chip opens the filter menu for its column", () => {
  const { ui } = setup([{ op: "filter", column: "C", hasTag: "open" }]);
  const chip = screen.getByRole("button", { name: 'C: has tag "open"' });
  expect(chip.getAttribute("title")).toBe("Edit filter on column C (Status)");
  fireEvent.click(chip);
  expect(ui.openFilterMenu.mock.calls[0]![0]).toBe(2);
});

test("chips appear when a filter is added", () => {
  const { wb } = setup();
  void act(() => void wb.apply([{ op: "filter", column: "A", contains: "o" }]));
  expect(screen.getByRole("listitem").textContent).toBe('A: contains "o"');
});

test("readOnly hides the remove buttons", () => {
  setup(
    [
      { op: "filter", column: "A", equals: "x" },
      { op: "sort", column: "A", dir: "asc" },
    ],
    true,
  );
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
});
