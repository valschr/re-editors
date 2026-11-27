import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createWorkbook, formatValue } from "../core/index.ts";
import { isActive, shownDecimals } from "./NumberFormat.tsx";
import { fakeUi, Harness, select } from "./testing.tsx";
import { Toolbar } from "./Toolbar.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const btn = () => screen.getByRole("button", { name: "Number format" }) as HTMLButtonElement;
const radio = (name: string | RegExp) =>
  screen.getByRole("menuitemradio", { name }) as HTMLButtonElement;
const item = (name: string) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;

function setup(readOnly = false) {
  const wb = createWorkbook();
  wb.apply([
    {
      op: "set",
      range: "A1",
      values: [
        [1000.5, 2],
        [3, 4],
      ],
    },
  ]);
  const ui = fakeUi(wb, readOnly);
  const view = render(<Harness ui={ui} C={Toolbar} />);
  return { wb, ui, view };
}

test("the menu lists formats with samples and applies them to the selection", () => {
  const { wb, ui, view } = setup();
  select(ui, 0, 0, 1, 1);
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  const apply = vi.spyOn(ui, "apply");
  fireEvent.click(btn());
  expect(btn().getAttribute("aria-expanded")).toBe("true");
  expect(radio(/^General/).getAttribute("aria-checked")).toBe("true");
  expect(radio(/^Number/).textContent).toContain(formatValue(1000.12, { kind: "number" }));
  expect(radio(/^Date time/).textContent).toContain("2026-12-20 14:30");
  fireEvent.click(radio(/^Currency EUR/));
  expect(apply).toHaveBeenLastCalledWith([
    { op: "format", range: "A1:B2", numberFormat: "currency", currency: "EUR" },
  ]);
  expect(wb.read("B2").styles.B2).toEqual({ numFmt: { kind: "currency", currency: "EUR" } });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(ui.focusGrid).toHaveBeenCalled();
  expect(btn().getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(btn());
  expect(radio(/^Currency EUR/).getAttribute("aria-checked")).toBe("true");
  expect(radio(/^Currency USD/).getAttribute("aria-checked")).toBe("false");
  fireEvent.click(radio(/^General/));
  expect(wb.read("A1:B2").styles).toEqual({});
});

test("increase and decrease decimals step from the active cell's format", () => {
  const { wb, ui, view } = setup();
  select(ui, 0, 0, 0, 1);
  view.rerender(<Harness ui={ui} C={Toolbar} />);
  // General 1000.5 shows one decimal: increase gives a number format with 2.
  fireEvent.click(btn());
  fireEvent.click(item("Increase decimals"));
  expect(wb.read("A1:B1").styles).toEqual({
    A1: { numFmt: { kind: "number", decimals: 2 } },
    B1: { numFmt: { kind: "number", decimals: 2 } },
  });
  fireEvent.click(btn());
  fireEvent.click(item("Decrease decimals"));
  fireEvent.click(btn());
  fireEvent.click(item("Decrease decimals"));
  expect(wb.read("A1").styles.A1).toEqual({ numFmt: { kind: "number", decimals: 0 } });
  fireEvent.click(btn());
  expect(item("Decrease decimals").disabled).toBe(true);
  fireEvent.click(radio(/^Date ?2026-12-20$/));
  fireEvent.click(btn());
  expect(item("Increase decimals").disabled).toBe(true);
});

test("readOnly disables the number format button", () => {
  setup(true);
  expect(btn().disabled).toBe(true);
});

test("helpers: active preset and shown decimals", () => {
  expect(isActive(undefined, undefined)).toBe(true);
  expect(isActive({ kind: "currency", currency: "USD" }, { kind: "currency" })).toBe(true);
  expect(isActive({ kind: "currency", currency: "GBP" }, { kind: "currency" })).toBe(false);
  expect(isActive({ kind: "number" }, { kind: "number", decimals: 4 })).toBe(true);
  expect(shownDecimals(undefined, 1.25)).toBe(2);
  expect(shownDecimals(undefined, "x")).toBe(0);
  expect(shownDecimals({ kind: "percent" }, 0.5)).toBe(0);
  expect(shownDecimals({ kind: "currency", decimals: 3 }, 1)).toBe(3);
  expect(shownDecimals({ kind: "time" }, 0.5)).toBeUndefined();
});
