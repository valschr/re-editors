// Popovers: toolbar dropdowns, the context menu and the colour picker.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { COLOR_KEYS } from "../core/model.ts";
import type { ThemeTokens } from "../core/themes.ts";
import { ChevronDown } from "./icons.tsx";

/** Closes on a pointer down outside `ref` or on Escape. */
function useDismiss(open: boolean, ref: { current: HTMLElement | null }, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const doc = ref.current?.ownerDocument ?? document;
    const down = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    doc.addEventListener("pointerdown", down, true);
    doc.addEventListener("keydown", key, true);
    return () => {
      doc.removeEventListener("pointerdown", down, true);
      doc.removeEventListener("keydown", key, true);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- ref and close are stable for the popover's life
  }, [open]);
}

interface DropdownProps {
  label: string;
  /** Button content (an icon, or text). */
  button: ComponentChildren;
  /** Show a chevron after the button content. */
  chevron?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  children: (close: () => void) => ComponentChildren;
  class?: string;
}

/** A toolbar button that opens a popover menu. Keeps the editor's text selection (no focus steal on press). */
export function Dropdown(props: DropdownProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, ref, close);
  return (
    <div class={`sl-dd ${props.class ?? ""}`} ref={ref}>
      <button
        type="button"
        class="sl-btn"
        title={props.label}
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={props.pressed}
        disabled={props.disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        {props.button}
        {props.chevron && <ChevronDown size={12} />}
      </button>
      {open && (
        <div class="sl-pop" role="menu">
          {props.children(close)}
        </div>
      )}
    </div>
  );
}

export function MenuItem(props: {
  onSelect: () => void;
  children: ComponentChildren;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role={props.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={props.checked}
      class={`sl-item${props.danger ? " danger" : ""}`}
      disabled={props.disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onSelect}
    >
      {props.children}
    </button>
  );
}

const SWATCHES = [
  "#000000",
  "#ffffff",
  "#ef4444",
  "#f59e0b",
  "#22c55e",
  "#0ea5e9",
  "#6366f1",
  "#ec4899",
];

/** Theme colours, a few fixed colours, a custom colour and "default". */
export function ColorPicker(props: {
  theme: ThemeTokens;
  value: string | undefined;
  onPick: (color: string | null) => void;
  allowNone?: boolean;
}) {
  const { theme } = props;
  return (
    <div class="sl-colors">
      <div class="sl-colors-label">Theme</div>
      <div class="sl-swatches">
        {COLOR_KEYS.map((k) => (
          <button
            type="button"
            key={k}
            class={`sl-swatch${props.value === k ? " on" : ""}`}
            title={k}
            aria-label={`Theme ${k}`}
            style={{ background: theme.colors[k] }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onPick(k)}
          />
        ))}
      </div>
      <div class="sl-colors-label">Colours</div>
      <div class="sl-swatches">
        {SWATCHES.map((c) => (
          <button
            type="button"
            key={c}
            class={`sl-swatch${props.value === c ? " on" : ""}`}
            title={c}
            aria-label={c}
            style={{ background: c }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onPick(c)}
          />
        ))}
        <label class="sl-swatch sl-custom" title="Custom colour">
          <input
            type="color"
            aria-label="Custom colour"
            value={props.value?.startsWith("#") ? props.value : "#888888"}
            onChange={(e) => props.onPick((e.target as HTMLInputElement).value)}
          />
        </label>
      </div>
      <div class="sl-row">
        <button type="button" class="sl-text-btn" onClick={() => props.onPick(null)}>
          Default
        </button>
        {props.allowNone && (
          <button type="button" class="sl-text-btn" onClick={() => props.onPick("none")}>
            None
          </button>
        )}
      </div>
    </div>
  );
}

/** A menu at a screen point (right-click). */
export function ContextMenu(props: {
  x: number;
  y: number;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, ref, props.onClose);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus();
  }, []);
  return (
    <div
      ref={ref}
      class="sl-pop sl-context"
      role="menu"
      style={{ left: `${props.x}px`, top: `${props.y}px` }}
      onKeyDown={(e) => {
        const items = Array.from(
          ref.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
        );
        const i = items.indexOf(e.target as HTMLElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
      }}
    >
      {props.children}
    </div>
  );
}

/** A small floating form asking for a URL (Cmd/Ctrl+K). */
export function LinkPrompt(props: {
  initial?: string;
  onDone: (href: string | null | undefined) => void;
}) {
  const [value, setValue] = useState(props.initial ?? "https://");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <form
      class="sl-pop sl-link"
      onSubmit={(e) => {
        e.preventDefault();
        const v = (ref.current?.value ?? value).trim();
        props.onDone(v && v !== "https://" ? v : null);
      }}
    >
      <input
        ref={ref}
        aria-label="Link URL"
        value={value}
        onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            props.onDone(undefined);
          }
        }}
      />
      <button type="submit" class="sl-text-btn">
        Apply
      </button>
      <button type="button" class="sl-text-btn" onClick={() => props.onDone(null)}>
        Remove
      </button>
    </form>
  );
}
