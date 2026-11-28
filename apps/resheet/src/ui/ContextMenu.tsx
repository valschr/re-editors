// Right-click menu for cells, row headers and column headers. The row and
// column items are shared with the toolbar's "More actions" menu.

import { indexToCol, isTags, type Op } from "../core/index.ts";
import { readClipboard, writeClipboard } from "./clipboard.ts";
import { ArrowDown, ArrowUp, Columns3, Eraser, Filter, Rows3, Tags, Trash2 } from "./icons.tsx";
import { type Anchor, Menu, MenuItem, MenuSeparator, selectionBounds } from "./popover.tsx";
import { displayBounds, selRanges, toStored, viewOf } from "./selection.ts";
import type { Ctl } from "./Spreadsheet.tsx";
import type { UiController } from "./types.ts";

/** What was right-clicked. */
export type ContextKind = "cells" | "rows" | "cols";

const n_ = (n: number) => (n > 1 ? `${n} ` : "");
const pl = (n: number) => (n > 1 ? "s" : "");

/**
 * Insert/delete items for rows (`rows`) and columns (`cols`) of the selection.
 * In a filtered or sorted view, row edits act on the active cell's stored row.
 */
export function RowColItems(p: {
  ui: UiController;
  act: (ops: Op[]) => () => void;
  rows: boolean;
  cols: boolean;
}) {
  const { ui, act } = p;
  const b = selectionBounds(ui);
  const a = ui.selection.anchor;
  const rb = ui.wb.visibleRows() ? { r1: a.row, r2: a.row } : b;
  const nr = rb.r2 - rb.r1 + 1;
  const nc = b.c2 - b.c1 + 1;
  const rowsOff = ui.readOnly || b.whole === "cols" || b.whole === "all";
  const colsOff = ui.readOnly || b.whole === "rows" || b.whole === "all";
  const c1 = indexToCol(b.c1);
  return (
    <>
      {p.rows && (
        <>
          <MenuItem
            label={`Insert ${n_(nr)}row${pl(nr)} above`}
            icon={<Rows3 />}
            disabled={rowsOff}
            onSelect={act([{ op: "insertRows", at: rb.r1 + 1, count: nr }])}
          />
          <MenuItem
            label={`Insert ${n_(nr)}row${pl(nr)} below`}
            icon={<Rows3 />}
            disabled={rowsOff}
            onSelect={act([{ op: "insertRows", at: rb.r2 + 2, count: nr }])}
          />
          <MenuItem
            label={nr > 1 ? `Delete rows ${rb.r1 + 1}–${rb.r2 + 1}` : `Delete row ${rb.r1 + 1}`}
            icon={<Trash2 />}
            disabled={rowsOff}
            onSelect={act([{ op: "deleteRows", at: rb.r1 + 1, count: nr }])}
          />
        </>
      )}
      {p.rows && p.cols && <MenuSeparator />}
      {p.cols && (
        <>
          <MenuItem
            label={`Insert ${n_(nc)}column${pl(nc)} left`}
            icon={<Columns3 />}
            disabled={colsOff}
            onSelect={act([{ op: "insertCols", at: c1, count: nc }])}
          />
          <MenuItem
            label={`Insert ${n_(nc)}column${pl(nc)} right`}
            icon={<Columns3 />}
            disabled={colsOff}
            onSelect={act([{ op: "insertCols", at: indexToCol(b.c2 + 1), count: nc }])}
          />
          <MenuItem
            label={nc > 1 ? `Delete columns ${c1}–${indexToCol(b.c2)}` : `Delete column ${c1}`}
            icon={<Trash2 />}
            disabled={colsOff}
            onSelect={act([{ op: "deleteCols", at: c1, count: nc }])}
          />
        </>
      )}
    </>
  );
}

export function ContextMenu(p: { c: Ctl; kind: ContextKind; anchor: Anchor; onClose: () => void }) {
  const { c, kind } = p;
  const ro = c.readOnly;
  const act = (ops: Op[]) => () => {
    if (ops.length) c.apply(ops);
    p.onClose();
  };
  const clip = (cut: boolean) => () => {
    writeClipboard(c.copy(cut));
    p.onClose();
  };
  const { row, col } = c.selection.anchor;
  const tagged = kind === "cells" && isTags(c.wb.getCell(c.wb.activeSheet.name, row, col)?.input);
  const letter = indexToCol(col);
  const what = kind === "rows" ? "rows" : kind === "cols" ? "columns" : "cells";
  // Freeze up to the last selected row (display position) or column.
  const sheet = c.wb.activeSheet;
  const view = c.view();
  const db = displayBounds(c.selection, view);
  const fr = kind === "rows" && db ? db.r2 + 1 : 0;
  const fc = kind === "cols" && db ? db.c2 + 1 : 0;
  const frozen = kind === "rows" ? sheet.frozenRows : sheet.frozenCols;
  return (
    <Menu
      anchor={p.anchor}
      label={`${what[0]!.toUpperCase()}${what.slice(1)} menu`}
      onClose={p.onClose}
    >
      <MenuItem label="Cut" disabled={ro} onSelect={clip(true)} />
      <MenuItem label="Copy" onSelect={clip(false)} />
      <MenuItem
        label="Paste"
        disabled={ro}
        onSelect={() => {
          readClipboard().then(
            (t) => c.paste(t),
            () => {},
          );
          p.onClose();
        }}
      />
      <MenuSeparator />
      <RowColItems ui={c} act={act} rows={kind !== "cols"} cols={kind !== "rows"} />
      {kind === "cols" && (
        <>
          <MenuSeparator />
          <MenuItem
            label={`Sort ${letter} A → Z`}
            icon={<ArrowUp />}
            disabled={ro}
            onSelect={act([{ op: "sort", column: letter, dir: "asc" }])}
          />
          <MenuItem
            label={`Sort ${letter} Z → A`}
            icon={<ArrowDown />}
            disabled={ro}
            onSelect={act([{ op: "sort", column: letter, dir: "desc" }])}
          />
          <MenuItem
            label={`Filter ${letter}…`}
            icon={<Filter />}
            disabled={ro}
            onSelect={() => {
              p.onClose();
              c.openFilterMenu(col, p.anchor as DOMRect);
            }}
          />
        </>
      )}
      {kind !== "cells" && (
        <>
          <MenuSeparator />
          <MenuItem
            label={
              kind === "rows"
                ? `Freeze up to row ${toStored(view, fr - 1) + 1}`
                : `Freeze up to column ${indexToCol(fc - 1)}`
            }
            disabled={ro || (kind === "rows" ? fr < 1 || fr > 1000 : fc < 1 || fc > 50)}
            onSelect={act([{ op: "freeze", ...(kind === "rows" ? { rows: fr } : { cols: fc }) }])}
          />
          {frozen > 0 && (
            <MenuItem
              label={`Unfreeze ${what}`}
              disabled={ro}
              onSelect={act([{ op: "freeze", [kind]: 0 }])}
            />
          )}
        </>
      )}
      {tagged && (
        <>
          <MenuSeparator />
          <MenuItem
            label="Manage tags…"
            icon={<Tags />}
            onSelect={() => {
              c.openTags(p.anchor);
              p.onClose();
            }}
          />
        </>
      )}
      <MenuSeparator />
      <MenuItem
        label={`Clear ${what}`}
        icon={<Eraser />}
        disabled={ro}
        onSelect={() =>
          act(selRanges(c.selection, viewOf(c.wb)).map((range) => ({ op: "clear", range }) as Op))()
        }
      />
    </Menu>
  );
}
