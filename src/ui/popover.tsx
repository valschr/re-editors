// Shared chrome helpers: a fixed-position popover clamped to the viewport,
// menu items with arrow-key navigation, and selection bounds.

import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Bounds, parseRange, toBounds } from "../core/address.ts";
import type { UiController } from "./types.ts";

/** The parts of a DOMRect the popover needs. */
export interface Anchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const pointAnchor = (x: number, y: number): Anchor => ({
  left: x,
  top: y,
  right: x,
  bottom: y,
});

interface PopoverProps {
  anchor: Anchor;
  /** "escape" when closed with the Escape key, "outside" on a click elsewhere. */
  onClose: (reason: "escape" | "outside") => void;
  /** Clicks inside this element (usually the toggle button) do not close. */
  owner?: RefObject<Element | null>;
  label: string;
  role?: "menu" | "dialog";
  class?: string;
  children: ComponentChildren;
}

const GAP = 4;
const FOCUSABLE =
  "[role^=menuitem]:not(:disabled), input:not(:disabled), select:not(:disabled), button:not(:disabled)";
const MARGIN = 8;

export function Popover(p: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(p.onClose);
  useLayoutEffect(() => {
    closeRef.current = p.onClose;
  });
  const owner = p.owner;
  const { left, top, bottom } = p.anchor;
  const [pos, setPos] = useState({ left, top: bottom + GAP });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let y = bottom + GAP;
    if (y + h > vh - MARGIN && top - GAP - h >= MARGIN) y = top - GAP - h;
    setPos({
      left: Math.max(MARGIN, Math.min(left, vw - w - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, vh - h - MARGIN)),
    });
  }, [left, top, bottom]);

  useEffect(() => {
    // Move focus into the popover: first enabled menu item or control.
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, []);

  useEffect(() => {
    const down = (e: Event) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || owner?.current?.contains(t)) return;
      closeRef.current("outside");
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current("escape");
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [owner]);

  return (
    <div
      ref={ref}
      class={`ss-popover${p.class ? ` ${p.class}` : ""}`}
      role={p.role ?? "dialog"}
      aria-label={p.label}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onKeyDown={p.role === "menu" ? menuKeys : undefined}
    >
      {p.children}
    </div>
  );
}

/** A Popover with role="menu". */
export const Menu = (p: Omit<PopoverProps, "role">) => (
  <Popover {...p} role="menu" class={`ss-menu${p.class ? ` ${p.class}` : ""}`} />
);

function menuKeys(e: KeyboardEvent) {
  const items = [
    ...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(
      "[role^=menuitem]:not(:disabled)",
    ),
  ];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  let next: number;
  if (e.key === "ArrowDown") next = (i + 1) % items.length;
  else if (e.key === "ArrowUp") next = (i - 1 + items.length) % items.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = items.length - 1;
  else return;
  e.preventDefault();
  items[next]!.focus();
}

interface MenuItemProps {
  label: string;
  icon?: ComponentChildren;
  disabled?: boolean;
  onSelect: () => void;
}

export function MenuItem(p: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      class="ss-menu-item"
      disabled={p.disabled}
      onClick={p.onSelect}
    >
      <span class="ss-menu-icon">{p.icon}</span>
      {p.label}
    </button>
  );
}

export const MenuSeparator = () => <div class="ss-menu-sep" role="separator" />;

/** Inclusive 0-based bounds of the selection, clamped to the active sheet. */
export function selectionBounds(ui: UiController): Bounds & { whole?: "rows" | "cols" | "all" } {
  const sheet = ui.wb.activeSheet;
  const { anchor, focus, mode } = ui.selection;
  const range = parseRange(ui.selectedRange());
  const b: Bounds = range
    ? toBounds(range, sheet.rowCount, sheet.colCount)
    : {
        r1: Math.min(anchor.row, focus.row),
        c1: Math.min(anchor.col, focus.col),
        r2: Math.max(anchor.row, focus.row),
        c2: Math.max(anchor.col, focus.col),
      };
  b.r2 = Math.min(b.r2, Math.max(sheet.rowCount - 1, b.r1));
  b.c2 = Math.min(b.c2, Math.max(sheet.colCount - 1, b.c1));
  const cols = mode === "cols" || mode === "all" || !!range?.wholeCols;
  const rows = mode === "rows" || mode === "all" || !!range?.wholeRows;
  const whole = cols && rows ? "all" : cols ? "cols" : rows ? "rows" : undefined;
  return whole ? { ...b, whole } : b;
}
