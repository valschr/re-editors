// oxlint-disable react/immutability, react/refs -- the UI controller is a mutable object by design
// In-cell editor: an input over the active cell, with formula reference
// colouring (a mirror behind a transparent-text input), and function-name or
// tag suggestions.

import { useLayoutEffect, useRef } from "preact/hooks";
import { tagColor } from "../core/index.ts";
import { referencedRanges } from "../formula/index.ts";
import { REF_COLORS } from "./selection.ts";
import type { Ctl } from "./Spreadsheet.tsx";

/** Applies a pending caret position to `el` when it has focus. */
export function useCaret(c: Ctl, el: { current: HTMLInputElement | null }): void {
  useLayoutEffect(() => {
    const i = el.current;
    if (i && c.caret !== null && document.activeElement === i) {
      i.setSelectionRange(c.caret, c.caret);
      c.caret = null;
    }
  });
}

/** Caret of an input event target. */
export const caretOf = (e: Event) => (e.currentTarget as HTMLInputElement).selectionStart;

export function CellEditor(p: { c: Ctl; top: number; left: number; width: number }) {
  const { c } = p;
  const e = c.edit!;
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = input.current!;
    c.cellInput = el;
    if (e.src === "cell") el.focus({ preventScroll: true });
    return () => {
      c.cellInput = null;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);
  useCaret(c, input);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    list.current?.querySelector(".ss-on")?.scrollIntoView?.({ block: "nearest" });
  });
  useLayoutEffect(() => {
    if (mirror.current && input.current) mirror.current.scrollLeft = input.current.scrollLeft;
  });

  const refs = e.text.startsWith("=") ? referencedRanges(e.text) : [];
  const parts = [];
  let at = 0;
  refs.forEach((r, i) => {
    parts.push(e.text.slice(at, r.start));
    parts.push(<span class={`ss-ref${i % REF_COLORS}`}>{r.text}</span>);
    at = r.end;
  });
  parts.push(e.text.slice(at));
  const sugs = c.sugs();
  const fx = e.text.startsWith("=");
  const sheet = c.wb.getSheet(e.sheetId);
  const w = Math.min(Math.max(p.width, e.text.length * 7.5 + 20), 640);

  return (
    <div class="ss-editor" style={`top:${p.top}px;left:${p.left}px;width:${w}px`}>
      {refs.length > 0 && (
        <div class="ss-mirror" ref={mirror} aria-hidden="true">
          {parts}
        </div>
      )}
      <input
        ref={input}
        class={`ss-cell-input${refs.length ? " ss-hl" : ""}`}
        value={e.text}
        aria-label="Edit cell"
        spellcheck={false}
        autocomplete="off"
        role={e.tags || fx ? "combobox" : undefined}
        aria-expanded={e.tags || fx ? sugs.length > 0 : undefined}
        onInput={(ev) =>
          c.setText(ev.currentTarget.value, ev.currentTarget.selectionStart ?? undefined)
        }
        onKeyDown={c.editKey}
        onKeyUp={(ev) => c.setCaret(caretOf(ev))}
        onClick={(ev) => c.setCaret(caretOf(ev))}
        onScroll={() => {
          if (mirror.current) mirror.current.scrollLeft = input.current!.scrollLeft;
        }}
        onFocus={() => (e.src = "cell")}
        onBlur={c.editBlur}
      />
      {sugs.length > 0 && (
        <ul
          ref={list}
          class="ss-sugs"
          role="listbox"
          aria-label={fx ? "Functions" : "Tag suggestions"}
        >
          {sugs.map((t, i) => (
            <li
              key={t}
              role="option"
              aria-selected={i === e.sug}
              class={i === e.sug ? "ss-sug ss-on" : "ss-sug"}
              onMouseDown={(ev) => {
                ev.preventDefault();
                c.complete(t);
              }}
            >
              {fx ? (
                <span class="ss-fn">{t}</span>
              ) : (
                <span class={`ss-tag ss-tag-${tagColor(sheet, t)}`}>{t}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
