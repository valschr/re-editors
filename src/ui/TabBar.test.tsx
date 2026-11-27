import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createWorkbook, type Workbook } from "../core/index.ts";
import { nextTabName, TabBar } from "./TabBar.tsx";
import { fakeUi, Harness } from "./testing.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const names = (wb: Workbook) => wb.state.sheets.map((s) => s.name);
const tab = (name: string) => screen.getByRole("tab", { name }) as HTMLButtonElement;
const item = (name: string) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;

/** Drag events with a pointer x (happy-dom's DragEvent ignores clientX). */
const dnd = (type: string, el: Element, clientX: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));

function setup(tabs = ["Sheet1"], readOnly = false) {
  const wb = createWorkbook();
  for (const t of tabs.slice(1)) wb.apply([{ op: "addTab", name: t }]);
  wb.setActiveTab(tabs[0]!);
  const ui = fakeUi(wb, readOnly);
  render(<Harness ui={ui} C={TabBar} />);
  return { wb, ui };
}

test("renders one tab per sheet with the active one selected", () => {
  setup(["Sheet1", "B", "C"]);
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Sheet1", "B", "C"]);
  expect(tab("Sheet1").getAttribute("aria-selected")).toBe("true");
  expect(tab("B").getAttribute("aria-selected")).toBe("false");
});

test("click activates a tab as view state (no undo step)", () => {
  const { wb, ui } = setup(["Sheet1", "B"]);
  const undoable = wb.canUndo();
  fireEvent.click(tab("B"));
  expect(wb.activeSheet.name).toBe("B");
  expect(tab("B").getAttribute("aria-selected")).toBe("true");
  expect(wb.canUndo()).toBe(undoable);
  expect(ui.focusGrid).toHaveBeenCalled();
});

test("add creates the next unused SheetN name", () => {
  const { wb } = setup(["Sheet1", "Sheet3"]);
  fireEvent.click(screen.getByRole("button", { name: "Add sheet" }));
  expect(names(wb)).toEqual(["Sheet1", "Sheet3", "Sheet4"]);
  expect(wb.activeSheet.name).toBe("Sheet4");
  fireEvent.click(screen.getByRole("button", { name: "Add sheet" }));
  expect(names(wb)).toEqual(["Sheet1", "Sheet3", "Sheet4", "Sheet5"]);
  expect(nextTabName(createWorkbook().state.sheets)).toBe("Sheet2");
});

test("double-click renames inline; Enter commits", () => {
  const { wb } = setup(["Sheet1", "B"]);
  fireEvent.dblClick(tab("B"));
  const input = screen.getByRole("textbox", { name: "Sheet name" }) as HTMLInputElement;
  expect(input.value).toBe("B");
  fireEvent.input(input, { target: { value: "Budget" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(names(wb)).toEqual(["Sheet1", "Budget"]);
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("Escape cancels a rename", () => {
  const { wb } = setup(["Sheet1", "B"]);
  fireEvent.dblClick(tab("B"));
  const input = screen.getByRole("textbox", { name: "Sheet name" });
  fireEvent.input(input, { target: { value: "Nope" } });
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.blur(input);
  expect(names(wb)).toEqual(["Sheet1", "B"]);
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a rejected rename keeps the input open and shows the error", () => {
  const { wb } = setup(["Sheet1", "B"]);
  fireEvent.dblClick(tab("B"));
  const input = screen.getByRole("textbox", { name: "Sheet name" });
  fireEvent.input(input, { target: { value: "sheet1" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(names(wb)).toEqual(["Sheet1", "B"]);
  expect(screen.getByRole("textbox").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("alert").textContent).toMatch(/already exists/);
});

test("context menu: rename, delete, move left and right", () => {
  const { wb } = setup(["Sheet1", "B", "C"]);
  fireEvent.contextMenu(tab("B"));
  expect(wb.activeSheet.name).toBe("B");
  fireEvent.click(item("Move left"));
  expect(names(wb)).toEqual(["B", "Sheet1", "C"]);

  fireEvent.contextMenu(tab("B"));
  expect(item("Move left").disabled).toBe(true);
  fireEvent.click(item("Move right"));
  expect(names(wb)).toEqual(["Sheet1", "B", "C"]);

  fireEvent.click(screen.getByRole("button", { name: "B options" }));
  fireEvent.click(item("Rename"));
  const input = screen.getByRole("textbox", { name: "Sheet name" });
  fireEvent.input(input, { target: { value: "Bee" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(names(wb)).toEqual(["Sheet1", "Bee", "C"]);

  fireEvent.contextMenu(tab("C"));
  expect(item("Move right").disabled).toBe(true);
  fireEvent.click(item("Delete"));
  expect(names(wb)).toEqual(["Sheet1", "Bee"]);
});

test("delete is disabled for the last tab", () => {
  setup();
  fireEvent.contextMenu(tab("Sheet1"));
  expect(item("Delete").disabled).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
});

test("drag and drop reorders tabs with moveTab", () => {
  const { wb, ui } = setup(["Sheet1", "B", "C"]);
  const apply = vi.spyOn(ui, "apply");
  // Every tab is 100px wide at x = 100 * index.
  const rects = new Map(["Sheet1", "B", "C"].map((n, i) => [n, i * 100]));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const x = rects.get(this.textContent ?? "") ?? 0;
    return { left: x, right: x + 100, top: 0, bottom: 30, width: 100, height: 30 } as DOMRect;
  });
  fireEvent.dragStart(tab("Sheet1"));
  dnd("dragover", tab("C"), 280); // right half of C -> slot 3
  expect(document.querySelector(".ss-drop-after")?.textContent).toBe("C");
  dnd("drop", tab("C"), 280);
  expect(apply).toHaveBeenLastCalledWith([{ op: "moveTab", tab: "Sheet1", index: 2 }]);
  expect(names(wb)).toEqual(["B", "C", "Sheet1"]);

  fireEvent.dragStart(tab("Sheet1"));
  dnd("dragover", tab("B"), 10); // left half of the first tab -> slot 0
  dnd("drop", tab("B"), 10);
  expect(names(wb)).toEqual(["Sheet1", "B", "C"]);
});

test("tab list follows workbook changes", () => {
  const { wb } = setup();
  void act(() => void wb.apply([{ op: "addTab", name: "New" }]));
  expect(tab("New").getAttribute("aria-selected")).toBe("true");
});

test("readOnly: activation works, editing is disabled", () => {
  const { wb } = setup(["Sheet1", "B"], true);
  expect((screen.getByRole("button", { name: "Add sheet" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(tab("B"));
  expect(wb.activeSheet.name).toBe("B");
  fireEvent.dblClick(tab("B"));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(tab("B").getAttribute("draggable")).not.toBe("true");
  fireEvent.contextMenu(tab("B"));
  for (const name of ["Rename", "Delete", "Move left", "Move right"])
    expect(item(name).disabled).toBe(true);
});
