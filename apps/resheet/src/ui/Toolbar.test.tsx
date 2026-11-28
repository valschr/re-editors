import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createWorkbook } from "../core/index.ts";
import { Toolbar } from "./Toolbar.tsx";
import { fakeUi, Harness, select } from "./testing.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const item = (name: string | RegExp) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;

function setup(readOnly = false) {
  const wb = createWorkbook();
  const ui = fakeUi(wb, readOnly);
  const view = render(<Harness ui={ui} C={Toolbar} />);
  return { wb, ui, view };
}

test("undo and redo are enabled only when history allows", () => {
  const { wb } = setup();
  expect(btn("Undo").disabled).toBe(true);
  expect(btn("Redo").disabled).toBe(true);
  void act(() => void wb.apply([{ op: "set", range: "A1", values: [[1]] }]));
  expect(btn("Undo").disabled).toBe(false);
  fireEvent.click(btn("Undo"));
  expect(wb.read("A1").values[0]![0]).toBe(null);
  expect(btn("Redo").disabled).toBe(false);
  fireEvent.click(btn("Redo"));
  expect(wb.read("A1").values[0]![0]).toBe(1);
  expect(btn("Redo").disabled).toBe(true);
});

test("bold, italic and strikethrough toggle on the selection and reflect the active cell", () => {
  const { wb, ui, view } = setup();
  select(ui, 0, 0, 1, 1);
  const apply = vi.spyOn(ui, "apply");
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  expect(btn("Bold").getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(btn("Bold"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "format", range: "A1:B2", bold: true }]);
  expect(wb.read("B2").styles).toEqual({ B2: { bold: true } });
  expect(btn("Bold").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(btn("Bold"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "format", range: "A1:B2", bold: false }]);
  fireEvent.click(btn("Italic"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "format", range: "A1:B2", italic: true }]);
  fireEvent.click(btn("Strikethrough"));
  expect(apply).toHaveBeenLastCalledWith([{ op: "format", range: "A1:B2", strike: true }]);
  expect(wb.read("A1").styles).toEqual({ A1: { italic: true, strike: true } });
  expect(btn("Strikethrough").getAttribute("aria-pressed")).toBe("true");
  expect(ui.focusGrid).toHaveBeenCalled();
});

test("filter opens the filter menu for the active cell's column", () => {
  const { ui, view } = setup();
  select(ui, 3, 2);
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(btn("Filter column C"));
  expect(ui.openFilterMenu).toHaveBeenCalledTimes(1);
  expect(ui.openFilterMenu.mock.calls[0]![0]).toBe(2);
});

test("sort menu sorts the active column and removes the sort", () => {
  const { wb, ui, view } = setup();
  select(ui, 1, 1);
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(btn("Sort column B"));
  expect(item("Remove sort").disabled).toBe(true);
  fireEvent.click(item(/A → Z/));
  expect(wb.activeSheet.sort).toEqual({ col: 1, dir: "asc" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(btn("Sort column B"));
  fireEvent.click(item(/Z → A/));
  expect(wb.activeSheet.sort).toEqual({ col: 1, dir: "desc" });
  fireEvent.click(btn("Sort column B"));
  fireEvent.click(item("Remove sort"));
  expect(wb.activeSheet.sort).toBeUndefined();
});

test("Escape closes a menu and returns focus to the grid", () => {
  const { ui } = setup();
  fireEvent.click(btn("Sort column A"));
  expect(screen.getByRole("menu")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(ui.focusGrid).toHaveBeenCalled();
});

test("convert to tags splits text cells, one set op per row", () => {
  const { wb, ui, view } = setup();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        ["Name", "Status", "N"],
        ["x", "open, urgent", 5],
        ["y", "paid", "=C2*2"],
      ],
    },
  ]);
  select(ui, 1, 1, 2, 2);
  const apply = vi.spyOn(ui, "apply");
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(btn("Convert to tags"));
  expect(apply).toHaveBeenCalledWith([
    { op: "set", range: "B2", values: [[{ tags: ["open", "urgent"] }]] },
    { op: "set", range: "B3", values: [[{ tags: ["paid"] }]] },
  ]);
  expect(wb.read("B2:C3").inputs).toEqual([
    [{ tags: ["open", "urgent"] }, 5],
    [{ tags: ["paid"] }, "=C2*2"],
  ]);
  // Nothing left to convert: no op, a message instead.
  apply.mockClear();
  fireEvent.click(btn("Convert to tags"));
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe("No text cells to convert");
});

test("convert to tags on whole columns keeps the header row", () => {
  const { wb, ui, view } = setup();
  wb.apply([{ op: "set", range: "A1", values: [["Status"], ["a,b"]] }]);
  select(ui, 0, 0, 0, 0, "cols");
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(btn("Convert to tags"));
  expect(wb.read("A1:A2").inputs).toEqual([["Status"], [{ tags: ["a", "b"] }]]);
});

test("more menu: row and column structure edits use the selection", () => {
  const { ui, view } = setup();
  select(ui, 2, 1, 3, 2); // B3:C4
  const apply = vi.spyOn(ui, "apply");
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  const cases: [RegExp, unknown][] = [
    [/Insert 2 rows above/, { op: "insertRows", at: 3, count: 2 }],
    [/Insert 2 rows below/, { op: "insertRows", at: 5, count: 2 }],
    [/Delete rows 3–4/, { op: "deleteRows", at: 3, count: 2 }],
    [/Insert 2 columns left/, { op: "insertCols", at: "B", count: 2 }],
    [/Insert 2 columns right/, { op: "insertCols", at: "D", count: 2 }],
    [/Delete columns B–C/, { op: "deleteCols", at: "B", count: 2 }],
    [/Clear selected cells/, { op: "clear", range: "B3:C4" }],
  ];
  for (const [name, op] of cases) {
    fireEvent.click(btn("More actions"));
    fireEvent.click(item(name));
    expect(apply).toHaveBeenLastCalledWith([op]);
    expect(apply.mock.results.at(-1)!.value.ok).toBe(true);
  }
});

test("row edits are disabled for whole-column selections and column edits for whole rows", () => {
  const { ui, view } = setup();
  select(ui, 0, 1, 0, 1, "cols");
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(btn("More actions"));
  expect(item(/rows? above/).disabled).toBe(true);
  expect(item(/Delete rows?/).disabled).toBe(true);
  expect(item(/column left/).disabled).toBe(false);
  fireEvent.click(btn("More actions"));
  select(ui, 1, 0, 1, 0, "rows");
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(btn("More actions"));
  expect(item(/row above/).disabled).toBe(false);
  expect(item(/columns? left/).disabled).toBe(true);
});

test("export CSV downloads the active tab as <tab>.csv", async () => {
  const { wb } = setup();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        ["a", 1],
        ["b, c", 2],
      ],
    },
  ]);
  let blob: Blob | undefined;
  const create = vi.fn((b: Blob) => {
    blob = b;
    return "blob:x";
  });
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.download).toBe("Sheet1.csv");
  });
  fireEvent.click(btn("More actions"));
  fireEvent.click(item("Export CSV"));
  expect(click).toHaveBeenCalledTimes(1);
  expect(await blob!.text()).toBe('a,1\n"b, c",2');
});

test("import CSV replaces the active tab through ui.apply", async () => {
  const { wb, ui, container } = { ...setup(), container: document.body };
  wb.apply([{ op: "set", range: "A1", values: [["old"], ["old2"], ["old3"]] }]);
  const apply = vi.spyOn(ui, "apply");
  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["x,1\ny,TRUE"], "data.csv", { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
  await waitFor(() => expect(apply).toHaveBeenCalled());
  expect(wb.read("A1:B3").inputs).toEqual([
    ["x", 1],
    ["y", true],
    [null, null],
  ]);
  // One undo step restores the old content.
  wb.undo();
  expect(wb.read("A1:A3").inputs).toEqual([["old"], ["old2"], ["old3"]]);
});

test("readOnly disables every editing control", () => {
  const wb = createWorkbook();
  wb.apply([{ op: "set", range: "A1", values: [["a"]] }]);
  const ui = fakeUi(wb, true);
  render(<Harness ui={ui} C={Toolbar} />);
  for (const name of [
    "Undo",
    "Redo",
    "Bold",
    "Italic",
    "Strikethrough",
    "Filter column A",
    "Sort column A",
    "Convert to tags",
  ])
    expect(btn(name).disabled).toBe(true);
  fireEvent.click(btn("More actions"));
  for (const name of [/row above/, /column left/, /Clear/, /Import/])
    expect(item(name).disabled).toBe(true);
  expect(item("Export CSV").disabled).toBe(false);
});
