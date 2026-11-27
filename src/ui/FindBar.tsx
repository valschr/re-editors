// Find and replace bar (Cmd/Ctrl+F, Cmd/Ctrl+H): searches the active tab's
// displayed rows; replacing builds `set` ops and applies them as one batch.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { findMatches, type FindOpts, replaceOps, step } from "./find.ts";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, X } from "./icons.tsx";
import { single, toDisplay } from "./selection.ts";
import type { Ctl } from "./Spreadsheet.tsx";

const OPTS: [keyof FindOpts, string, string][] = [
  ["matchCase", "Match case", "Aa"],
  ["whole", "Match entire cell", "[ab]"],
  ["formulas", "Also search in formulas", "fx"],
];

export function FindBar({ c }: { c: Ctl }) {
  const f = c.find!;
  const [q, setQ] = useState("");
  const [r, setR] = useState("");
  const [o, setO] = useState<FindOpts>({});
  const [msg, setMsg] = useState("");
  const qRef = useRef<HTMLInputElement>(null);
  const sheet = c.wb.activeSheet;
  const ro = c.readOnly;

  const focus = () => (qRef.current?.focus(), qRef.current?.select());
  useEffect(focus, [f.n]);

  const ms = useMemo(
    () => findMatches(sheet, c.view(), q, o),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- version tracks workbook changes
    [c.wb.version, sheet, q, o],
  );
  // Hand the matches to the grid, which highlights the visible ones.
  useEffect(() => {
    if (c.findHits === ms) return;
    c.findHits = ms;
    c.update();
  }, [c, ms]);
  const a = c.selection.anchor;
  const cur = ms.findIndex((m) => m.row === a.row && m.col === a.col);

  const go = (dir: 1 | -1) => {
    if (c.edit) c.commit();
    const i = step(ms, toDisplay(c.view(), a.row), a.col, dir);
    const m = ms[i];
    if (m) c.setSel(single(m.row, m.col), true);
  };
  const replace = (all: boolean) => {
    if (ro) return;
    const ops = replaceOps(sheet, all ? ms : cur < 0 ? [] : [ms[cur]!], q, r, o);
    if (ops.length) c.apply(ops);
    if (cur >= 0 || all) setMsg(`Replaced ${ops.length}`);
    if (!all) go(1);
  };
  const key = (ev: KeyboardEvent, enter: () => void) => {
    const mod = ev.ctrlKey || ev.metaKey;
    const k = ev.key.toLowerCase();
    if (ev.key === "Enter") enter();
    else if (ev.key === "Escape") c.closeFind();
    else if (mod && k === "f") focus();
    else if (mod && k === "h") c.openFind(true);
    else return;
    ev.preventDefault();
  };

  const status = !q
    ? ""
    : ms.length
      ? cur < 0
        ? `${ms.length} found`
        : `${cur + 1} of ${ms.length}`
      : "No results";
  return (
    <div class="ss-find" role="search" aria-label="Find and replace">
      <div class="ss-find-row">
        <button
          type="button"
          class="ss-tool"
          aria-label="Toggle replace"
          title="Toggle replace"
          aria-expanded={f.replace}
          disabled={ro}
          onClick={() => {
            c.find = { ...f, replace: !f.replace };
            c.update();
          }}
        >
          {f.replace ? <ChevronDown /> : <ChevronRight />}
        </button>
        <input
          ref={qRef}
          class="ss-input"
          aria-label="Find"
          placeholder="Find"
          spellcheck={false}
          autocomplete="off"
          value={q}
          onInput={(ev) => {
            setQ(ev.currentTarget.value);
            setMsg("");
          }}
          onKeyDown={(ev) => key(ev, () => go(ev.shiftKey ? -1 : 1))}
        />
        <span class="ss-find-count" aria-live="polite">
          {status}
        </span>
        {OPTS.map(([k, label, text]) => (
          <button
            key={k}
            type="button"
            class="ss-tool ss-find-opt"
            aria-label={label}
            title={label}
            aria-pressed={!!o[k]}
            onClick={() => setO({ ...o, [k]: !o[k] })}
          >
            {text}
          </button>
        ))}
        <button
          type="button"
          class="ss-tool"
          aria-label="Previous match"
          title="Previous match"
          onClick={() => go(-1)}
        >
          <ArrowUp />
        </button>
        <button
          type="button"
          class="ss-tool"
          aria-label="Next match"
          title="Next match"
          onClick={() => go(1)}
        >
          <ArrowDown />
        </button>
        <button
          type="button"
          class="ss-tool"
          aria-label="Close find"
          title="Close"
          onClick={() => c.closeFind()}
        >
          <X />
        </button>
      </div>
      {f.replace && (
        <div class="ss-find-row ss-find-rep">
          <input
            class="ss-input"
            aria-label="Replace with"
            placeholder="Replace with"
            spellcheck={false}
            autocomplete="off"
            value={r}
            onInput={(ev) => setR(ev.currentTarget.value)}
            onKeyDown={(ev) => key(ev, () => replace(false))}
          />
          <button type="button" class="ss-btn" disabled={!ms.length} onClick={() => replace(false)}>
            Replace
          </button>
          <button type="button" class="ss-btn" disabled={!ms.length} onClick={() => replace(true)}>
            Replace all
          </button>
          {msg && <span class="ss-find-count">{msg}</span>}
        </div>
      )}
    </div>
  );
}
