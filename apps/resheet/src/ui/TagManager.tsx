// "Manage tags" dialog: lists the tags of the active tab with their cell
// counts; recolours, renames or deletes a tag across the tab (one undo step each).

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Op, TAG_COLORS, tagColor } from "../core/index.ts";
import { Check, Pencil, Trash2, X } from "./icons.tsx";
import { type Anchor, Popover } from "./popover.tsx";
import { collectTags, deleteTagOps, renameTagOps, tagNameError } from "./tags.ts";
import type { ChromeProps } from "./types.ts";

export interface TagManagerProps extends ChromeProps {
  anchor: Anchor;
  onClose(): void;
}

export function TagManager(p: TagManagerProps) {
  const { ui } = p;
  const sheet = ui.wb.activeSheet;
  const ro = ui.readOnly;
  const tags = collectTags(sheet);
  /** Tag whose swatches (rename: false) or name input (rename: true) are open. */
  const [open, setOpen] = useState<{ tag: string; rename: boolean } | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [open]);

  const toggle = (tag: string, rename: boolean) => {
    setError("");
    setText(tag);
    setOpen(open?.tag === tag && open.rename === rename ? null : { tag, rename });
  };
  const run = (ops: Op[]) => {
    const res = ui.apply(ops);
    setError(res.ok ? "" : (res.errors[0]?.message ?? "Failed"));
    return res.ok;
  };
  const rename = (from: string) => {
    const err = tagNameError(text);
    if (err) return setError(err);
    if (text.trim() === from || run(renameTagOps(sheet, from, text))) setOpen(null);
  };

  return (
    <Popover
      anchor={p.anchor}
      label="Manage tags"
      class="ss-tagmgr"
      onClose={(why) => {
        p.onClose();
        if (why === "escape") ui.focusGrid();
      }}
    >
      <div class="ss-filter-title">Tags on {sheet.name}</div>
      {!tags.length && <div class="ss-filter-note">No tags on this tab.</div>}
      <ul class="ss-tagmgr-list">
        {tags.map(({ name, count }) => {
          const color = tagColor(sheet, name);
          const o = open?.tag === name ? open : null;
          return (
            <li key={name.toLowerCase()}>
              <div class="ss-tagmgr-line">
                {o?.rename ? (
                  <input
                    ref={input}
                    class="ss-input"
                    aria-label={`New name for ${name}`}
                    aria-invalid={!!error}
                    value={text}
                    onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      rename(name);
                    }}
                  />
                ) : (
                  <span class={`ss-tag ss-tag-${color}`}>{name}</span>
                )}
                <span class="ss-tagmgr-count" title={`${count} cell${count > 1 ? "s" : ""}`}>
                  {count}
                </span>
                {o?.rename ? (
                  <>
                    <Btn label={`Save name of ${name}`} onClick={() => rename(name)}>
                      <Check />
                    </Btn>
                    <Btn label="Cancel rename" onClick={() => toggle(name, true)}>
                      <X />
                    </Btn>
                  </>
                ) : (
                  <>
                    <Btn
                      label={`Colour of ${name}`}
                      disabled={ro}
                      expanded={!!o}
                      onClick={() => toggle(name, false)}
                    >
                      <span class={`ss-tagmgr-dot ss-tag-${color}`} />
                    </Btn>
                    <Btn label={`Rename ${name}`} disabled={ro} onClick={() => toggle(name, true)}>
                      <Pencil />
                    </Btn>
                    <Btn
                      label={`Delete ${name}`}
                      disabled={ro}
                      onClick={() => run(deleteTagOps(sheet, name))}
                    >
                      <Trash2 />
                    </Btn>
                  </>
                )}
              </div>
              {o && !o.rename && (
                <div class="ss-tagmgr-swatches" role="group" aria-label={`Colours for ${name}`}>
                  {TAG_COLORS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      class={`ss-tagmgr-dot ss-tag-${k}`}
                      aria-label={k}
                      title={k}
                      aria-pressed={k === color}
                      onClick={() =>
                        run([{ op: "setTagColor", tab: sheet.name, tag: name, color: k }])
                      }
                    />
                  ))}
                </div>
              )}
              {o && error && (
                <div class="ss-filter-error" role="alert">
                  {error}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!open && error && (
        <div class="ss-filter-error" role="alert">
          {error}
        </div>
      )}
    </Popover>
  );
}

function Btn(p: {
  label: string;
  disabled?: boolean;
  expanded?: boolean;
  onClick: () => void;
  children: ComponentChildren;
}) {
  return (
    <button
      type="button"
      class="ss-tool"
      aria-label={p.label}
      title={p.label}
      disabled={p.disabled}
      aria-expanded={p.expanded}
      onClick={p.onClick}
    >
      {p.children}
    </button>
  );
}
