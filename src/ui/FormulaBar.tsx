// oxlint-disable react/immutability, react/refs -- the UI controller is a mutable object by design
// Formula bar: an address box (type "C5" or "Tab!A1" and Enter to jump) and
// the active cell's input, editable.

import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { inputToEditText } from "../core/index.ts";
import { caretOf, useCaret } from "./CellEditor.tsx";
import type { Ctl } from "./Spreadsheet.tsx";

export function FormulaBar({ c }: { c: Ctl }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bar = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    c.barInput = bar.current;
    return () => {
      c.barInput = null;
    };
  }, [c]);
  useCaret(c, bar);
  const s = c.wb.activeSheet;
  const e = c.edit && c.edit.sheetId === s.id ? c.edit : null;
  const a = c.selection.anchor;
  const text = e ? e.text : inputToEditText(s.rows.get(a.row)?.get(a.col)?.input ?? null);

  return (
    <div class="ss-fbar">
      <input
        class="ss-addr"
        aria-label="Cell address"
        spellcheck={false}
        autocomplete="off"
        value={draft ?? c.selectedRange()}
        onFocus={(ev) => ev.currentTarget.select()}
        onInput={(ev) => setDraft(ev.currentTarget.value)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            if (draft === null || c.select(draft.trim())) {
              setDraft(null);
              c.focusGrid();
            } else ev.currentTarget.select();
          } else if (ev.key === "Escape") {
            setDraft(null);
            c.focusGrid();
          }
        }}
        onBlur={() => setDraft(null)}
      />
      <span class="ss-fx" aria-hidden="true">
        fx
      </span>
      <input
        ref={bar}
        class="ss-fin"
        aria-label="Cell contents"
        spellcheck={false}
        autocomplete="off"
        value={text}
        readOnly={c.readOnly}
        onFocus={() => !c.readOnly && c.barFocus()}
        onInput={(ev) =>
          c.setText(ev.currentTarget.value, ev.currentTarget.selectionStart ?? undefined)
        }
        onKeyDown={c.editKey}
        onKeyUp={(ev) => c.setCaret(caretOf(ev))}
        onClick={(ev) => c.setCaret(caretOf(ev))}
        onBlur={c.editBlur}
      />
    </div>
  );
}
