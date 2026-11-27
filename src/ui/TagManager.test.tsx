import { cleanup, fireEvent, render, screen, within } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createWorkbook, tagColor } from "../core/index.ts";
import { collectTags, deleteTagOps, renameTagOps, tagNameError } from "./tags.ts";
import { TagManager } from "./TagManager.tsx";
import { fakeUi, Harness } from "./testing.tsx";
import { Spreadsheet } from "./Spreadsheet.tsx";
import { Toolbar } from "./Toolbar.tsx";

afterEach(cleanup);

const anchor = { left: 10, top: 10, right: 40, bottom: 38 };

function book() {
  const wb = createWorkbook();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        ["Item", "Status"],
        ["Rent", { tags: ["paid", "urgent"] }],
        ["Food", { tags: ["Urgent"] }],
        ["Car", { tags: ["open"] }],
        ["Gas", { tags: ["urgent", "open", "late"] }],
      ],
    },
    { op: "addTab", name: "Other" },
    { op: "set", tab: "Other", range: "A1", values: [[{ tags: ["elsewhere"] }]] },
  ]);
  wb.setActiveTab(wb.state.sheets[0]!.id);
  return wb;
}

const read = (wb: ReturnType<typeof book>, range: string) => wb.read(range).values;

function setup(readOnly = false) {
  const wb = book();
  const ui = fakeUi(wb, readOnly);
  const onClose = vi.fn();
  render(<Harness ui={ui} C={(p) => <TagManager {...p} anchor={anchor} onClose={onClose} />} />);
  return { wb, ui, onClose };
}

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("collectTags counts cells per tag on the tab (case-insensitive), by count then name", () => {
  expect(collectTags(book().activeSheet)).toEqual([
    { name: "urgent", count: 3 },
    { name: "open", count: 2 },
    { name: "late", count: 1 },
    { name: "paid", count: 1 },
  ]);
});

test("tagNameError rejects empty names and commas", () => {
  expect(tagNameError("  ")).toMatch(/Enter/);
  expect(tagNameError("a,b")).toMatch(/comma/);
  expect(tagNameError("ok")).toBe("");
});

test("rename merges duplicates, moves the colour override and is one undo step", () => {
  const wb = book();
  wb.apply([{ op: "setTagColor", tag: "urgent", color: "purple" }]);
  const before = wb.read("B2:B5").values;
  expect(wb.apply(renameTagOps(wb.activeSheet, "urgent", "Open")).ok).toBe(true);
  expect(read(wb, "B2:B5")).toEqual([["paid, Open"], ["Open"], ["open"], ["Open, late"]]);
  // "Open" is already a tag on the tab: it keeps its own colour.
  expect(wb.activeSheet.tagColors.Open).toBeUndefined();
  wb.undo();
  expect(read(wb, "B2:B5")).toEqual(before);

  wb.apply(renameTagOps(wb.activeSheet, "urgent", "asap"));
  expect(tagColor(wb.activeSheet, "asap")).toBe("purple");
  expect(read(wb, "B2:B3")).toEqual([["paid, asap"], ["asap"]]);
  expect(wb.read("A1", { tab: "Other" }).values).toEqual([["elsewhere"]]);
});

test("delete removes the tag everywhere on the tab and empties cells left without tags", () => {
  const wb = book();
  wb.apply(deleteTagOps(wb.activeSheet, "URGENT"));
  expect(read(wb, "B2:B5")).toEqual([["paid"], [null], ["open"], ["open, late"]]);
  wb.undo();
  expect(collectTags(wb.activeSheet)[0]).toEqual({ name: "urgent", count: 3 });
});

test("dialog lists tags with counts and coloured pills", () => {
  const { wb } = setup();
  const dialog = screen.getByRole("dialog", { name: "Manage tags" });
  const items = within(dialog).getAllByRole("listitem");
  expect(items.map((li) => li.textContent)).toEqual(["urgent3", "open2", "late1", "paid1"]);
  const pill = items[0]!.querySelector(".ss-tag")!;
  expect(pill.className).toBe(`ss-tag ss-tag-${tagColor(wb.activeSheet, "urgent")}`);
});

test("picking a swatch applies setTagColor and marks it", () => {
  const { wb } = setup();
  fireEvent.click(button("Colour of open"));
  fireEvent.click(button("teal"));
  expect(wb.activeSheet.tagColors.open).toBe("teal");
  expect(button("teal").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("open").className).toBe("ss-tag ss-tag-teal");
});

test("rename through the dialog: validation, Enter confirms, one undo step", () => {
  const { wb } = setup();
  fireEvent.click(button("Rename urgent"));
  const input = screen.getByRole("textbox", { name: "New name for urgent" }) as HTMLInputElement;
  fireEvent.input(input, { target: { value: "a, b" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByRole("alert").textContent).toMatch(/comma/);
  fireEvent.input(input, { target: { value: "hot" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(read(wb, "B2:B3")).toEqual([["paid, hot"], ["hot"]]);
  expect(screen.getByText("hot")).toBeTruthy();
  wb.undo();
  expect(read(wb, "B3")).toEqual([["Urgent"]]);
});

test("delete through the dialog", () => {
  const { wb } = setup();
  fireEvent.click(button("Delete late"));
  expect(read(wb, "B5")).toEqual([["urgent, open"]]);
  expect(screen.queryByText("late")).toBeNull();
});

test("readOnly: list shown, actions disabled", () => {
  const { wb } = setup(true);
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  for (const name of ["Colour of open", "Rename open", "Delete open"])
    expect(button(name).disabled).toBe(true);
  expect(collectTags(wb.activeSheet)).toHaveLength(4);
});

test("Escape closes and returns focus to the grid", () => {
  const { ui, onClose } = setup();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
  expect(ui.focusGrid).toHaveBeenCalled();
});

test("toolbar More actions opens Manage tags", () => {
  const ui = fakeUi(book());
  render(<Harness ui={ui} C={Toolbar} />);
  fireEvent.click(button("More actions"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Manage tags…" }));
  expect(screen.getByRole("dialog", { name: "Manage tags" })).toBeTruthy();
  expect(screen.queryByRole("menu")).toBeNull();
});

test("cell context menu offers Manage tags on tag cells only", () => {
  render(<Spreadsheet workbook={book()} />);
  const grid = screen.getByRole("grid");
  const cell = (r: number, c: number) =>
    grid.querySelector(`.ss-row[data-r="${r}"] [data-c="${c}"]`) as HTMLElement;
  fireEvent.contextMenu(cell(1, 0));
  expect(screen.queryByRole("menuitem", { name: "Manage tags…" })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.contextMenu(cell(1, 1));
  fireEvent.click(screen.getByRole("menuitem", { name: "Manage tags…" }));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
});
