import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { createWorkbook, type Op } from "../core/index.ts";
import { Spreadsheet } from "./Spreadsheet.tsx";
import type { SpreadsheetProps } from "./types.ts";

afterEach(cleanup);

const SEED: Op[] = [
  {
    op: "set",
    range: "A1",
    values: [
      ["Fruit", "Note"],
      ["apple", "red apple"],
      ["pear", "x"],
      ["Apple pie", "=A2"],
    ],
  },
];

function setup(props: SpreadsheetProps = {}, seed = SEED) {
  const wb = createWorkbook();
  expect(wb.apply(seed).ok).toBe(true);
  render(<Spreadsheet workbook={wb} {...props} />);
  const grid = screen.getByRole("grid");
  void act(() => grid.focus());
  const addr = () => (screen.getByLabelText("Cell address") as HTMLInputElement).value;
  const find = () => screen.queryByLabelText("Find") as HTMLInputElement | null;
  const rep = () => screen.queryByLabelText("Replace with") as HTMLInputElement | null;
  const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });
  const count = () => document.querySelector(".ss-find-count")!.textContent;
  return { wb, grid, addr, find, rep, type, count };
}

describe("find bar", () => {
  test("Cmd+F opens it, typing counts matches, Enter moves the selection", () => {
    const { grid, addr, find, type, count } = setup();
    expect(find()).toBeNull();
    fireEvent.keyDown(grid, { key: "f", metaKey: true });
    const q = find()!;
    expect(document.activeElement).toBe(q);
    type(q, "apple");
    expect(count()).toBe("4 found");
    fireEvent.keyDown(q, { key: "Enter" });
    expect(addr()).toBe("A2");
    expect(count()).toBe("1 of 4");
    fireEvent.keyDown(q, { key: "Enter" });
    expect(addr()).toBe("B2");
    fireEvent.keyDown(q, { key: "Enter" });
    fireEvent.keyDown(q, { key: "Enter" });
    expect(addr()).toBe("B4");
    expect(count()).toBe("4 of 4");
    fireEvent.keyDown(q, { key: "Enter" });
    expect(addr()).toBe("A2");
    fireEvent.keyDown(q, { key: "Enter", shiftKey: true });
    expect(addr()).toBe("B4");
    fireEvent.click(screen.getByRole("button", { name: "Match case" }));
    expect(count()).toBe("3 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Match entire cell" }));
    expect(count()).toBe("2 of 2");
    type(q, "zzz");
    expect(count()).toBe("No results");
  });

  test("matching cells are highlighted, the current one more strongly", () => {
    const { grid, find, type } = setup();
    const hits = () => document.querySelectorAll(".ss-findhit").length;
    const on = () => document.querySelectorAll(".ss-findhit.ss-on").length;
    fireEvent.keyDown(grid, { key: "f", metaKey: true });
    type(find()!, "apple");
    expect(hits()).toBe(4);
    expect(on()).toBe(0);
    fireEvent.keyDown(find()!, { key: "Enter" });
    expect(on()).toBe(1);
    type(find()!, "");
    expect(hits()).toBe(0);
    type(find()!, "pear");
    expect(hits()).toBe(1);
    fireEvent.keyDown(find()!, { key: "Escape" });
    expect(hits()).toBe(0);
  });

  test("Escape closes it and returns focus to the grid", () => {
    const { grid, find } = setup();
    fireEvent.keyDown(grid, { key: "f", ctrlKey: true });
    fireEvent.keyDown(find()!, { key: "Escape" });
    expect(find()).toBeNull();
    expect(document.activeElement).toBe(grid);
  });

  test("searches only displayed rows in a filtered view", () => {
    const { grid, find, type, count, addr } = setup({}, [
      ...SEED,
      { op: "filter", column: "A", contains: "apple" },
    ]);
    fireEvent.keyDown(grid, { key: "f", metaKey: true });
    type(find()!, "p");
    expect(count()).toBe("4 found");
    fireEvent.keyDown(find()!, { key: "Enter" });
    fireEvent.keyDown(find()!, { key: "Enter" });
    fireEvent.keyDown(find()!, { key: "Enter" });
    expect(addr()).toBe("A4");
  });

  test("Replace all is one undo step; Replace does the current match", () => {
    const { wb, grid, find, rep, type, count } = setup();
    fireEvent.keyDown(grid, { key: "h", metaKey: true });
    type(find()!, "apple");
    type(rep()!, "plum");
    fireEvent.click(screen.getByRole("button", { name: "Replace all" }));
    expect(count()).toBe("No results");
    expect(screen.getByText("Replaced 3")).toBeTruthy();
    expect(wb.read("A2:B4").inputs).toEqual([
      ["plum", "red plum"],
      ["pear", "x"],
      ["plum pie", "=A2"],
    ]);
    wb.undo();
    expect(wb.read("A2").values[0]![0]).toBe("apple");
    expect(wb.read("B2").values[0]![0]).toBe("red apple");

    type(find()!, "pear");
    type(rep()!, "7");
    fireEvent.keyDown(rep()!, { key: "Enter" }); // moves to the match
    fireEvent.keyDown(rep()!, { key: "Enter" }); // replaces it
    expect(wb.read("A3").inputs[0]![0]).toBe(7);
    expect(screen.getByText("Replaced 1")).toBeTruthy();
  });

  test("the toolbar menu opens find and replace", () => {
    const { rep } = setup();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Find and replace…" }));
    expect(rep()).not.toBeNull();
  });

  test("readOnly: find works, replace is disabled", () => {
    const { grid, find, rep, type, count, addr } = setup({ readOnly: true });
    fireEvent.keyDown(grid, { key: "h", metaKey: true });
    expect(find()).not.toBeNull();
    expect(rep()).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Toggle replace" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    type(find()!, "pear");
    expect(count()).toBe("1 found");
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(addr()).toBe("A3");
  });
});
