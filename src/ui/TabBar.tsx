// Tab bar: one tab per sheet, add, inline rename, context menu, drag reorder.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Op, Sheet } from "../core/index.ts";
import { ChevronDown, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "./icons.tsx";
import { type Anchor, Menu, MenuItem, MenuSeparator, pointAnchor } from "./popover.tsx";
import { selectionStats, viewOf } from "./selection.ts";
import type { ChromeProps } from "./types.ts";

/** Number for the status area: grouped, at most 2 decimals (6 below 1). */
const fmt = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) >= 1 || n === 0 ? 2 : 6 });

/** Sum, average and count of the selected cells (shown for multi-cell selections). */
function SelectionStats({ ui, version }: ChromeProps) {
  const sel = ui.selection;
  const order = ui.wb.visibleRows();
  const sheet = ui.wb.activeSheet;
  const st = useMemo(
    () => selectionStats(sheet, sel, viewOf(ui.wb)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- recompute on data or selection change only
    [version, sheet, sel.anchor.row, sel.anchor.col, sel.focus.row, sel.focus.col, sel.mode, order],
  );
  if (!st || st.count === 0) return null;
  return (
    <div class="ss-stats" aria-live="polite" aria-label="Selection summary">
      {st.nums > 0 && (
        <>
          <span>
            Sum <b>{fmt(st.sum)}</b>
          </span>
          <span>
            Avg <b>{fmt(st.sum / st.nums)}</b>
          </span>
        </>
      )}
      <span>
        Count <b>{st.count}</b>
      </span>
    </div>
  );
}

/** "Sheet2", "Sheet3"…: the first unused name from the sheet count + 1. */
export function nextTabName(sheets: readonly Sheet[]): string {
  const taken = new Set(sheets.map((s) => s.name.toLowerCase()));
  let n = sheets.length + 1;
  while (taken.has(`sheet${n}`)) n++;
  return `Sheet${n}`;
}

interface Editing {
  id: string;
  text: string;
  error?: string;
}

export function TabBar({ ui, version }: ChromeProps) {
  const { wb, readOnly } = ui;
  const sheets = wb.state.sheets;
  const activeId = wb.activeSheet.id;
  const [editing, setEditingState] = useState<Editing | null>(null);
  // Mirrors `editing` so a blur after Escape/Enter sees the latest value.
  const editRef = useRef<Editing | null>(null);
  const setEditing = (v: Editing | null) => {
    editRef.current = v;
    setEditingState(v);
  };
  const [menu, setMenu] = useState<{ id: string; anchor: Anchor } | null>(null);
  const [drag, setDrag] = useState<{ id: string; slot: number } | null>(null);
  const [flash, setFlash] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>("[aria-selected=true]");
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeId, sheets.length]);

  const editingId = editing?.id;
  useEffect(() => {
    if (editingId) input.current?.select();
  }, [editingId]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(""), 3000);
    return () => clearTimeout(t);
  }, [flash]);

  const run = (ops: Op[]): string => {
    const res = ui.apply(ops);
    return res.ok ? "" : (res.errors[0]?.message ?? "Failed");
  };
  const report = (ops: Op[]) => setFlash(run(ops));

  const activate = (s: Sheet) => ui.activateTab(s.id);
  const startRename = (s: Sheet) => {
    if (readOnly) return;
    setMenu(null);
    setEditing({ id: s.id, text: s.name });
  };
  /** Enter commits and keeps the input open on error; blur commits or gives up. */
  const commit = (fromEnter: boolean) => {
    const edit = editRef.current;
    if (!edit) return;
    const sheet = sheets.find((s) => s.id === edit.id);
    const name = edit.text.trim();
    const error =
      !sheet || name === sheet.name ? "" : run([{ op: "renameTab", tab: sheet.name, name }]);
    if (!error) {
      setEditing(null);
      if (fromEnter) ui.focusGrid();
    } else if (fromEnter) setEditing({ ...edit, error });
    else {
      setEditing(null);
      setFlash(error);
    }
  };

  const openMenu = (s: Sheet, anchor: Anchor) => {
    activate(s);
    setMenu({ id: s.id, anchor });
  };
  const closeMenu = (why: "escape" | "outside") => {
    setMenu(null);
    if (why === "escape") ui.focusGrid();
  };
  const menuSheet = menu && sheets.find((s) => s.id === menu.id);
  const menuIndex = menuSheet ? sheets.indexOf(menuSheet) : -1;
  const menuAct = (ops: Op[]) => () => {
    setMenu(null);
    report(ops);
    ui.focusGrid();
  };

  /** Slot 0..n where a dragged tab would be inserted, from the pointer x. */
  const slotAt = (e: DragEvent, i: number) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientX > r.left + r.width / 2 ? i + 1 : i;
  };
  const drop = (slot: number) => {
    if (!drag) return;
    const sheet = sheets.find((s) => s.id === drag.id);
    setDrag(null);
    if (!sheet) return;
    const from = sheets.indexOf(sheet);
    const index = slot > from ? slot - 1 : slot;
    if (index !== from) report([{ op: "moveTab", tab: sheet.name, index }]);
  };

  return (
    <div class="ss-tabbar">
      <button
        type="button"
        class="ss-tool ss-tab-add"
        aria-label="Add sheet"
        title="Add sheet"
        disabled={readOnly}
        onClick={() => {
          report([{ op: "addTab", name: nextTabName(sheets) }]);
          ui.focusGrid();
        }}
      >
        <Plus />
      </button>
      <div class="ss-tabs" ref={scroller} role="tablist" aria-label="Sheets">
        {sheets.map((s, i) => {
          const active = s.id === activeId;
          if (editing?.id === s.id)
            return (
              <span key={s.id} class="ss-tab ss-tab-editing" data-active={active || undefined}>
                <input
                  ref={input}
                  class="ss-tab-input"
                  aria-label="Sheet name"
                  aria-invalid={!!editing.error}
                  title={editing.error}
                  value={editing.text}
                  size={Math.max(4, editing.text.length + 1)}
                  onInput={(e) => setEditing({ id: s.id, text: e.currentTarget.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commit(true);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditing(null);
                      ui.focusGrid();
                    }
                  }}
                  onBlur={() => commit(false)}
                />
              </span>
            );
          const cls = [
            "ss-tab",
            drag?.id === s.id && "ss-tab-dragging",
            drag && drag.slot === i && "ss-drop-before",
            drag && drag.slot === i + 1 && i === sheets.length - 1 && "ss-drop-after",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <span key={s.id} class={cls} data-active={active || undefined}>
              <button
                type="button"
                role="tab"
                class="ss-tab-btn"
                aria-selected={active}
                title={readOnly ? s.name : `${s.name} (double-click to rename)`}
                draggable={!readOnly}
                onClick={() => activate(s)}
                onDblClick={() => startRename(s)}
                onKeyDown={(e) => {
                  if (e.key === "F2") {
                    e.preventDefault();
                    startRename(s);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(s, pointAnchor(e.clientX, e.clientY));
                }}
                onDragStart={(e) => {
                  e.dataTransfer?.setData("text/plain", s.name);
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                  setDrag({ id: s.id, slot: i });
                }}
                onDragOver={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  const slot = slotAt(e, i);
                  if (slot !== drag.slot) setDrag({ ...drag, slot });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(slotAt(e, i));
                }}
                onDragEnd={() => setDrag(null)}
              >
                {s.name}
              </button>
              {active && (
                <button
                  type="button"
                  class="ss-tab-menu-btn"
                  aria-label={`${s.name} options`}
                  title="Sheet options"
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === s.id}
                  onClick={(e) => openMenu(s, e.currentTarget.getBoundingClientRect())}
                >
                  <ChevronDown size={14} />
                </button>
              )}
            </span>
          );
        })}
      </div>
      {(editing?.error || flash) && (
        <span class="ss-tab-flash" role="alert">
          {editing?.error || flash}
        </span>
      )}
      <SelectionStats ui={ui} version={version} />
      {menu && menuSheet && (
        <Menu anchor={menu.anchor} label={`Sheet ${menuSheet.name}`} onClose={closeMenu}>
          <MenuItem
            label="Rename"
            icon={<Pencil />}
            disabled={readOnly}
            onSelect={() => startRename(menuSheet)}
          />
          <MenuItem
            label="Delete"
            icon={<Trash2 />}
            disabled={readOnly || sheets.length < 2}
            onSelect={menuAct([{ op: "deleteTab", tab: menuSheet.name }])}
          />
          <MenuSeparator />
          <MenuItem
            label="Move left"
            icon={<ChevronLeft />}
            disabled={readOnly || menuIndex < 1}
            onSelect={menuAct([{ op: "moveTab", tab: menuSheet.name, index: menuIndex - 1 }])}
          />
          <MenuItem
            label="Move right"
            icon={<ChevronRight />}
            disabled={readOnly || menuIndex >= sheets.length - 1}
            onSelect={menuAct([{ op: "moveTab", tab: menuSheet.name, index: menuIndex + 1 }])}
          />
        </Menu>
      )}
    </div>
  );
}
