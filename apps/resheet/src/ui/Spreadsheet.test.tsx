import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { createRef } from "preact";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  type CellInput,
  createWorkbook,
  formatValue,
  type Op,
  type Workbook,
} from "../core/index.ts";
import { Spreadsheet } from "./Spreadsheet.tsx";
import type { SpreadsheetHandle, SpreadsheetProps } from "./types.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(seed: Op[] = [], props: SpreadsheetProps = {}) {
  const wb = createWorkbook();
  if (seed.length) expect(wb.apply(seed).ok).toBe(true);
  const ref = createRef<SpreadsheetHandle>();
  const view = render(<Spreadsheet workbook={wb} ref={ref} {...props} />);
  const grid = screen.getByRole("grid");
  void act(() => grid.focus());
  return { wb, ref, grid, view, ...helpers(wb, grid) };
}

function helpers(wb: Workbook, grid: HTMLElement) {
  return {
    key: (key: string, o: Partial<KeyboardEventInit> = {}) =>
      fireEvent.keyDown(grid, { key, ...o }),
    cell: (row: number, col: number) =>
      grid.querySelector(`.ss-row[data-r="${row}"] [data-c="${col}"]`) as HTMLElement,
    addr: () => (screen.getByLabelText("Cell address") as HTMLInputElement).value,
    bar: () => screen.getByLabelText("Cell contents") as HTMLInputElement,
    editor: () => screen.queryByLabelText("Edit cell") as HTMLInputElement | null,
    v: (a: string) => wb.read(a).values[0]![0],
    input: (a: string): CellInput => wb.read(a).inputs[0]![0]!,
  };
}

const type = (el: HTMLInputElement, value: string) => fireEvent.input(el, { target: { value } });

/** Dispatches a clipboard event with a DataTransfer stub; returns the data written. */
function clip(target: HTMLElement, kind: "copy" | "cut" | "paste", text = "") {
  const data = new Map<string, string>([["text/plain", text]]);
  const ev = new Event(kind, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", {
    value: {
      getData: (t: string) => data.get(t) ?? "",
      setData: (t: string, v: string) => data.set(t, v),
    },
  });
  void act(() => void target.dispatchEvent(ev));
  return data.get("text/plain");
}

describe("rendering", () => {
  test("height, roles and value types", () => {
    const { view, cell, grid } = setup(
      [
        {
          op: "set",
          range: "A1",
          values: [["text", 12.5, true, "=1/0", { tags: ["paid", "open"] }]],
        },
        { op: "format", range: "A1", bold: true, italic: true, strike: true },
      ],
      { height: 300 },
    );
    expect((view.container.firstElementChild as HTMLElement).style.height).toBe("300px");
    expect(grid.getAttribute("aria-activedescendant")).toBe(cell(0, 0).id);
    expect(cell(0, 0).className).toBe("ss-cell ss-b ss-i ss-s");
    expect(cell(0, 1).className).toContain("ss-num");
    expect(cell(0, 1).textContent).toBe("12.5");
    expect(cell(0, 2).className).toContain("ss-bool");
    expect(cell(0, 2).textContent).toBe("TRUE");
    expect(cell(0, 3).className).toContain("ss-err");
    expect(cell(0, 3).textContent).toBe("#DIV/0!");
    const pills = cell(0, 4).querySelectorAll(".ss-tag");
    expect([...pills].map((p) => p.textContent)).toEqual(["paid", "open"]);
    expect(pills[0]!.className).toMatch(/ss-tag-(gray|red|orange|yellow|green|teal|blue|purple)/);
    expect(cell(0, 0).getAttribute("aria-colindex")).toBe("2");
    expect(cell(0, 0).parentElement!.getAttribute("aria-rowindex")).toBe("2");
    expect(cell(0, 1).style.left).toBe("120px");
    expect(cell(0, 1).style.width).toBe("120px");
  });

  test("a 50,000 x 50 sheet renders only the visible window", () => {
    const { grid } = setup([{ op: "set", range: "AX50000", values: [["end"]] }]);
    expect(grid.getAttribute("aria-rowcount")).toBe("50001");
    expect(grid.querySelectorAll(".ss-row").length).toBeLessThan(60);
    expect(grid.querySelectorAll(".ss-cell").length).toBeLessThan(1000);
    // Scroll to the middle: the window follows.
    grid.scrollTop = 28 * 25_000;
    grid.scrollLeft = 120 * 30;
    fireEvent.scroll(grid);
    expect(grid.querySelector('.ss-row[data-r="25005"] [data-c="32"]')).not.toBeNull();
    expect(grid.querySelector('.ss-row[data-r="0"]')).toBeNull();
    expect(grid.querySelectorAll(".ss-row").length).toBeLessThan(60);
  });

  test("filtered views show stored row numbers and skip hidden rows", () => {
    const { key, addr, grid } = setup([
      { op: "set", range: "A1", values: [["H"], ["a"], ["b"], ["a"]] },
      { op: "filter", column: "A", equals: "a" },
    ]);
    const nums = [...grid.querySelectorAll(".ss-rh")].map((e) => e.textContent);
    expect(nums).toEqual(["1", "2", "4"]);
    key("ArrowDown");
    key("ArrowDown");
    expect(addr()).toBe("A4");
  });

  test("only changed rows re-render", () => {
    const { wb, cell } = setup([{ op: "set", range: "A1", values: [["x"], ["y"]] }]);
    const before = cell(1, 0);
    before.dataset.mark = "1";
    void act(() => void wb.apply([{ op: "set", range: "A1", values: [["z"]] }]));
    expect(cell(0, 0).textContent).toBe("z");
    expect(cell(1, 0)).toBe(before);
  });
});

describe("keyboard (editing table)", () => {
  test("arrows move, Shift extends; Tab and Enter move, Shift reverses", () => {
    const { key, addr } = setup();
    key("ArrowRight");
    key("ArrowDown");
    expect(addr()).toBe("B2");
    key("ArrowRight", { shiftKey: true });
    key("ArrowDown", { shiftKey: true });
    expect(addr()).toBe("B2:C3");
    key("ArrowLeft");
    expect(addr()).toBe("A2");
    key("Tab");
    expect(addr()).toBe("B2");
    key("Tab", { shiftKey: true });
    expect(addr()).toBe("A2");
    key("Enter");
    expect(addr()).toBe("A3");
    key("Enter", { shiftKey: true });
    expect(addr()).toBe("A2");
    key("ArrowUp");
    key("ArrowUp");
    expect(addr()).toBe("A1");
  });

  test("typing replaces the content; Enter commits and moves down", () => {
    const { key, editor, v, addr } = setup([{ op: "set", range: "A1", values: [["old"]] }]);
    key("4");
    expect(editor()!.value).toBe("4");
    type(editor()!, "42");
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(editor()).toBeNull();
    expect(v("A1")).toBe(42);
    expect(addr()).toBe("A2");
  });

  test("Tab commits and moves right; typed arrows commit too", () => {
    const { key, editor, v, addr } = setup();
    key("a");
    fireEvent.keyDown(editor()!, { key: "Tab" });
    expect(v("A1")).toBe("a");
    expect(addr()).toBe("B1");
    key("b");
    fireEvent.keyDown(editor()!, { key: "ArrowDown" });
    expect(v("B1")).toBe("b");
    expect(addr()).toBe("B2");
  });

  test("F2 and double-click edit the existing content; Escape cancels", () => {
    const { key, editor, v, cell } = setup([{ op: "set", range: "A1", values: [["=1+1"]] }]);
    key("F2");
    expect(editor()!.value).toBe("=1+1");
    type(editor()!, "=5");
    fireEvent.keyDown(editor()!, { key: "Escape" });
    expect(editor()).toBeNull();
    expect(v("A1")).toBe(2);
    fireEvent.dblClick(cell(0, 0));
    expect(editor()!.value).toBe("=1+1");
    // Arrow keys move the caret in F2 mode instead of committing.
    fireEvent.keyDown(editor()!, { key: "ArrowLeft" });
    expect(editor()).not.toBeNull();
  });

  test("Delete and Backspace clear the selected range in one undo step", () => {
    const { wb, key, v } = setup([
      {
        op: "set",
        range: "A1",
        values: [
          [1, 2],
          [3, 4],
        ],
      },
    ]);
    key("ArrowRight", { shiftKey: true });
    key("ArrowDown", { shiftKey: true });
    const spy = vi.spyOn(wb, "apply");
    key("Delete");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(wb.read("A1:B2").values).toEqual([
      [null, null],
      [null, null],
    ]);
    wb.undo();
    expect(v("B2")).toBe(4);
    key("Backspace");
    expect(v("B2")).toBe(null);
  });

  test("Ctrl/Cmd+Z undoes, Shift+Z and Y redo", () => {
    const { key, v } = setup();
    key("x");
    fireEvent.keyDown(screen.getByLabelText("Edit cell"), { key: "Enter" });
    expect(v("A1")).toBe("x");
    key("z", { ctrlKey: true });
    expect(v("A1")).toBe(null);
    key("z", { metaKey: true, shiftKey: true });
    expect(v("A1")).toBe("x");
    key("z", { metaKey: true });
    key("y", { ctrlKey: true });
    expect(v("A1")).toBe("x");
  });

  test("Ctrl/Cmd+B and I toggle bold and italic on the selection", () => {
    const { wb, key } = setup([{ op: "set", range: "A1", values: [[1, 2]] }]);
    key("ArrowRight", { shiftKey: true });
    key("b", { ctrlKey: true });
    expect(wb.read("A1:B1").styles).toEqual({ A1: { bold: true }, B1: { bold: true } });
    key("b", { metaKey: true });
    expect(wb.read("A1:B1").styles).toEqual({});
    key("i", { metaKey: true });
    expect(wb.read("A1").styles.A1).toEqual({ italic: true });
  });

  test("Ctrl/Cmd+A selects all", () => {
    const { key, addr } = setup();
    key("a", { metaKey: true });
    expect(addr()).toBe("A:Z");
  });
});

describe("mouse", () => {
  test("click-drag and Shift+click select ranges", () => {
    const { cell, addr } = setup();
    fireEvent.mouseDown(cell(0, 0));
    fireEvent.mouseOver(cell(2, 1));
    fireEvent.mouseUp(window);
    expect(addr()).toBe("A1:B3");
    fireEvent.mouseOver(cell(4, 4));
    expect(addr()).toBe("A1:B3");
    fireEvent.mouseDown(cell(1, 2), { shiftKey: true });
    expect(addr()).toBe("A1:C2");
    expect(document.querySelector(".ss-sel")).not.toBeNull();
  });

  test("header clicks select columns and rows; the corner selects all", () => {
    const { grid, addr } = setup();
    const head = (c: number) => grid.querySelector(`.ss-ch[data-c="${c}"]`)!;
    const gutter = (r: number) => grid.querySelector(`.ss-rh[data-r="${r}"]`)!;
    fireEvent.mouseDown(head(1));
    expect(addr()).toBe("B:B");
    expect(head(1).className).toContain("ss-hsel");
    fireEvent.mouseDown(head(3), { shiftKey: true });
    expect(addr()).toBe("B:D");
    fireEvent.mouseDown(gutter(2));
    expect(addr()).toBe("3:3");
    fireEvent.mouseOver(gutter(4));
    expect(addr()).toBe("3:5");
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(grid.querySelector(".ss-corner")!);
    expect(addr()).toBe("A:Z");
  });

  test("dragging a column border resizes with one setColWidth op", () => {
    const { wb, grid } = setup();
    const spy = vi.spyOn(wb, "apply");
    const handle = grid.querySelector('.ss-ch[data-c="1"] .ss-resize')!;
    fireEvent.pointerDown(handle, { clientX: 200 });
    fireEvent.pointerMove(window, { clientX: 230 });
    expect((grid.querySelector('.ss-ch[data-c="1"]') as HTMLElement).style.width).toBe("150px");
    fireEvent.pointerMove(window, { clientX: 260 });
    fireEvent.pointerUp(window);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toEqual([
      { op: "setColWidth", tab: "Sheet1", col: "B", width: 180 },
    ]);
    expect(wb.activeSheet.colWidths[1]).toBe(180);
    expect((grid.querySelector('.ss-ch[data-c="2"]') as HTMLElement).style.left).toBe("300px");
  });

  test("the header dropdown opens the filter menu", () => {
    setup([{ op: "set", range: "B1", values: [["h"], ["x"]] }]);
    fireEvent.click(screen.getByRole("button", { name: "Filter and sort column B" }));
    expect(screen.getByRole("radiogroup", { name: "Filter type" })).toBeTruthy();
  });
});

describe("clipboard", () => {
  test("copy writes TSV of the selection", () => {
    const { grid, key } = setup([
      {
        op: "set",
        range: "A1",
        values: [
          ["a", 1],
          [true, "=B1*2"],
        ],
      },
    ]);
    key("ArrowRight", { shiftKey: true });
    key("ArrowDown", { shiftKey: true });
    expect(clip(grid, "copy")).toBe("a\t1\nTRUE\t2");
  });

  test("internal paste keeps styles and shifts relative references", () => {
    const { grid, key, input, wb } = setup([
      { op: "set", range: "A1", values: [[1, "=A1*2"]] },
      { op: "format", range: "B1", bold: true },
    ]);
    key("ArrowRight");
    const text = clip(grid, "copy")!;
    key("ArrowDown");
    key("ArrowDown");
    clip(grid, "paste", text);
    expect(input("B3")).toBe("=A3*2");
    expect(wb.read("B3").styles.B3).toEqual({ bold: true });
  });

  test("cut clears the source; paste moves it without shifting", () => {
    const { grid, key, input } = setup([{ op: "set", range: "A1", values: [[1, "=A1*2"]] }]);
    key("ArrowRight");
    const text = clip(grid, "cut")!;
    expect(input("B1")).toBe(null);
    key("ArrowDown");
    clip(grid, "paste", text);
    expect(input("B2")).toBe("=A1*2");
  });

  test("external TSV from Excel or Sheets lands typed at the active cell", () => {
    const { grid, key, wb, addr } = setup();
    key("ArrowRight");
    key("ArrowDown");
    clip(grid, "paste", "Item\tCost\r\nRent\t1200\r\nPaid\tTRUE\r\n");
    expect(wb.read("B2:C4").values).toEqual([
      ["Item", "Cost"],
      ["Rent", 1200],
      ["Paid", true],
    ]);
    expect(addr()).toBe("B2:C4");
  });

  test("keyboard shortcuts fall back to navigator.clipboard", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    const readText = vi.fn(async () => "9");
    vi.stubGlobal("navigator", { clipboard: { writeText, readText } });
    const { key, v } = setup([{ op: "set", range: "A1", values: [[5]] }]);
    key("c", { ctrlKey: true });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(writeText).toHaveBeenCalledWith("5");
    key("ArrowDown");
    key("v", { metaKey: true });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(v("A2")).toBe(9);
    vi.unstubAllGlobals();
  });
});

describe("formula bar", () => {
  test("shows the active cell's input and edits it", () => {
    const { key, bar, v, addr, grid } = setup([{ op: "set", range: "A1", values: [["=2*3"]] }]);
    expect(bar().value).toBe("=2*3");
    fireEvent.focus(bar());
    type(bar(), "=2*4");
    expect((screen.getByLabelText("Edit cell") as HTMLInputElement).value).toBe("=2*4");
    fireEvent.keyDown(bar(), { key: "Enter" });
    expect(v("A1")).toBe(8);
    expect(addr()).toBe("A2");
    expect(document.activeElement).toBe(grid);
    key("ArrowUp");
    fireEvent.focus(bar());
    type(bar(), "nope");
    fireEvent.keyDown(bar(), { key: "Escape" });
    expect(v("A1")).toBe(8);
  });

  test("the address box jumps to a cell or another tab", () => {
    const { addr, wb } = setup([
      { op: "addTab", name: "Budget" },
      { op: "addTab", name: "Other" },
    ]);
    const box = screen.getByLabelText("Cell address") as HTMLInputElement;
    fireEvent.focus(box);
    type(box, "c5");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(addr()).toBe("C5");
    type(box, "Budget!B2:C3");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(wb.activeSheet.name).toBe("Budget");
    expect(addr()).toBe("B2:C3");
    type(box, "nonsense!!");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(wb.activeSheet.name).toBe("Budget");
  });

  test("clicking cells while editing a formula inserts references", () => {
    const { key, cell, editor, input, grid } = setup([
      { op: "set", range: "A1", values: [[1], [2], [3]] },
    ]);
    key("ArrowRight");
    key("=");
    type(editor()!, "=SUM(");
    fireEvent.mouseDown(cell(0, 0));
    fireEvent.mouseOver(cell(2, 0));
    fireEvent.mouseUp(window);
    expect(editor()!.value).toBe("=SUM(A1:A3");
    expect(grid.querySelectorAll(".ss-refbox").length).toBe(1);
    expect(grid.querySelector(".ss-mirror .ss-ref0")!.textContent).toBe("A1:A3");
    type(editor()!, "=SUM(A1:A3)");
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(input("B1")).toBe("=SUM(A1:A3)");
  });

  test("clicking a cell while editing plain text commits and selects it", () => {
    const { key, cell, editor, v, addr } = setup();
    key("h");
    fireEvent.mouseDown(cell(3, 2));
    expect(editor()).toBeNull();
    expect(v("A1")).toBe("h");
    expect(addr()).toBe("C4");
  });
});

describe("tags", () => {
  const seed: Op[] = [
    {
      op: "set",
      range: "A1",
      values: [["Status"], [{ tags: ["paid"] }], [{ tags: ["open", "urgent"] }]],
    },
  ];

  test("tag cells edit as comma-separated text", () => {
    const { key, editor, input } = setup(seed);
    key("ArrowDown");
    key("F2");
    expect(editor()!.value).toBe("paid");
    type(editor()!, "paid, late");
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(input("A2")).toEqual({ tags: ["paid", "late"] });
  });

  test("an empty cell in a tag column suggests the column's tags", () => {
    const { key, editor, input } = setup(seed);
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowDown");
    key("u");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["urgent"]);
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(editor()!.value).toBe("urgent, ");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["paid", "open"]);
    fireEvent.mouseDown(screen.getByRole("option", { name: "open" }));
    expect(editor()!.value).toBe("urgent, open, ");
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(input("A4")).toEqual({ tags: ["urgent", "open"] });
  });

  test("Escape first closes the suggestion list, then cancels the edit", () => {
    const { key, editor, input } = setup(seed);
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowDown");
    key("u");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(editor()!, { key: "Escape" });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(editor()!.value).toBe("u");
    // Enter now commits the typed text instead of completing.
    type(editor()!, "ur");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(editor()!, { key: "Escape" });
    fireEvent.keyDown(editor()!, { key: "Escape" });
    expect(editor()).toBeNull();
    expect(input("A4")).toBe(null);
  });
});

describe("selection summary", () => {
  test("shows sum, average and count for a multi-cell selection", () => {
    const { cell, wb } = setup([{ op: "set", range: "B1", values: [[10], [20], ["x"], [5]] }]);
    const summary = () => screen.queryByLabelText("Selection summary")?.textContent ?? null;
    fireEvent.mouseDown(cell(0, 1));
    fireEvent.mouseUp(window);
    expect(summary()).toBeNull(); // one cell
    fireEvent.mouseDown(cell(3, 1), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(summary()).toBe("Sum 35Avg 11.67Count 4");
    void act(() => void wb.apply([{ op: "set", range: "B3", values: [[15]] }]));
    expect(summary()).toBe("Sum 50Avg 12.5Count 4");
    fireEvent.mouseDown(cell(5, 3));
    fireEvent.mouseDown(cell(6, 4), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(summary()).toBeNull(); // empty cells only
  });
});

describe("context menu", () => {
  const seed: Op[] = [{ op: "set", range: "A1", values: [["H"], [1], [2], [3]] }];
  const items = () => screen.getAllByRole("menuitem").map((m) => m.textContent);
  const pick = (name: string) => fireEvent.click(screen.getByRole("menuitem", { name }));

  test("right-clicking a row number selects the row and offers row actions", () => {
    const { grid, addr, v } = setup(seed);
    fireEvent.contextMenu(grid.querySelector('.ss-rh[data-r="2"]')!);
    expect(addr()).toBe("3:3");
    expect(screen.getByRole("menu", { name: "Rows menu" })).toBeTruthy();
    expect(items()).toContain("Delete row 3");
    expect(items()).not.toContain("Delete column A");
    pick("Delete row 3");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(v("A3")).toBe(3);
    fireEvent.contextMenu(grid.querySelector('.ss-rh[data-r="1"]')!);
    pick("Insert row above");
    expect(v("A2")).toBe(null);
    expect(v("A3")).toBe(1);
  });

  test("right-clicking inside a multi-row selection keeps it", () => {
    const { grid, addr, v } = setup(seed);
    fireEvent.mouseDown(grid.querySelector('.ss-rh[data-r="1"]')!);
    fireEvent.mouseDown(grid.querySelector('.ss-rh[data-r="2"]')!, { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(grid.querySelector('.ss-rh[data-r="2"]')!);
    expect(addr()).toBe("2:3");
    pick("Delete rows 2–3");
    expect(v("A2")).toBe(3);
  });

  test("column header menu has column, sort and filter actions", () => {
    const { wb, grid, addr } = setup(seed);
    fireEvent.contextMenu(grid.querySelector('.ss-ch[data-c="0"]')!);
    expect(addr()).toBe("A:A");
    expect(items()).toEqual(
      expect.arrayContaining(["Insert column left", "Delete column A", "Sort A Z → A"]),
    );
    expect(items()).not.toContain("Delete row 1");
    pick("Sort A Z → A");
    expect(wb.activeSheet.sort).toEqual({ col: 0, dir: "desc" });
  });

  test("cell menu offers rows and columns; Escape closes; read-only disables edits", () => {
    const { grid, cell, addr } = setup(seed, { readOnly: true });
    fireEvent.contextMenu(cell(3, 1));
    expect(addr()).toBe("B4");
    expect(items()).toEqual(expect.arrayContaining(["Insert row above", "Insert column left"]));
    expect(screen.getByRole("menuitem", { name: "Delete row 4" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("menuitem", { name: "Copy" })).toHaveProperty("disabled", false);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(grid);
  });
});

describe("function autocomplete", () => {
  const names = () => screen.queryAllByRole("option").map((o) => o.textContent);

  test('"=" lists every function; typing narrows it; Enter inserts NAME(', () => {
    const { key, editor, input } = setup([{ op: "set", range: "A1", values: [[2], [4]] }]);
    key("ArrowDown");
    key("ArrowDown");
    key("=");
    expect(names()).toContain("AVG");
    expect(names().length).toBeGreaterThan(40);
    // Nothing is highlighted yet, so Enter would commit; type to narrow.
    type(editor()!, "=av");
    expect(names()).toEqual(["AVERAGE", "AVERAGEIF", "AVG"]);
    fireEvent.keyDown(editor()!, { key: "ArrowDown" });
    fireEvent.keyDown(editor()!, { key: "ArrowDown" });
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(editor()!.value).toBe("=AVG(");
    expect(names()).toEqual([]);
    type(editor()!, "=AVG(A1:A2");
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(input("A3")).toBe("=AVG(A1:A2)"); // missing ")" added on commit
  });

  test("Tab and click complete; references and Escape close the list", () => {
    const { key, editor } = setup();
    key("=");
    type(editor()!, "=SUM(A1,ro");
    fireEvent.keyDown(editor()!, { key: "Tab" });
    expect(editor()!.value).toBe("=SUM(A1,ROUND(");
    type(editor()!, "=A1+m");
    fireEvent.mouseDown(screen.getByRole("option", { name: "MAX" }));
    expect(editor()!.value).toBe("=A1+MAX(");
    type(editor()!, "=A1");
    expect(names()).toEqual([]);
    type(editor()!, "=s");
    expect(names().length).toBeGreaterThan(0);
    fireEvent.keyDown(editor()!, { key: "Escape" });
    expect(names()).toEqual([]);
    expect(editor()!.value).toBe("=s");
  });
});

describe("filtered and sorted views act on displayed rows only", () => {
  // Sorted Z→A the display is: 1 H, 4 c, 2 b, 3 a.
  const sorted: Op[] = [
    {
      op: "set",
      range: "A1",
      values: [
        ["H", "N"],
        ["b", 2],
        ["a", 3],
        ["c", 4],
      ],
    },
    { op: "sort", column: "A", dir: "desc" },
  ];
  const rows = (grid: HTMLElement) =>
    [...grid.querySelectorAll(".ss-rh")].map((e) => Number(e.textContent));
  /** Click a stored cell, then Shift+Down `n` times. */
  const pick = (t: ReturnType<typeof setup>, row: number, col: number, n = 1) => {
    fireEvent.mouseDown(t.cell(row, col));
    fireEvent.mouseUp(window);
    for (let i = 0; i < n; i++) t.key("ArrowDown", { shiftKey: true });
  };

  test("sorted: Delete clears only the two displayed rows, one op per run, one undo step", () => {
    const t = setup(sorted);
    expect(rows(t.grid).slice(0, 5)).toEqual([1, 4, 2, 3, 5]);
    pick(t, 3, 0); // A4, then the row shown below it: A2
    // Overlay spans the two display rows; both gutter cells are tinted.
    const sel = t.grid.querySelector(".ss-sel") as HTMLElement;
    expect([sel.style.top, sel.style.height]).toEqual(["28px", "56px"]);
    const tinted = [...t.grid.querySelectorAll(".ss-rh.ss-hsel")].map((e) => e.textContent);
    expect(tinted).toEqual(["4", "2"]);
    const spy = vi.spyOn(t.wb, "apply");
    t.key("Delete");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toEqual([
      { op: "clear", tab: "Sheet1", range: "A2" },
      { op: "clear", tab: "Sheet1", range: "A4" },
    ]);
    expect(t.wb.read("A2:A4").values).toEqual([[null], ["a"], [null]]);
    t.wb.undo();
    expect(t.wb.read("A2:A4").values).toEqual([["b"], ["a"], ["c"]]);
  });

  test("sorted: Cmd+B and the toolbar format and clear only the displayed rows", () => {
    const t = setup(sorted);
    pick(t, 3, 0);
    t.key("b", { metaKey: true });
    expect(Object.keys(t.wb.read("A1:A4").styles).sort()).toEqual(["A2", "A4"]);
    fireEvent.click(screen.getByRole("button", { name: "Italic" }));
    expect(Object.keys(t.wb.read("A1:A4").styles).sort()).toEqual(["A2", "A4"]);
    expect(t.wb.read("A2").styles.A2).toEqual({ bold: true, italic: true });
    pick(t, 3, 0); // the sort keeps the same display, reselect
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear selected cells" }));
    expect(t.v("A3")).toBe("a");
    expect([t.v("A2"), t.v("A4")]).toEqual([null, null]);
  });

  test("sorted: copy gives display order; cut clears only those rows", () => {
    const t = setup(sorted);
    pick(t, 3, 0);
    t.key("ArrowRight", { shiftKey: true });
    expect(clip(t.grid, "copy")).toBe("c\t4\nb\t2");
    clip(t.grid, "cut");
    expect(t.wb.read("A2:B4").values).toEqual([
      [null, null],
      ["a", 3],
      [null, null],
    ]);
  });

  test("sorted: paste fills successive displayed rows; internal paste shifts per row", () => {
    const t = setup(sorted);
    pick(t, 3, 1, 0); // B4, displayed first
    clip(t.grid, "paste", "x\ny\nz");
    // Display order 4, 2, 3 receives x, y, z.
    expect(t.wb.read("B2:B4").values).toEqual([["y"], ["z"], ["x"]]);
    expect(t.addr()).toBe("B2:B4");
  });

  test("sorted: Convert to tags touches only the displayed rows", () => {
    const t = setup(sorted);
    pick(t, 3, 0);
    fireEvent.click(screen.getByRole("button", { name: "Convert to tags" }));
    expect(t.input("A4")).toEqual({ tags: ["c"] });
    expect(t.input("A2")).toEqual({ tags: ["b"] });
    expect(t.input("A3")).toBe("a");
  });

  const filtered: Op[] = [
    {
      op: "set",
      range: "A1",
      values: [
        ["H", "N"],
        ["a", 1],
        ["b", 2],
        ["a", 3],
        ["a", 4],
      ],
    },
    { op: "filter", column: "A", equals: "a" },
  ];

  test("filtered: Delete over a span skips hidden rows", () => {
    const t = setup(filtered);
    expect(rows(t.grid)).toEqual([1, 2, 4, 5]);
    pick(t, 1, 1, 2); // B2, B4, B5
    const spy = vi.spyOn(t.wb, "apply");
    t.key("Delete");
    expect(spy.mock.calls[0]![0]).toEqual([
      { op: "clear", tab: "Sheet1", range: "B2" },
      { op: "clear", tab: "Sheet1", range: "B4:B5" },
    ]);
    expect(t.wb.read("B2:B5").values).toEqual([[null], [2], [null], [null]]);
  });

  test("filtered: whole-column Delete leaves hidden rows alone", () => {
    const t = setup(filtered);
    fireEvent.mouseDown(t.grid.querySelector('.ss-ch[data-c="1"]')!);
    fireEvent.mouseUp(window);
    t.key("Delete");
    expect(t.wb.read("B1:B5").values).toEqual([[null], [null], [2], [null], [null]]);
    // Select all, Delete: the hidden row 3 survives entirely.
    t.key("a", { metaKey: true });
    t.key("Delete");
    expect(t.wb.read("A3:B3").values).toEqual([["b", 2]]);
    expect(t.v("A2")).toBe(null);
  });

  test("filtered: copy skips hidden rows; paste writes into displayed rows only", () => {
    const t = setup(filtered);
    pick(t, 1, 0, 1);
    t.key("ArrowRight", { shiftKey: true });
    expect(clip(t.grid, "copy")).toBe("a\t1\na\t3");
    pick(t, 1, 1, 0);
    clip(t.grid, "paste", "7\n8\n9");
    expect(t.wb.read("B2:B5").values).toEqual([[7], [2], [8], [9]]);
    expect(t.addr()).toBe("B2 (3R × 1C)");
  });

  test("filtered: toolbar row edits act on the active cell's stored row", () => {
    const t = setup(filtered);
    pick(t, 3, 0, 1); // A4 and A5
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const del = screen.getByRole("menuitem", { name: "Delete row 4" });
    const spy = vi.spyOn(t.wb, "apply");
    fireEvent.click(del);
    expect(spy.mock.calls[0]![0]).toEqual([{ op: "deleteRows", at: 4, count: 1 }]);
  });

  test("a filter that hides the selection collapses it to a shown cell", () => {
    const t = setup([{ op: "set", range: "A1", values: [["H"], ["a"], ["b"]] }]);
    t.key("ArrowDown");
    t.key("ArrowDown"); // A3 ("b")
    void act(() => void t.wb.apply([{ op: "filter", column: "A", equals: "a" }]));
    expect(t.addr()).toBe("A1");
    t.key("Delete");
    expect(t.v("A3")).toBe("b");
  });
});

describe("filtered and sorted views: navigation, paste, references, address box", () => {
  // Filter A = "a": displayed rows 1, 2, 4, 5 (row 3 hidden; empty rows 6+ hidden).
  const filtered: Op[] = [
    {
      op: "set",
      range: "A1",
      values: [
        ["H", "N"],
        ["a", 1],
        ["b", 2],
        ["a", 3],
        ["a", 4],
      ],
    },
    { op: "filter", column: "A", equals: "a" },
  ];
  const box = () => screen.getByLabelText("Cell address") as HTMLInputElement;
  const go = (text: string) => {
    fireEvent.focus(box());
    type(box(), text);
    fireEvent.keyDown(box(), { key: "Enter" });
  };

  test("selecting a hidden cell snaps to the next displayed row (else above)", () => {
    const t = setup(filtered);
    go("J3");
    expect(t.addr()).toBe("J4");
    t.key("x");
    expect(t.editor()).not.toBeNull();
    type(t.editor()!, "xy");
    fireEvent.keyDown(t.editor()!, { key: "Enter" });
    expect(t.v("J4")).toBe("xy");
    expect(t.v("J3")).toBe(null);
    expect(t.addr()).toBe("J5");
    void act(() => t.ref.current!.select("B3"));
    expect(t.addr()).toBe("B4");
    void act(() => t.ref.current!.select("C9")); // nothing displayed below: row 5
    expect(t.addr()).toBe("C5");
    t.key("F2");
    expect(t.editor()).not.toBeNull();
  });

  test("paste past the displayed rows continues after the last displayed stored row", () => {
    const t = setup([...filtered, { op: "set", range: "A7", values: [["b"]] }]);
    void act(() => t.ref.current!.select("B4"));
    clip(t.grid, "paste", "1\n2\n3\n4\n5");
    // B4, B5 are displayed; then rows 6, (7 holds hidden data: skipped), 8, 9.
    expect(t.wb.read("B3:B9").values).toEqual([[2], [1], [2], [3], [null], [4], [5]]);
    expect(t.v("A7")).toBe("b");
    expect(t.addr()).toBe("B4:B5");
  });

  test("committing an edit the filter hides moves to the next displayed row", () => {
    // Sort A asc + filter H = "y": display order 4, 5, 3, 8, 7.
    const t = setup([
      {
        op: "set",
        range: "A1",
        values: [["k"], [9], [3], [1], [2], [8], [5], [4]],
      },
      { op: "set", range: "H1", values: [["h"], ["n"], ["y"], ["y"], ["y"], ["n"], ["y"], ["y"]] },
      { op: "sort", column: "A", dir: "asc" },
      { op: "filter", column: "H", equals: "y" },
    ]);
    const order = () => [...t.grid.querySelectorAll(".ss-rh")].map((e) => Number(e.textContent));
    expect(order()).toEqual([1, 4, 5, 3, 8, 7]);
    void act(() => t.ref.current!.select("H3"));
    t.key("n");
    fireEvent.keyDown(t.editor()!, { key: "Enter" });
    expect(t.v("H3")).toBe("n");
    expect(t.addr()).toBe("H8");
    // Shift+Enter goes the other way: editing H8 so it hides lands on H5.
    t.key("n");
    fireEvent.keyDown(t.editor()!, { key: "Enter", shiftKey: true });
    expect(t.addr()).toBe("H5");
  });

  test("reference highlights cover the displayed rows of the range in sorted and filtered views", () => {
    const sorted: Op[] = [
      {
        op: "set",
        range: "A1",
        values: [
          ["H", "N"],
          ["b", 2],
          ["a", 3],
          ["c", 4],
        ],
      },
      { op: "sort", column: "A", dir: "desc" }, // display 1, 4, 2, 3
    ];
    const t = setup(sorted);
    void act(() => t.ref.current!.select("C1"));
    t.key("=");
    type(t.editor()!, "=SUM(B3:B4)");
    const ref = () => t.grid.querySelector(".ss-refbox") as HTMLElement | null;
    expect([ref()!.style.top, ref()!.style.height]).toEqual(["28px", "84px"]);
    cleanup();
    const f = setup(filtered);
    void act(() => f.ref.current!.select("C1"));
    f.key("=");
    type(f.editor()!, "=SUM(B3:B4)"); // row 3 hidden: only row 4 (display 2)
    const r2 = f.grid.querySelector(".ss-refbox") as HTMLElement;
    expect([r2.style.top, r2.style.height]).toEqual(["56px", "28px"]);
    type(f.editor()!, "=SUM(B3)");
    expect(f.grid.querySelector(".ss-refbox")).toBeNull();
  });

  test("the address box shows a contiguous run or the active cell and size", () => {
    const t = setup(filtered);
    void act(() => t.ref.current!.select("B2"));
    t.key("ArrowDown", { shiftKey: true });
    t.key("ArrowDown", { shiftKey: true });
    t.key("ArrowRight", { shiftKey: true });
    expect(t.addr()).toBe("B2 (3R × 2C)");
    t.key("ArrowUp", { shiftKey: true });
    t.key("ArrowUp", { shiftKey: true });
    t.key("ArrowDown"); // B4
    t.key("ArrowDown", { shiftKey: true });
    expect(t.addr()).toBe("B4:B5");
    go("A2:A5");
    expect(t.addr()).toBe("A2 (3R × 1C)");
    go("D4");
    expect(t.addr()).toBe("D4");
  });
});

describe("headers while editing a formula", () => {
  const head = (grid: HTMLElement, col: number) =>
    grid.querySelector(`.ss-ch[data-c="${col}"]`) as HTMLElement;
  const gut = (grid: HTMLElement, row: number) =>
    grid.querySelector(`.ss-rh[data-r="${row}"]`) as HTMLElement;

  test("column and row headers insert D:D / 3:3 references; dragging extends them", () => {
    const t = setup();
    void act(() => t.ref.current!.select("I3"));
    t.key("=");
    type(t.editor()!, "=SUM(");
    fireEvent.mouseDown(head(t.grid, 3));
    expect(t.editor()!.value).toBe("=SUM(D:D");
    fireEvent.mouseOver(head(t.grid, 5));
    fireEvent.mouseUp(window);
    expect(t.editor()!.value).toBe("=SUM(D:F");
    type(t.editor()!, "=SUM(D:F,");
    fireEvent.mouseDown(gut(t.grid, 2));
    fireEvent.mouseOver(gut(t.grid, 4));
    fireEvent.mouseUp(window);
    expect(t.editor()!.value).toBe("=SUM(D:F,3:5");
    type(t.editor()!, "=SUM(D:F,3:5)");
    fireEvent.keyDown(t.editor()!, { key: "Enter" });
    expect(t.input("I3")).toBe("=SUM(D:F,3:5)");
  });

  test("on another tab the reference is qualified; plain edits still commit", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "addTab", name: "Budget" }]);
    wb.setActiveTab(wb.state.sheets[0]!.id);
    render(<Spreadsheet workbook={wb} />);
    const grid = screen.getByRole("grid");
    const h = helpers(wb, grid);
    h.key("=");
    type(h.editor()!, "=SUM(");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Budget" }));
    fireEvent.click(screen.getByRole("tab", { name: "Budget" }));
    fireEvent.mouseDown(head(grid, 3));
    fireEvent.mouseUp(window);
    expect(h.bar().value).toBe("=SUM(Budget!D:D");
    fireEvent.keyDown(h.bar(), { key: "Escape" });
    expect(wb.activeSheet.name).toBe("Sheet1");
    // Not at a reference position: the header commits and selects as before.
    h.key("x");
    fireEvent.mouseDown(head(grid, 2));
    fireEvent.mouseUp(window);
    expect(h.v("A1")).toBe("x");
    expect(h.addr()).toBe("C:C");
  });
});

describe("scroll position per tab", () => {
  test("each tab keeps its own scroll; a new tab starts at the top left", () => {
    const t = setup([{ op: "addTab", name: "B" }]);
    const tab = (name: string) => screen.getByRole("tab", { name });
    fireEvent.click(tab("Sheet1"));
    t.grid.scrollTop = 560;
    t.grid.scrollLeft = 300;
    fireEvent.scroll(t.grid);
    fireEvent.click(tab("B"));
    expect([t.grid.scrollTop, t.grid.scrollLeft]).toEqual([0, 0]);
    t.grid.scrollTop = 112;
    fireEvent.scroll(t.grid);
    fireEvent.click(tab("Sheet1"));
    expect([t.grid.scrollTop, t.grid.scrollLeft]).toEqual([560, 300]);
    fireEvent.click(tab("B"));
    expect(t.grid.scrollTop).toBe(112);
  });
});

describe("cross-tab references while editing a formula", () => {
  const seed: Op[] = [
    { op: "addTab", name: "My Sheet" },
    {
      op: "set",
      range: "A1",
      values: [
        [1, 2],
        [3, 4],
      ],
    },
  ];
  const tab = (name: string) => screen.getByRole("tab", { name });

  function start() {
    const wb = createWorkbook();
    expect(wb.apply(seed).ok).toBe(true);
    wb.setActiveTab(wb.state.sheets[0]!.id);
    const view = render(<Spreadsheet workbook={wb} />);
    const grid = screen.getByRole("grid");
    const h = helpers(wb, grid);
    h.key("=");
    type(h.editor()!, "=SUM(");
    // The tab press must not take focus from the edit.
    expect(fireEvent.mouseDown(tab("My Sheet"))).toBe(false);
    fireEvent.click(tab("My Sheet"));
    return { wb, grid, view, ...h };
  }

  test("clicking a tab switches the view and keeps the edit in the formula bar", () => {
    const t = start();
    expect(t.wb.activeSheet.name).toBe("My Sheet");
    expect(t.editor()).toBeNull();
    expect(t.bar().value).toBe("=SUM(");
    fireEvent.mouseDown(t.cell(0, 0));
    fireEvent.mouseOver(t.cell(1, 1));
    fireEvent.mouseUp(window);
    expect(t.bar().value).toBe("=SUM('My Sheet'!A1:B2");
    expect(t.grid.querySelectorAll(".ss-refbox").length).toBe(1);
    type(t.bar(), "=SUM('My Sheet'!A1:B2)");
    fireEvent.keyDown(t.bar(), { key: "Enter" });
    expect(t.wb.activeSheet.name).toBe("Sheet1");
    expect(t.input("A1")).toBe("=SUM('My Sheet'!A1:B2)");
    expect(t.v("A1")).toBe(10);
    expect(t.addr()).toBe("A2");
    expect(t.wb.read("'My Sheet'!A1").values[0]![0]).toBe(1);
  });

  test("Escape cancels and returns to the original tab", () => {
    const t = start();
    fireEvent.mouseDown(t.cell(1, 0));
    expect(t.bar().value).toBe("=SUM('My Sheet'!A2");
    fireEvent.keyDown(t.bar(), { key: "Escape" });
    expect(t.wb.activeSheet.name).toBe("Sheet1");
    expect(t.v("A1")).toBe(null);
    expect(t.editor()).toBeNull();
  });

  test("a plain-text edit commits when switching tabs", () => {
    const wb = createWorkbook();
    wb.apply([{ op: "addTab", name: "B" }]);
    wb.setActiveTab(wb.state.sheets[0]!.id);
    render(<Spreadsheet workbook={wb} />);
    const h = helpers(wb, screen.getByRole("grid"));
    h.key("x");
    fireEvent.click(tab("B"));
    expect(wb.activeSheet.name).toBe("B");
    expect(wb.read("Sheet1!A1").values[0]![0]).toBe("x");
  });
});

describe("readOnly", () => {
  test("blocks editing, clearing, pasting and resizing", () => {
    const { key, editor, v, grid, bar, ref } = setup([{ op: "set", range: "A1", values: [[1]] }], {
      readOnly: true,
    });
    key("x");
    key("F2");
    expect(editor()).toBeNull();
    key("Delete");
    clip(grid, "paste", "5");
    key("b", { ctrlKey: true });
    expect(v("A1")).toBe(1);
    expect(bar().readOnly).toBe(true);
    expect(grid.querySelector(".ss-resize")).toBeNull();
    expect(clip(grid, "cut")).toBe("1");
    expect(v("A1")).toBe(1);
    // Undo and redo are blocked from the keyboard and the toolbar.
    void act(() => void ref.current!.apply({ op: "set", range: "A1", values: [[3]] }));
    key("z", { ctrlKey: true });
    expect(v("A1")).toBe(3);
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
    // The agent surface still works.
    expect(ref.current!.apply({ op: "set", range: "A1", values: [[2]] }).ok).toBe(true);
    expect(v("A1")).toBe(2);
    expect(ref.current!.undo()).toBe(true);
  });
});

describe("agent surface", () => {
  test("ref handle applies the plan's example and reads it back", () => {
    const ref = createRef<SpreadsheetHandle>();
    render(<Spreadsheet ref={ref} />);
    let res: unknown;
    void act(() => {
      res = ref.current!.apply([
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
      ]);
    });
    expect(res).toMatchObject({ ok: true });
    expect(ref.current!.read("Budget!A1:C4").values).toEqual([
      ["Item", "Cost", "Status"],
      ["Rent", 1200, "paid"],
      ["Food", 450, "open, urgent"],
      [null, 1650, null],
    ]);
    // The grid shows the Budget tab filtered: header row and Food.
    const grid = screen.getByRole("grid");
    expect([...grid.querySelectorAll(".ss-rh")].map((e) => e.textContent)).toEqual(["1", "3"]);
    expect(ref.current!.workbook.activeSheet.name).toBe("Budget");
    void act(() => ref.current!.select("B3"));
    expect((screen.getByLabelText("Cell address") as HTMLInputElement).value).toBe("B3");
    expect(ref.current!.undo()).toBe(true);
    expect(ref.current!.redo()).toBe(true);
    expect(ref.current!.snapshot().sheets.map((s) => s.name)).toEqual(["Sheet1", "Budget"]);
  });

  test("onChange gets a snapshot and the ops once per batch, only when given", () => {
    const wb = createWorkbook();
    const snap = vi.spyOn(wb, "snapshot");
    const { unmount } = render(<Spreadsheet workbook={wb} />);
    void act(() => void wb.apply([{ op: "set", range: "A1", values: [[1]] }]));
    expect(snap).not.toHaveBeenCalled();
    unmount();
    const onChange = vi.fn();
    render(<Spreadsheet workbook={wb} onChange={onChange} />);
    const ops: Op[] = [{ op: "set", range: "A1", values: [[2], [3]] }];
    void act(() => void wb.apply(ops));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].sheets[0].cells).toEqual({ A1: 2, A2: 3 });
    expect(onChange.mock.calls[0]![1]).toEqual(ops);
    void act(() => void wb.undo());
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe("freeze panes", () => {
  const pick = (name: string) => fireEvent.click(screen.getByRole("menuitem", { name }));
  const scroll = (grid: HTMLElement, t: number, l: number) => {
    grid.scrollTop = t;
    grid.scrollLeft = l;
    fireEvent.scroll(grid);
  };

  test("frozen rows and columns stay rendered in their panes while scrolling", () => {
    const { grid, cell } = setup([
      {
        op: "set",
        range: "A1",
        values: [
          ["H1", "H2"],
          ["a", "b"],
        ],
      },
      { op: "set", range: "AX50000", values: [["end"]] },
      { op: "freeze", rows: 2, cols: 1 },
    ]);
    const band = grid.querySelector(".ss-fr")!;
    expect(band.querySelector('.ss-fc .ss-row[data-r="0"] [data-c="0"]')!.textContent).toBe("H1");
    expect(band.querySelector('.ss-row[data-r="1"] [data-c="1"]')!.textContent).toBe("b");
    expect(grid.querySelector('.ss-head .ss-fc [data-c="0"]')!.textContent).toBe("A");
    // Dividers: the frozen band and the three frozen-column panes (head, band, body).
    expect(grid.querySelectorAll(".ss-fr").length).toBe(1);
    expect(grid.querySelectorAll(".ss-fc").length).toBe(3);
    scroll(grid, 28 * 25_000, 120 * 30);
    expect(cell(0, 0).closest(".ss-fr .ss-fc")).not.toBeNull();
    expect(cell(1, 0).textContent).toBe("a");
    expect(cell(0, 1)).toBeNull(); // scrolled out horizontally
    expect(cell(25_005, 0).closest(".ss-fc")).not.toBeNull();
    expect(cell(25_005, 32).closest(".ss-fc, .ss-fr")).toBeNull();
    expect(grid.querySelector('.ss-fr .ss-rh[data-r="1"]')).not.toBeNull();
    expect(grid.querySelectorAll(".ss-row").length).toBeLessThan(140);
  });

  test("freeze counts display positions in a sorted view", () => {
    const { grid } = setup([
      { op: "set", range: "A1", values: [["H"], [3], [2]] },
      { op: "sort", column: "A", dir: "asc" },
      { op: "freeze", rows: 2 },
    ]);
    const band = grid.querySelector(".ss-fr")!;
    expect([...band.querySelectorAll(".ss-rh")].map((e) => e.textContent)).toEqual(["1", "3"]);
  });

  test("row and column menus freeze and unfreeze; undo restores", () => {
    const { wb, grid } = setup([{ op: "set", range: "A1", values: [["H"], [1], [2]] }]);
    fireEvent.contextMenu(grid.querySelector('.ss-rh[data-r="2"]')!);
    expect(screen.queryByRole("menuitem", { name: "Unfreeze rows" })).toBeNull();
    pick("Freeze up to row 3");
    expect(wb.activeSheet.frozenRows).toBe(3);
    expect(grid.querySelectorAll(".ss-fr .ss-rh").length).toBe(3);
    fireEvent.contextMenu(grid.querySelector('.ss-ch[data-c="1"]')!);
    pick("Freeze up to column B");
    expect(wb.activeSheet.frozenCols).toBe(2);
    fireEvent.contextMenu(grid.querySelector('.ss-rh[data-r="0"]')!);
    pick("Unfreeze rows");
    expect(wb.activeSheet.frozenRows).toBe(0);
    expect(grid.querySelector(".ss-fr")).toBeNull();
    void act(() => void wb.undo());
    expect(wb.activeSheet.frozenRows).toBe(3);
    expect(grid.querySelector(".ss-fr")).not.toBeNull();
    fireEvent.contextMenu(grid.querySelector('.ss-ch[data-c="0"]')!);
    pick("Unfreeze columns");
    expect(wb.activeSheet.frozenCols).toBe(0);
  });

  test("toolbar toggles a frozen header row", () => {
    const { wb } = setup();
    const more = () => fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    more();
    pick("Freeze header row");
    expect(wb.activeSheet.frozenRows).toBe(1);
    more();
    pick("Unfreeze rows");
    expect(wb.activeSheet.frozenRows).toBe(0);
  });

  test("editing a frozen cell while scrolled", () => {
    const { grid, cell, editor, key, v } = setup([
      { op: "set", range: "A1", values: [["H"]] },
      { op: "freeze", rows: 1, cols: 1 },
    ]);
    scroll(grid, 28 * 300, 120 * 10);
    fireEvent.mouseDown(cell(0, 0));
    fireEvent.mouseUp(window);
    expect([grid.scrollTop, grid.scrollLeft]).toEqual([28 * 300, 120 * 10]);
    key("F2");
    expect(editor()!.closest(".ss-fr .ss-fc")).not.toBeNull();
    const box = editor()!.closest(".ss-editor") as HTMLElement;
    expect([box.style.top, box.style.left]).toEqual(["0px", "0px"]);
    type(editor()!, "Name");
    fireEvent.keyDown(editor()!, { key: "Enter" });
    expect(v("A1")).toBe("Name");
    // A2 is below the band: the body scrolls back so it is not hidden.
    expect(grid.scrollTop).toBe(0);
  });

  test("keyboard moves scroll cells out from under the frozen panes", () => {
    const { grid, cell, key } = setup([{ op: "freeze", rows: 2, cols: 1 }]);
    fireEvent.mouseDown(cell(10, 3));
    fireEvent.mouseUp(window);
    scroll(grid, 28 * 9, 120 * 3);
    key("ArrowUp");
    // Row 10 (display 9, canvas top 28 + 9 * 28) just clears the 28 px header and 2 frozen rows.
    expect(grid.scrollTop).toBe(28 + 9 * 28 - 28 - 56);
    key("ArrowLeft");
    // Column C (canvas x 48 + 240) just clears the gutter and frozen column A (120 px).
    expect(grid.scrollLeft).toBe(240 - 120);
    // Jumping into the frozen rows and columns does not scroll.
    key("ArrowUp", { ctrlKey: true });
    key("ArrowLeft", { ctrlKey: true });
    expect([grid.scrollTop, grid.scrollLeft]).toEqual([28 + 9 * 28 - 28 - 56, 240 - 120]);
  });
});

describe("number formats", () => {
  const enter = (t: ReturnType<typeof setup>, text: string) => {
    t.key(text[0]!);
    type(t.editor()!, text);
    fireEvent.keyDown(t.editor()!, { key: "Enter" });
  };

  test("the grid shows the formatted value, the editor and formula bar the raw input", () => {
    const t = setup([
      { op: "set", range: "A1", values: [[1234.5, 0.125, 46376]] },
      { op: "format", range: "A1", numberFormat: "currency", currency: "EUR" },
      { op: "format", range: "B1", numberFormat: "percent", decimals: 1 },
      { op: "format", range: "C1", numberFormat: "date" },
    ]);
    expect(t.cell(0, 0).textContent).toBe(
      formatValue(1234.5, { kind: "currency", currency: "EUR" }),
    );
    expect(t.cell(0, 0).className).toContain("ss-num");
    expect(t.cell(0, 1).textContent).toBe(formatValue(0.125, { kind: "percent", decimals: 1 }));
    expect(t.cell(0, 2).textContent).toBe("2026-12-20");
    expect(t.cell(0, 2).className).toContain("ss-num");
    expect(t.bar().value).toBe("1234.5");
    t.key("F2");
    expect(t.editor()!.value).toBe("1234.5");
  });

  test("typing $1,200 stores 1200 with a currency format in one undo step", () => {
    const t = setup();
    enter(t, "$1,200");
    expect(t.input("A1")).toBe(1200);
    expect(t.wb.read("A1").styles.A1).toEqual({
      numFmt: { kind: "currency", decimals: 2, currency: "USD" },
    });
    expect(t.cell(0, 0).textContent).toBe(formatValue(1200, { kind: "currency" }));
    expect(t.wb.undo()).toBe(true);
    expect(t.input("A1")).toBe(null);
    expect(t.wb.read("A1").styles).toEqual({});
  });

  test("typing 12% stores 0.12 as percent; a plain number keeps the cell's format", () => {
    const t = setup();
    enter(t, "12%");
    expect(t.input("A1")).toBe(0.12);
    expect(t.wb.read("A1").styles.A1).toEqual({ numFmt: { kind: "percent", decimals: 0 } });
    t.key("ArrowUp");
    enter(t, "0.5");
    expect(t.input("A1")).toBe(0.5);
    expect(t.cell(0, 0).textContent).toBe(formatValue(0.5, { kind: "percent" }));
    t.key("ArrowUp");
    enter(t, "5.5%");
    expect(t.input("A1")).toBe(0.055);
    expect(t.wb.read("A1").styles.A1).toEqual({ numFmt: { kind: "percent", decimals: 0 } });
  });

  test("Ctrl/Cmd+Shift+1, 4 and 5 set number, currency and percent", () => {
    const { wb, key } = setup([{ op: "set", range: "A1", values: [[1, 2]] }]);
    key("ArrowRight", { shiftKey: true });
    key("%", { ctrlKey: true, shiftKey: true });
    expect(wb.read("A1:B1").styles.B1).toEqual({ numFmt: { kind: "percent", decimals: 2 } });
    key("4", { metaKey: true, shiftKey: true });
    expect(wb.read("A1").styles.A1).toEqual({ numFmt: { kind: "currency", currency: "USD" } });
    key("!", { ctrlKey: true, shiftKey: true });
    expect(wb.read("A1").styles.A1).toEqual({ numFmt: { kind: "number" } });
  });
});

describe("fill handle", () => {
  const handle = () => document.querySelector(".ss-fillh") as HTMLElement | null;

  test("shown for a range, hidden for whole columns, while editing and when read-only", () => {
    const t = setup();
    fireEvent.mouseDown(t.cell(0, 0));
    fireEvent.mouseOver(t.cell(1, 1));
    fireEvent.mouseUp(window);
    expect(document.querySelectorAll(".ss-fillh")).toHaveLength(1);
    expect(handle()!.style.top).toBe(`${2 * 28 - 4}px`);
    t.key("F2");
    expect(handle()).toBeNull();
    t.key("Escape");
    fireEvent.keyDown(t.editor() ?? t.grid, { key: "Escape" });
    fireEvent.mouseDown(t.grid.querySelector('.ss-ch[data-c="1"]')!);
    expect(handle()).toBeNull();
    cleanup();
    setup([], { readOnly: true });
    expect(handle()).toBeNull();
  });

  test("dragging down continues a series in one undo step and selects the block", () => {
    const { wb, cell, addr, input } = setup([
      {
        op: "set",
        range: "A1",
        values: [
          [1, "=A1*2"],
          [2, "=A2*2"],
        ],
      },
      { op: "format", range: "A1:A2", bold: true },
    ]);
    fireEvent.mouseDown(cell(0, 0));
    fireEvent.mouseOver(cell(1, 1));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(handle()!);
    fireEvent.mouseOver(cell(4, 1));
    expect(document.querySelector(".ss-fillprev")).not.toBeNull();
    fireEvent.mouseUp(window);
    expect(document.querySelector(".ss-fillprev")).toBeNull();
    expect(wb.read("A3:B5").inputs).toEqual([
      [3, "=A3*2"],
      [4, "=A4*2"],
      [5, "=A5*2"],
    ]);
    expect(wb.read("A5").styles.A5).toEqual({ bold: true });
    expect(addr()).toBe("A1:B5");
    expect(wb.undo()).toBe(true);
    expect(input("A3")).toBeNull();
    expect(input("B5")).toBeNull();
  });

  test("dragging right fills along the row", () => {
    const { wb, cell } = setup([{ op: "set", range: "A1", values: [["Q1"]] }]);
    fireEvent.mouseDown(handle()!);
    fireEvent.mouseOver(cell(1, 3));
    fireEvent.mouseUp(window);
    expect(wb.read("A1:D1").inputs).toEqual([["Q1", "Q1", "Q1", "Q1"]]);
  });

  test("Escape cancels the drag", () => {
    const { wb, cell, key } = setup([{ op: "set", range: "A1", values: [[1]] }]);
    fireEvent.mouseDown(handle()!);
    fireEvent.mouseOver(cell(3, 0));
    key("Escape");
    expect(document.querySelector(".ss-fillprev")).toBeNull();
    fireEvent.mouseUp(window);
    expect(wb.read("A2:A4").inputs).toEqual([[null], [null], [null]]);
    expect(handle()).not.toBeNull();
  });

  test("a filtered view fills only the displayed rows", () => {
    const { wb, cell } = setup([
      {
        op: "set",
        range: "A1",
        values: [
          ["k", "v"],
          ["a", 1],
          ["b", 9],
          ["a", null],
        ],
      },
      { op: "filter", column: "A", equals: "a" },
    ]);
    fireEvent.mouseDown(cell(1, 1));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(handle()!);
    fireEvent.mouseOver(cell(3, 1));
    fireEvent.mouseUp(window);
    expect(wb.read("B2:B4").inputs).toEqual([[1], [9], [1]]);
  });

  test("double-click fills down as far as the column on the left", () => {
    const { wb, cell } = setup([
      { op: "set", range: "A1", values: [[1], [2], [3]] },
      { op: "set", range: "B1", values: [["=A1+1"]] },
    ]);
    fireEvent.mouseDown(cell(0, 1));
    fireEvent.mouseUp(window);
    fireEvent.dblClick(handle()!);
    expect(wb.read("B1:B4").inputs).toEqual([["=A1+1"], ["=A2+1"], ["=A3+1"], [null]]);
  });

  test("Ctrl+D fills down and Cmd+R fills right, one undo step each", () => {
    const { wb, cell, key, addr } = setup([
      { op: "set", range: "A1", values: [["=B1", 5]] },
      { op: "set", range: "C4", values: [[7]] },
    ]);
    fireEvent.mouseDown(cell(0, 0));
    fireEvent.mouseOver(cell(2, 1));
    fireEvent.mouseUp(window);
    key("d", { ctrlKey: true });
    expect(wb.read("A1:B3").inputs).toEqual([
      ["=B1", 5],
      ["=B2", 5],
      ["=B3", 5],
    ]);
    expect(addr()).toBe("A1:B3");
    // A single cell copies the one to its left.
    fireEvent.mouseDown(cell(3, 3));
    fireEvent.mouseUp(window);
    const ev = key("r", { metaKey: true });
    expect(ev).toBe(false); // default (reload) prevented
    expect(wb.read("D4").inputs).toEqual([[7]]);
    wb.undo();
    expect(wb.read("D4").inputs).toEqual([[null]]);
    wb.undo();
    expect(wb.read("A2:B3").inputs).toEqual([
      [null, null],
      [null, null],
    ]);
  });
});

describe("origins, undo scope and flash", () => {
  test("UI edits are tagged 'user' in onChange; handle edits carry their origin", () => {
    const onChange = vi.fn();
    const { ref, key } = setup([], { onChange });
    key("x");
    fireEvent.keyDown(screen.getByLabelText("Edit cell"), { key: "Enter" });
    void act(
      () =>
        void ref.current!.apply([{ op: "set", range: "B1", values: [[1]] }], { origin: "agent" }),
    );
    expect(onChange.mock.calls.map((c) => c[2])).toEqual([
      { source: "apply", origin: "user" },
      { source: "apply", origin: "agent" },
    ]);
  });

  test("undoScope 'user': Ctrl+Z skips agent edits and the toolbar follows", () => {
    const { ref, key, v } = setup([], { undoScope: "user" });
    const undoBtn = () => screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    void act(
      () =>
        void ref.current!.apply([{ op: "set", range: "B1", values: [["agent"]] }], {
          origin: "agent",
        }),
    );
    expect(undoBtn().disabled).toBe(true);
    key("m");
    fireEvent.keyDown(screen.getByLabelText("Edit cell"), { key: "Enter" });
    void act(
      () =>
        void ref.current!.apply([{ op: "set", range: "C1", values: [["agent2"]] }], {
          origin: "agent",
        }),
    );
    expect(undoBtn().disabled).toBe(false);
    key("z", { ctrlKey: true });
    expect(v("A1")).toBeNull();
    expect(v("B1")).toBe("agent");
    expect(v("C1")).toBe("agent2");
    expect(undoBtn().disabled).toBe(true);
    key("z", { ctrlKey: true, shiftKey: true });
    expect(v("A1")).toBe("m");
  });

  test("flash highlights ranges, also in a sorted view, and fades out", () => {
    vi.useFakeTimers();
    try {
      const { ref, grid } = setup([{ op: "set", range: "A1", values: [["H"], [3], [1], [2]] }]);
      const boxes = () => grid.querySelectorAll<HTMLElement>(".ss-flash");
      void act(() => ref.current!.flash(["A1", "Sheet1!B2:C3", "Nope!A1", "?"], { duration: 500 }));
      expect(boxes()).toHaveLength(2);
      expect(boxes()[1]!.style.animationDuration).toBe("500ms");
      void act(() => void vi.advanceTimersByTime(600));
      expect(boxes()).toHaveLength(0);
      void act(() => void ref.current!.apply([{ op: "sort", column: "A", dir: "asc" }]));
      void act(() => ref.current!.flash("A2"));
      // A2 holds 3: displayed last (under the header row) after sorting.
      expect(boxes()[0]!.style.top).toBe(`${3 * 28}px`);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("large pastes", () => {
  test("run through applyAsync and select the pasted block when done", async () => {
    const { wb, grid, addr, v } = setup();
    const text = Array.from({ length: 2500 }, (_, r) =>
      Array.from({ length: 10 }, (_, c) => r * 10 + c).join("\t"),
    ).join("\n");
    clip(grid, "paste", text);
    expect(v("A1")).toBeNull(); // still running
    expect(!wb.apply([{ op: "set", range: "Z1", values: [[1]] }]).ok).toBe(true); // busy meanwhile
    // Batches queue: an empty one resolves after the paste has committed.
    await act(async () => void (await wb.applyAsync([])));
    expect(v("A1")).toBe(0);
    expect(v("J2500")).toBe(24_999);
    expect(addr()).toBe("A1:J2500");
    expect(wb.undo()).toBe(true);
    expect(v("A1")).toBeNull();
  });
});
