import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createWorkbook } from "../core/index.ts";
import { columnInfo, FilterMenu } from "./FilterMenu.tsx";
import { fakeUi } from "./testing.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const anchor = { left: 10, top: 10, right: 40, bottom: 38, width: 30, height: 28 } as DOMRect;

function setup(
  col = 1,
  readOnly = false,
  extra: Parameters<ReturnType<typeof createWorkbook>["apply"]>[0] = [],
) {
  const wb = createWorkbook();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        ["Item", "Cost", "Status"],
        ["Rent", 1200, { tags: ["paid"] }],
        ["Food", 450, { tags: ["open", "urgent"] }],
        ["food", 80, { tags: ["Open"] }],
        ["Car", "=B2/4", null],
      ],
    },
  ]);
  wb.apply(extra);
  const ui = fakeUi(wb, readOnly);
  const apply = vi.spyOn(ui, "apply");
  const onClose = vi.fn();
  render(<FilterMenu ui={ui} version={0} col={col} anchor={anchor} onClose={onClose} />);
  return { wb, ui, apply, onClose };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } });
const type = (value: string) =>
  fireEvent.input(screen.getByRole("textbox", { name: "Value" }), { target: { value } });

test("columnInfo lists distinct displayed values (rows 2..N) and tags", () => {
  const wb = createWorkbook();
  wb.apply([
    { op: "set", range: "A1", values: [["H"], ["b"], ["B"], [2], [10], [{ tags: ["x", "y"] }]] },
  ]);
  const info = columnInfo(wb.activeSheet, 0);
  expect(info.values.map((v) => v.label)).toEqual(["2", "10", "b", "x, y"]);
  expect(info.values[0]!.value).toBe(2);
  expect(info.tags).toEqual(["x", "y"]);
  expect(info.truncated).toBe(false);
});

test("columnInfo caps the list", () => {
  const wb = createWorkbook();
  wb.apply([{ op: "set", range: "A2", values: Array.from({ length: 600 }, (_, i) => [i]) }]);
  const info = columnInfo(wb.activeSheet, 0);
  expect(info.values).toHaveLength(500);
  expect(info.truncated).toBe(true);
});

test("sort buttons and remove sort", () => {
  const { apply, onClose, ui } = setup();
  fireEvent.click(button(/A → Z/));
  expect(apply).toHaveBeenLastCalledWith([{ op: "sort", column: "B", dir: "asc" }]);
  expect(onClose).toHaveBeenCalled();
  expect(ui.focusGrid).toHaveBeenCalled();
  cleanup();
  const { wb } = setup(1, false, [{ op: "sort", column: "B", dir: "asc" }]);
  expect(button(/A → Z/).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button(/Z → A/));
  fireEvent.click(button(/Remove sort/));
  expect(wb.activeSheet.sort).toBeUndefined();
});

test("equals parses numbers, keeps text", () => {
  const { apply } = setup(0);
  choose("Condition", "equals");
  type("food");
  fireEvent.click(button("Apply"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "filter", column: "A", equals: "food" }]);
  cleanup();
  const s = setup(1);
  choose("Condition", "equals");
  type(" 450 ");
  fireEvent.click(button("Apply"));
  expect(s.apply).toHaveBeenLastCalledWith([{ op: "filter", column: "B", equals: 450 }]);
  expect(s.wb.visibleRows()).toEqual([0, 2]);
});

test("contains, greater than and less than", () => {
  const { apply } = setup(0);
  choose("Condition", "contains");
  type("oo");
  fireEvent.click(button("Apply"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "filter", column: "A", contains: "oo" }]);
  cleanup();
  const s = setup(1);
  choose("Condition", "gt");
  type("100");
  fireEvent.click(button("Apply"));
  expect(s.apply).toHaveBeenLastCalledWith([{ op: "filter", column: "B", gt: 100 }]);
  expect(s.wb.visibleRows()).toEqual([0, 1, 2, 4]);
  cleanup();
  const t = setup(1);
  choose("Condition", "lt");
  type("1e2");
  fireEvent.click(button("Apply"));
  expect(t.apply).toHaveBeenLastCalledWith([{ op: "filter", column: "B", lt: 100 }]);
});

test("greater than rejects non-numbers without applying", () => {
  const { apply, onClose } = setup(1);
  choose("Condition", "gt");
  type("abc");
  fireEvent.click(button("Apply"));
  expect(apply).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/number/);
});

test("tag columns offer the tag list for has tag", () => {
  const { apply, wb } = setup(2);
  const select = screen.getByRole("combobox", { name: "Condition" }) as HTMLSelectElement;
  expect(select.value).toBe("hasTag");
  const tags = screen.getByRole("combobox", { name: "Tag" }) as HTMLSelectElement;
  expect([...tags.options].map((o) => o.value)).toEqual(["open", "paid", "urgent"]);
  choose("Tag", "open");
  fireEvent.click(button("Apply"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "filter", column: "C", hasTag: "open" }]);
  expect(wb.visibleRows()).toEqual([0, 2, 3]);
});

test("filter by values builds an in filter from the checked values", () => {
  const { apply, wb } = setup(0);
  fireEvent.click(screen.getByRole("radio", { name: "By values" }));
  const boxes = () => screen.getAllByRole("checkbox") as HTMLInputElement[];
  // Select all + Car, Food (food is the same value), Rent
  expect(boxes().map((b) => b.parentElement!.textContent)).toEqual([
    "Select all",
    "Car",
    "Food",
    "Rent",
  ]);
  expect(boxes().every((b) => b.checked)).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Rent" }));
  fireEvent.click(button("Apply"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "filter", column: "A", in: ["Car", "Food"] }]);
  expect(wb.visibleRows()).toEqual([0, 2, 3, 4]);
});

test("value search narrows the list; select all toggles the matches", () => {
  const { apply } = setup(1);
  fireEvent.click(screen.getByRole("radio", { name: "By values" }));
  fireEvent.input(screen.getByRole("searchbox", { name: "Search values" }), {
    target: { value: "0" },
  });
  const labels = (screen.getAllByRole("checkbox") as HTMLInputElement[]).map(
    (b) => b.parentElement!.textContent,
  );
  expect(labels).toEqual(["Select all matches", "80", "300", "450", "1200"]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all matches" }));
  fireEvent.click(button("Apply"));
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/at least one/);
});

test("reflects the current filter and clears it", () => {
  const { apply, wb } = setup(0, false, [{ op: "filter", column: "A", in: ["Rent"] }]);
  expect(screen.getByRole("radio", { name: "By values" }).getAttribute("aria-checked")).toBe(
    "true",
  );
  expect((screen.getByRole("checkbox", { name: "Rent" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: "Food" }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(button("Clear filter"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "clearFilter", column: "A" }]);
  expect(wb.activeSheet.filters).toEqual([]);
  cleanup();
  setup(1, false, [{ op: "filter", column: "B", gt: 100 }]);
  expect((screen.getByRole("combobox", { name: "Condition" }) as HTMLSelectElement).value).toBe(
    "gt",
  );
  expect((screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement).value).toBe("100");
});

test("checking every value replaces an existing filter with no filter", () => {
  const { apply } = setup(0, false, [{ op: "filter", column: "A", in: ["Rent"] }]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
  fireEvent.click(button("Apply"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "clearFilter", column: "A" }]);
});

test("Escape closes and focuses the grid; an outside click just closes", () => {
  const { onClose, ui } = setup();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(ui.focusGrid).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(document.body);
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(ui.focusGrid).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(screen.getByRole("dialog"));
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("readOnly disables every control", () => {
  setup(1, true);
  for (const name of [/A → Z/, /Z → A/, /Remove sort/, "Clear filter", "Apply"])
    expect(button(name).disabled).toBe(true);
  expect((screen.getByRole("combobox", { name: "Condition" }) as HTMLSelectElement).disabled).toBe(
    true,
  );
});
