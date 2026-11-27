// Toolbar: undo/redo, text styles, filter and sort for the active column,
// convert to tags, and a "more" menu with row/column edits and CSV.

import type { ComponentChildren, RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { MAX_ROWS } from "../core/address.ts";
import {
  type CellInput,
  type CellStyle,
  indexToCol,
  isFormula,
  type Op,
  parseDelimited,
  parseTypedInput,
  splitTags,
} from "../core/index.ts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bold,
  Columns3,
  Download,
  Eraser,
  Filter,
  Italic,
  MoreHorizontal,
  Redo2,
  Rows3,
  Strikethrough,
  Tags,
  Trash2,
  Undo2,
  Upload,
  X,
} from "./icons.tsx";
import { Menu, MenuItem, MenuSeparator, selectionBounds } from "./popover.tsx";
import { selBounds, selRanges, selRows, viewOf } from "./selection.ts";
import type { ChromeProps, UiController } from "./types.ts";

interface ButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  btnRef?: RefObject<HTMLButtonElement | null>;
  children: ComponentChildren;
}

function ToolButton(p: ButtonProps) {
  return (
    <button
      ref={p.btnRef ?? null}
      type="button"
      class="ss-tool"
      aria-label={p.label}
      title={p.label}
      disabled={p.disabled}
      aria-pressed={p.pressed}
      aria-haspopup={p.expanded === undefined ? undefined : "menu"}
      aria-expanded={p.expanded}
      onClick={p.onClick}
    >
      {p.children}
    </button>
  );
}

const Sep = () => <span class="ss-tool-sep" aria-hidden="true" />;

/**
 * One `set` op per row that holds text cells, converting them to tags. Only
 * displayed rows count in a filtered or sorted view. Scans the sheet: call it
 * on demand, not per render.
 */
export function tagOps(ui: UiController): Op[] {
  const sheet = ui.wb.activeSheet;
  const v = viewOf(ui.wb);
  const s = ui.selection;
  const b = selBounds(s, v);
  const shown = v.order && new Set(selRows(s, v));
  // A whole-column selection keeps the header row (row 1) as text.
  const r1 = s.mode === "cols" || s.mode === "all" ? Math.max(1, b.r1) : b.r1;
  const ops: Op[] = [];
  for (const r of [...sheet.rows.keys()].sort((x, y) => x - y)) {
    if (r < r1 || r > b.r2 || (shown && !shown.has(r))) continue;
    const row = sheet.rows.get(r)!;
    let first = -1;
    let last = -1;
    for (const [c, cell] of row) {
      const v = cell.input;
      if (c < b.c1 || c > b.c2 || typeof v !== "string" || v === "" || isFormula(v)) continue;
      if (first < 0 || c < first) first = c;
      if (c > last) last = c;
    }
    if (first < 0) continue;
    const values: CellInput[] = [];
    for (let c = first; c <= last; c++) {
      const v = row.get(c)?.input ?? null;
      if (typeof v !== "string" || v === "" || isFormula(v)) values.push(v === "" ? null : v);
      else {
        const tags = splitTags(v.startsWith("'") ? v.slice(1) : v);
        values.push(tags.length ? { tags } : null);
      }
    }
    ops.push({ op: "set", range: `${indexToCol(first)}${r + 1}`, values: [values] });
  }
  return ops;
}

/** Ops that replace the active tab's content with CSV text (like wb.fromCSV). */
export function csvOps(ui: UiController, text: string): Op[] {
  const sheet = ui.wb.activeSheet;
  const rows = parseDelimited(text, "auto");
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const ops: Op[] = [{ op: "clear", range: `1:${Math.min(sheet.rowCount, MAX_ROWS)}` }];
  if (width)
    ops.push({
      op: "set",
      range: "A1",
      values: rows.map((r) => Array.from({ length: width }, (_, c) => parseTypedInput(r[c] ?? ""))),
    });
  return ops;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

type MenuName = "sort" | "more";

export function Toolbar({ ui }: ChromeProps) {
  const [menu, setMenu] = useState<{ name: MenuName; rect: DOMRect } | null>(null);
  const [error, setError] = useState("");
  const sortBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const filterBtn = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const { wb, readOnly } = ui;
  const sheet = wb.activeSheet;
  const active = ui.selection.anchor;
  const col = active.col;
  const letter = indexToCol(col);
  const style: CellStyle = wb.getCell(sheet.name, active.row, col)?.style ?? {};
  const b = selectionBounds(ui);
  // In a filtered or sorted view, row edits act on the active cell's stored row.
  const rb = wb.visibleRows() ? { r1: active.row, r2: active.row } : b;
  const nRows = rb.r2 - rb.r1 + 1;
  const nCols = b.c2 - b.c1 + 1;
  const sorted = sheet.sort?.col === col ? sheet.sort.dir : undefined;
  const filtered = sheet.filters.some((f) => f.col === col);

  const run = (ops: Op[]) => {
    if (!ops.length) return;
    const res = ui.apply(ops);
    setError(res.ok ? "" : (res.errors[0]?.message ?? "Failed"));
  };
  const done = () => {
    setMenu(null);
    ui.focusGrid();
  };
  const act = (ops: Op[]) => () => {
    run(ops);
    done();
  };
  const toggle = (name: MenuName, btn: HTMLButtonElement | null) => {
    if (menu?.name === name || !btn) setMenu(null);
    else setMenu({ name, rect: btn.getBoundingClientRect() });
  };
  /** Ops over the displayed cells of the selection (one per run of stored rows). */
  const onSel = (o: Record<string, unknown>) =>
    selRanges(ui.selection, viewOf(wb)).map((range) => ({ ...o, range }) as Op);
  const fmt = (k: keyof CellStyle) => () => {
    run(onSel({ op: "format", [k]: !style[k] }));
    ui.focusGrid();
  };
  const history = (redo: boolean) => () => {
    if (redo) ui.redo();
    else ui.undo();
    ui.focusGrid();
  };

  const onFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) run(csvOps(ui, await file.text()));
    ui.focusGrid();
  };

  const rowsBlocked = readOnly || b.whole === "cols" || b.whole === "all";
  const colsBlocked = readOnly || b.whole === "rows" || b.whole === "all";
  const s = (n: number) => (n > 1 ? `${n} ` : "");

  return (
    <div class="ss-toolbar" role="toolbar" aria-label="Spreadsheet toolbar">
      <ToolButton label="Undo" disabled={readOnly || !wb.canUndo()} onClick={history(false)}>
        <Undo2 />
      </ToolButton>
      <ToolButton label="Redo" disabled={readOnly || !wb.canRedo()} onClick={history(true)}>
        <Redo2 />
      </ToolButton>
      <Sep />
      <ToolButton label="Bold" disabled={readOnly} pressed={!!style.bold} onClick={fmt("bold")}>
        <Bold />
      </ToolButton>
      <ToolButton
        label="Italic"
        disabled={readOnly}
        pressed={!!style.italic}
        onClick={fmt("italic")}
      >
        <Italic />
      </ToolButton>
      <ToolButton
        label="Strikethrough"
        disabled={readOnly}
        pressed={!!style.strike}
        onClick={fmt("strike")}
      >
        <Strikethrough />
      </ToolButton>
      <Sep />
      <ToolButton
        label={`Filter column ${letter}`}
        btnRef={filterBtn}
        disabled={readOnly}
        pressed={filtered}
        onClick={() => {
          setMenu(null);
          if (filterBtn.current) ui.openFilterMenu(col, filterBtn.current.getBoundingClientRect());
        }}
      >
        <Filter />
      </ToolButton>
      <ToolButton
        label={`Sort column ${letter}`}
        btnRef={sortBtn}
        disabled={readOnly}
        pressed={!!sorted}
        expanded={menu?.name === "sort"}
        onClick={() => toggle("sort", sortBtn.current)}
      >
        <ArrowUpDown />
      </ToolButton>
      <Sep />
      <ToolButton
        label="Convert to tags"
        disabled={readOnly}
        onClick={() => {
          const ops = tagOps(ui);
          if (ops.length) run(ops);
          else setError("No text cells to convert");
          done();
        }}
      >
        <Tags />
      </ToolButton>
      <ToolButton
        label="More actions"
        btnRef={moreBtn}
        expanded={menu?.name === "more"}
        onClick={() => toggle("more", moreBtn.current)}
      >
        <MoreHorizontal />
      </ToolButton>
      <input
        ref={fileInput}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values"
        hidden
        aria-label="CSV file to import"
        onChange={onFile}
      />
      {error && (
        <span class="ss-toolbar-error" role="alert">
          {error}
        </span>
      )}

      {menu?.name === "sort" && (
        <Menu
          anchor={menu.rect}
          owner={sortBtn}
          label={`Sort column ${letter}`}
          onClose={(why) => (why === "escape" ? done() : setMenu(null))}
        >
          <MenuItem
            label={`Sort ${letter} A → Z`}
            icon={<ArrowUp />}
            onSelect={act([{ op: "sort", column: letter, dir: "asc" }])}
          />
          <MenuItem
            label={`Sort ${letter} Z → A`}
            icon={<ArrowDown />}
            onSelect={act([{ op: "sort", column: letter, dir: "desc" }])}
          />
          <MenuItem
            label="Remove sort"
            icon={<X />}
            disabled={!sheet.sort}
            onSelect={act([{ op: "sort", column: null }])}
          />
        </Menu>
      )}

      {menu?.name === "more" && (
        <Menu
          anchor={menu.rect}
          owner={moreBtn}
          label="More actions"
          onClose={(why) => (why === "escape" ? done() : setMenu(null))}
        >
          <MenuItem
            label={`Insert ${s(nRows)}row${nRows > 1 ? "s" : ""} above`}
            icon={<Rows3 />}
            disabled={rowsBlocked}
            onSelect={act([{ op: "insertRows", at: rb.r1 + 1, count: nRows }])}
          />
          <MenuItem
            label={`Insert ${s(nRows)}row${nRows > 1 ? "s" : ""} below`}
            icon={<Rows3 />}
            disabled={rowsBlocked}
            onSelect={act([{ op: "insertRows", at: rb.r2 + 2, count: nRows }])}
          />
          <MenuItem
            label={nRows > 1 ? `Delete rows ${rb.r1 + 1}–${rb.r2 + 1}` : `Delete row ${rb.r1 + 1}`}
            icon={<Trash2 />}
            disabled={rowsBlocked}
            onSelect={act([{ op: "deleteRows", at: rb.r1 + 1, count: nRows }])}
          />
          <MenuSeparator />
          <MenuItem
            label={`Insert ${s(nCols)}column${nCols > 1 ? "s" : ""} left`}
            icon={<Columns3 />}
            disabled={colsBlocked}
            onSelect={act([{ op: "insertCols", at: indexToCol(b.c1), count: nCols }])}
          />
          <MenuItem
            label={`Insert ${s(nCols)}column${nCols > 1 ? "s" : ""} right`}
            icon={<Columns3 />}
            disabled={colsBlocked}
            onSelect={act([{ op: "insertCols", at: indexToCol(b.c2 + 1), count: nCols }])}
          />
          <MenuItem
            label={
              nCols > 1
                ? `Delete columns ${indexToCol(b.c1)}–${indexToCol(b.c2)}`
                : `Delete column ${indexToCol(b.c1)}`
            }
            icon={<Trash2 />}
            disabled={colsBlocked}
            onSelect={act([{ op: "deleteCols", at: indexToCol(b.c1), count: nCols }])}
          />
          <MenuSeparator />
          <MenuItem
            label="Clear selected cells"
            icon={<Eraser />}
            disabled={readOnly}
            onSelect={() => act(onSel({ op: "clear" }))()}
          />
          <MenuSeparator />
          <MenuItem
            label="Import CSV…"
            icon={<Upload />}
            disabled={readOnly}
            onSelect={() => {
              setMenu(null);
              fileInput.current?.click();
            }}
          />
          <MenuItem
            label="Export CSV"
            icon={<Download />}
            onSelect={() => {
              download(`${sheet.name}.csv`, wb.toCSV(sheet.name));
              done();
            }}
          />
        </Menu>
      )}
    </div>
  );
}
