// oxlint-disable react/immutability, react/refs -- the UI controller is a mutable object by design
// Top-level component: owns the UI controller (selection, editing, clipboard,
// keyboard) and renders the chrome, formula bar and grid.

import type { Ref } from "preact";
import { useEffect, useImperativeHandle, useMemo, useReducer } from "preact/hooks";
import {
  type ApplyResult,
  type CellAddr,
  type ChangeEvent,
  type HistoryOptions,
  createWorkbook,
  type Bounds,
  formatCellAddress,
  formatRange,
  inputToEditText,
  isTags,
  type Op,
  parseRange,
  parseTypedInputFormatted,
  type Workbook,
  styleAt,
} from "../core/index.ts";
import { toBounds } from "../core/address.ts";
import { type Clip, copyRange, pasteOps, readClipboard, writeClipboard } from "./clipboard.ts";
import { type ContextKind, ContextMenu } from "./ContextMenu.tsx";
import { type FillDir, fillOps } from "./fill.ts";
import { FilterChips } from "./FilterChips.tsx";
import { FilterMenu } from "./FilterMenu.tsx";
import { FindBar } from "./FindBar.tsx";
import type { Match } from "./find.ts";
import { fmtFields, SHORTCUT_FMT } from "./NumberFormat.tsx";
import { type Anchor, pointAnchor } from "./popover.tsx";
import { FormulaBar } from "./FormulaBar.tsx";
import { Grid } from "./Grid.tsx";
import {
  addrText,
  boundsText,
  canPointRef,
  columnHasTags,
  columnTags,
  closeParens,
  completeFn,
  completeTag,
  displayBounds,
  keyAction,
  moveSel,
  nearestShown,
  rowsShown,
  runs,
  selBounds,
  selRange,
  selRanges,
  selRows,
  single,
  fnSuggestions,
  fnToken,
  tagSuggestions,
  tagToken,
  toDisplay,
  toStored,
  type View,
  viewOf,
} from "./selection.ts";
import { TabBar } from "./TabBar.tsx";
import { TagManager } from "./TagManager.tsx";
import { Toolbar } from "./Toolbar.tsx";
import type {
  ChromeProps,
  Selection,
  SpreadsheetHandle,
  SpreadsheetProps,
  UiController,
} from "./types.ts";

type Sel = Selection;
import { useWorkbook } from "./useWorkbook.ts";

export type { SpreadsheetProps } from "./types.ts";

/** Initial highlighted suggestion: first match once a name or tag is being typed. */
function sugStart(text: string, caret: number, asTags: boolean): number {
  if (text.startsWith("=")) return fnToken(text, caret)?.token ? 0 : -1;
  return asTags && tagToken(text, caret).token ? 0 : -1;
}

/** An in-progress cell edit. */
export interface Edit {
  sheetId: string;
  row: number;
  col: number;
  text: string;
  caret: number;
  /** Which input has the keyboard. */
  src: "cell" | "bar";
  /** Started by typing: arrow keys commit and move. */
  enter: boolean;
  /** The column's tags when the cell edits as tags, else null. */
  tags: string[] | null;
  /** Span of the reference inserted by clicking (replaced while dragging). */
  point: [number, number] | null;
  /** Highlighted suggestion (function name or tag), -1 for none. */
  sug: number;
  /** Suggestions dismissed with Escape (until the text changes). */
  hide?: boolean;
  /** The view moved to another tab to point at its cells (formula edits only). */
  away?: boolean;
}

const ARROW: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

let uid = 0;

/** Pastes over this many cells use applyAsync (the page keeps responding). */
const ASYNC_PASTE_CELLS = 20_000;

/** UI state and actions. Implements the chrome contract (UiController). */
export class Ctl implements UiController {
  sel: Sel = single(0, 0);
  private selSheet = "";
  private saved = new Map<string, Sel>();
  edit: Edit | null = null;
  clip: Clip | null = null;
  menu: { col: number; anchor: DOMRect } | null = null;
  /** Open right-click menu. */
  ctx: { kind: ContextKind; x: number; y: number } | null = null;
  /** Open find bar: replace row shown, `n` bumps to refocus its input. */
  find: { replace: boolean; n: number } | null = null;
  /** Find matches the grid highlights (set by the find bar). */
  findHits: Match[] = [];
  /** Open "Manage tags" dialog (from the context menu). */
  tagMgr: Anchor | null = null;
  gridEl: HTMLElement | null = null;
  cellInput: HTMLInputElement | null = null;
  barInput: HTMLInputElement | null = null;
  /** Stored row -> workbook version of its last change (memoized rows re-render on change). */
  stamps = new Map<number, number>();
  /** Bumps on structural changes: every row re-renders. */
  epoch = 0;
  /** Bumps on workbook and selection changes (chrome `version`). */
  uiVer = 0;
  /** Reveal the selection focus after the next render. */
  scrollPending = false;
  /** Caret to place in the focused editor after the next render. */
  caret: number | null = null;
  /** Rows per page (PageUp/PageDown), set by the grid. */
  page = 10;
  drag: "cells" | "ref" | "cols" | "rows" | "fill" | null = null;
  /** Fill-handle drag: source and target block (display rows). */
  fill: { b: Bounds; to: Bounds } | null = null;
  private dragFrom: CellAddr = { row: 0, col: 0 };
  /** What a reference drag points at: cells, whole columns or whole rows. */
  private refMode: "cells" | "cols" | "rows" = "cells";
  private pending: string | null = null;
  readonly idp = `ss${++uid}`;
  props: SpreadsheetProps = {};
  update: () => void = () => {};
  /** Keeps a formula edit open when a tab is pressed (no blur, no commit). */
  rootDown = (ev: MouseEvent): void => {
    if (this.edit?.text.startsWith("=") && (ev.target as Element).closest?.(".ss-tab-btn"))
      ev.preventDefault();
  };

  constructor(readonly wb: Workbook) {}

  get readOnly(): boolean {
    return !!this.props.readOnly;
  }
  get selection(): Selection {
    return this.syncSel();
  }

  /** Swaps in the saved selection when the active tab changed. */
  syncSel(): Sel {
    const id = this.wb.activeSheet.id;
    if (this.selSheet !== id) {
      if (this.selSheet) this.saved.set(this.selSheet, this.sel);
      this.sel = this.saved.get(id) ?? single(0, 0);
      this.selSheet = id;
    }
    return this.sel;
  }

  view(): View {
    return viewOf(this.wb);
  }

  selectedRange(): string {
    return selRange(this.syncSel(), this.view());
  }

  /** Address box text (see addrText). */
  addrText(): string {
    return addrText(this.syncSel(), this.view());
  }

  /** Ops of kind `op` over the displayed cells of the selection (one per run of stored rows). */
  private onSel(o: { op: "clear" | "format"; [k: string]: unknown }): void {
    const tab = this.wb.activeSheet.name;
    const ops = selRanges(this.syncSel(), this.view()).map((range) => ({ ...o, tab, range }));
    if (ops.length) this.apply(ops as Op[]);
  }

  /** History scope of the UI's undo and redo. */
  private scope(): HistoryOptions | undefined {
    return this.props.undoScope === "user" ? { origin: "user" } : undefined;
  }
  undo(): boolean {
    return !this.readOnly && this.wb.undo(this.scope());
  }
  redo(): boolean {
    return !this.readOnly && this.wb.redo(this.scope());
  }
  canUndo(): boolean {
    return this.wb.canUndo(this.scope());
  }
  canRedo(): boolean {
    return this.wb.canRedo(this.scope());
  }

  /** Highlighted ranges (stored rows) that fade out; see SpreadsheetHandle.flash. */
  flashes: { id: number; sheetId: string; b: Bounds; ms: number }[] = [];
  private flashN = 0;
  timers = new Set<ReturnType<typeof setTimeout>>();
  flash(ranges: string | readonly string[], opts: { duration?: number } = {}): void {
    const ms = Math.max(100, Math.min(opts.duration ?? 1500, 60_000));
    const list = (typeof ranges === "string" ? [ranges] : ranges).slice(0, 1000);
    const added: number[] = [];
    for (const text of list) {
      const r = typeof text === "string" ? parseRange(text) : null;
      const sheet = r && (r.sheet === undefined ? this.wb.activeSheet : this.wb.getSheet(r.sheet));
      if (!r || !sheet) continue;
      const id = ++this.flashN;
      added.push(id);
      this.flashes.push({
        id,
        sheetId: sheet.id,
        b: toBounds(r, sheet.rowCount, sheet.colCount),
        ms,
      });
    }
    if (!added.length) return;
    const t = setTimeout(() => {
      this.timers.delete(t);
      const gone = new Set(added);
      this.flashes = this.flashes.filter((f) => !gone.has(f.id));
      this.update();
    }, ms);
    this.timers.add(t);
    this.update();
  }

  /** Switches tabs. While a formula is edited, only the view moves (to point at cells there). */
  activateTab(id: string): void {
    const e = this.edit;
    if (id === this.wb.activeSheet.id) return this.focusEdit();
    if (e?.text.startsWith("=") && this.barInput) {
      e.away = true;
      e.src = "bar";
      this.caret = e.caret;
      this.wb.setActiveTab(id);
      this.focusEdit();
    } else {
      this.commit();
      this.wb.setActiveTab(id);
      this.focusGrid();
    }
  }

  private focusEdit(): void {
    if (this.edit?.src === "bar") this.barInput?.focus({ preventScroll: true });
    else this.focusGrid();
  }

  /** Back to the edited cell's tab after a cross-tab formula edit. */
  private back(e: Edit): void {
    if (e.sheetId !== this.wb.activeSheet.id && this.wb.getSheet(e.sheetId)) {
      this.wb.setActiveTab(e.sheetId);
      this.scrollPending = true;
    }
  }

  apply(ops: Op[]): ApplyResult {
    if (this.readOnly)
      return {
        ok: false,
        errors: [{ index: -1, op: ops, code: "readOnly", message: "the spreadsheet is read-only" }],
      };
    return this.wb.apply(ops, { origin: "user" });
  }

  focusGrid(): void {
    this.gridEl?.focus({ preventScroll: true });
  }

  /** Opens the "Manage tags" dialog (shown on the next update). */
  openTags(anchor: Anchor): void {
    this.tagMgr = anchor;
  }

  openFilterMenu(col: number, anchor: DOMRect): void {
    this.menu = { col, anchor };
    this.update();
  }

  openFind(replace = false): void {
    if (this.edit) this.commit();
    const f = this.find;
    this.find = { replace: !this.readOnly && (replace || !!f?.replace), n: (f?.n ?? 0) + 1 };
    this.update();
  }

  closeFind(): void {
    this.find = null;
    this.findHits = [];
    this.update();
    this.focusGrid();
  }

  onEvent(e: ChangeEvent): void {
    const s = this.wb.activeSheet;
    if (e.structural) {
      this.epoch++;
      this.stamps.clear();
      const cl = (a: CellAddr) => ({
        row: Math.min(a.row, s.rowCount - 1),
        col: Math.min(a.col, s.colCount - 1),
      });
      const sel = this.syncSel();
      this.sel = { ...sel, anchor: cl(sel.anchor), focus: cl(sel.focus) };
    } else
      for (const k of e.changed) if (k.sheetId === s.id) this.stamps.set(k.row, this.wb.version);
    // A filter or sort that hides an end of the selection collapses it to a shown cell.
    const sel = this.syncSel();
    const v = this.view();
    if (!displayBounds(sel, v)) {
      const a = toDisplay(v, sel.anchor.row) < 0 ? sel.focus : sel.anchor;
      const row = toDisplay(v, a.row) < 0 ? Math.max(0, toStored(v, 0)) : a.row;
      this.sel = single(row, a.col);
    }
    const ed = this.edit;
    if (ed && (ed.away ? !this.wb.getSheet(ed.sheetId) : ed.sheetId !== s.id)) this.edit = null;
    this.uiVer++;
    const cb = this.props.onChange;
    if (cb && e.source !== "view")
      cb(this.wb.snapshot(), e.ops ?? [], {
        source: e.source,
        ...(e.origin !== undefined && { origin: e.origin }),
      });
  }

  setSel(sel: Sel, scroll = false): void {
    this.syncSel();
    this.sel = sel;
    this.uiVer++;
    this.scrollPending = scroll;
    this.update();
  }

  /** Moves the selection ("B2", "A1:C3", "B:C", "Tab!A1"); false when the text is invalid. */
  select(text: string): boolean {
    const r = parseRange(text);
    if (!r) return false;
    if (r.sheet !== undefined) {
      const s = this.wb.getSheet(r.sheet);
      if (!s) return false;
      this.commit();
      this.wb.setActiveTab(s.id);
    }
    const s = this.wb.activeSheet;
    const cl = (a: CellAddr) => ({
      row: Math.min(a.row, s.rowCount - 1),
      col: Math.min(a.col, s.colCount - 1),
    });
    const mode = r.wholeCols ? "cols" : r.wholeRows ? "rows" : undefined;
    // A hidden row snaps to the nearest displayed row (below, else above).
    const v = this.view();
    const sn = (a: CellAddr) => {
      const p = cl(a);
      const row = nearestShown(v, p.row);
      return row < 0 ? p : { row, col: p.col };
    };
    const sel: Sel = { anchor: sn(r.start), focus: sn(r.end) };
    this.setSel(mode ? { ...sel, mode } : sel, true);
    return true;
  }

  // ---------------------------------------------------------------- editing

  startEdit(text?: string, src: "cell" | "bar" = "cell"): void {
    const s = this.wb.activeSheet;
    const { row, col } = this.syncSel().anchor;
    // Never edit a cell that is not displayed (the editor could not render).
    if (this.readOnly || toDisplay(this.view(), row) < 0) return;
    const input = s.rows.get(row)?.get(col)?.input;
    const asTags =
      isTags(input) || ((input === undefined || input === "") && columnHasTags(s, col));
    const t = text ?? inputToEditText(input ?? null);
    this.edit = {
      sheetId: s.id,
      row,
      col,
      text: t,
      caret: t.length,
      src,
      enter: text !== undefined,
      tags: asTags ? columnTags(s, col) : null,
      point: null,
      sug: sugStart(t, t.length, asTags),
    };
    if (src === "cell") this.caret = t.length;
    this.update();
  }

  /** Commits the edit (if it changed the cell), then moves the selection. */
  commit(dr = 0, dc = 0): void {
    const e = this.edit;
    if (!e) return;
    this.edit = null;
    this.back(e);
    const s = this.wb.getSheet(e.sheetId);
    const v0 = this.view();
    const a0 = this.syncSel().anchor;
    const text = closeParens(e.text);
    if (s && text !== inputToEditText(s.rows.get(e.row)?.get(e.col)?.input ?? null)) {
      const { input, numFmt } = parseTypedInputFormatted(text, { asTags: e.tags !== null });
      const range = formatCellAddress(e);
      const ops: Op[] = [{ op: "set", tab: s.name, range, values: [[input]] }];
      // "$5", "12%", "2026-12-20" also set the format, unless the cell already has one of that kind.
      if (numFmt && styleAt(s, e.row, e.col)?.numFmt?.kind !== numFmt.kind)
        ops.push({ op: "format", tab: s.name, range, ...fmtFields(numFmt) });
      this.apply(ops);
    }
    const v = this.view();
    const d0 = toDisplay(v0, a0.row);
    if (d0 >= 0 && toDisplay(v, a0.row) < 0) {
      // The filter now hides the edited row: continue from its former display
      // position (next displayed row in the move's direction, else the other way).
      const step = dr < 0 ? -1 : 1;
      const n = rowsShown(v0);
      let row = -1;
      for (const k of [step, -step])
        for (let d = d0 + k; row < 0 && d >= 0 && d < n; d += k) {
          const r = toStored(v0, d);
          if (toDisplay(v, r) >= 0) row = r;
        }
      if (row >= 0) return this.setSel(moveSel(single(row, a0.col), v, 0, dc, false), true);
    }
    if (dr || dc) this.setSel(moveSel(this.syncSel(), v, dr, dc, false), true);
    else this.update();
  }

  cancel(): void {
    const e = this.edit;
    this.edit = null;
    if (e) this.back(e);
    this.update();
    this.focusGrid();
  }

  setText(text: string, caret = text.length): void {
    const e = this.edit;
    if (!e) return;
    e.text = text;
    e.caret = caret;
    e.point = null;
    e.hide = false;
    e.sug = sugStart(text, caret, e.tags !== null);
    this.update();
  }

  setCaret(n: number | null): void {
    const e = this.edit;
    if (e && n !== null && e.caret !== n) {
      e.caret = n;
      this.update();
    }
  }

  sugs(): string[] {
    const e = this.edit;
    if (!e || e.hide) return [];
    if (e.text.startsWith("=")) return fnSuggestions(e.text, e.caret);
    return e.tags ? tagSuggestions(e.text, e.caret, e.tags) : [];
  }

  /** Accepts a suggestion: a function name in a formula, else a tag. */
  complete(item: string): void {
    const e = this.edit;
    if (!e) return;
    const r = (e.text.startsWith("=") ? completeFn : completeTag)(e.text, e.caret, item);
    e.text = r.text;
    e.caret = this.caret = r.caret;
    e.sug = -1;
    this.update();
  }

  /** Focus moved into the formula bar input. */
  barFocus(): void {
    if (this.edit) this.edit.src = "bar";
    else this.startEdit(undefined, "bar");
  }

  /** Keydown in the in-cell editor or the formula bar. */
  editKey = (ev: KeyboardEvent): void => {
    const e = this.edit;
    if (!e) return;
    ev.stopPropagation();
    const k = ev.key;
    const sugs = this.sugs();
    const done = (dr: number, dc: number) => {
      ev.preventDefault();
      this.commit(dr, dc);
      this.focusGrid();
    };
    if (sugs.length && (k === "ArrowDown" || k === "ArrowUp")) {
      ev.preventDefault();
      e.sug = Math.max(-1, Math.min(sugs.length - 1, e.sug + (k === "ArrowDown" ? 1 : -1)));
      this.update();
    } else if ((k === "Enter" || k === "Tab") && sugs[e.sug]) {
      ev.preventDefault();
      this.complete(sugs[e.sug]!);
    } else if (k === "Enter") done(ev.shiftKey ? -1 : 1, 0);
    else if (k === "Tab") done(0, ev.shiftKey ? -1 : 1);
    else if (k === "Escape") {
      ev.preventDefault();
      if (sugs.length) {
        e.hide = true;
        this.update();
      } else this.cancel();
    } else if (ARROW[k] && e.enter && e.src === "cell" && !e.text.startsWith("="))
      done(...ARROW[k]);
  };

  editBlur = (ev: FocusEvent): void => {
    const to = ev.relatedTarget as Element | null;
    if (this.edit && !to?.closest?.(".ss-editor, .ss-fbar")) this.commit();
  };

  /** Inserts (or, while dragging, replaces) a reference in the formula being edited. */
  private pointRef(a: CellAddr, b: CellAddr): void {
    const e = this.edit!;
    const sh = this.wb.activeSheet;
    const m = this.refMode;
    const txt = formatRange(
      {
        start: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
        end: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
        wholeCols: m === "cols",
        wholeRows: m === "rows",
      },
      sh.id === e.sheetId ? undefined : sh.name,
    );
    const [s, end] = e.point ?? [e.caret, e.caret];
    e.text = e.text.slice(0, s) + txt + e.text.slice(end);
    e.point = [s, s + txt.length];
    e.caret = this.caret = s + txt.length;
    this.update();
  }

  // ---------------------------------------------------------------- mouse

  /**
   * Mouse down on a cell or header while a formula edit can take a reference
   * there: starts pointing (cells "B2", columns "D:D", rows "3:3"). False otherwise.
   */
  private refDown(m: "cells" | "cols" | "rows", p: CellAddr, ev: MouseEvent): boolean {
    const e = this.edit;
    if (!e) return false;
    const inp = e.src === "bar" ? this.barInput : this.cellInput;
    if (inp?.selectionStart != null) e.caret = inp.selectionStart;
    if (!e.point && !canPointRef(e.text, e.caret)) return false;
    if (!ev.shiftKey || this.refMode !== m) this.dragFrom = p;
    this.refMode = m;
    this.drag = "ref";
    this.pointRef(this.dragFrom, p);
    return true;
  }

  cellDown(row: number, col: number, ev: MouseEvent): void {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const e = this.edit;
    if (e) {
      if (this.refDown("cells", { row, col }, ev)) return;
      const away = e.sheetId !== this.wb.activeSheet.id;
      this.commit();
      if (away) return this.focusGrid();
    }
    const s = this.syncSel();
    this.drag = "cells";
    this.setSel(ev.shiftKey ? { anchor: s.anchor, focus: { row, col } } : single(row, col));
    this.focusGrid();
  }

  /**
   * Right-click on a cell or header: selects it unless it is already part of
   * the selection (so a selected block keeps its size), then opens the menu.
   */
  contextMenu(kind: ContextKind, row: number, col: number, ev: MouseEvent): void {
    ev.preventDefault();
    if (this.edit) this.commit();
    const s = this.syncSel();
    const v = this.view();
    const b = displayBounds(s, v);
    const d = toDisplay(v, row);
    const inRows = !!b && d >= b.r1 && d <= b.r2;
    const inCols = !!b && col >= b.c1 && col <= b.c2;
    const m = s.mode ?? "cells";
    const keep =
      kind === "rows"
        ? (m === "rows" || m === "all") && inRows
        : kind === "cols"
          ? (m === "cols" || m === "all") && inCols
          : inRows && inCols;
    if (!keep) {
      const top = Math.max(0, toStored(v, 0));
      const p = kind === "cols" ? { row: top, col } : { row, col: kind === "rows" ? 0 : col };
      this.setSel(kind === "cells" ? single(row, col) : { anchor: p, focus: { ...p }, mode: kind });
    }
    this.ctx = { kind, x: ev.clientX, y: ev.clientY };
    this.update();
  }

  headDown(kind: "cols" | "rows", i: number, ev: MouseEvent): void {
    if (ev.button !== 0) return;
    ev.preventDefault();
    if (this.refDown(kind, kind === "cols" ? { row: 0, col: i } : { row: i, col: 0 }, ev)) return;
    this.commit();
    const s = this.syncSel();
    const v = this.view();
    const top = Math.max(0, toStored(v, 0));
    const p = kind === "cols" ? { row: top, col: i } : { row: i, col: 0 };
    const extend = ev.shiftKey && s.mode === kind;
    const q = kind === "cols" ? { row: s.anchor.row, col: i } : { row: i, col: s.anchor.col };
    this.drag = kind;
    this.setSel(
      extend
        ? { anchor: s.anchor, focus: q, mode: kind }
        : { anchor: p, focus: { ...p }, mode: kind },
    );
    this.focusGrid();
  }

  over(row: number | null, col: number | null): void {
    const s = this.sel;
    const d = this.drag;
    const f = this.fill;
    if (d === "fill" && f && row !== null && col !== null) {
      // Extend along the axis the pointer moved further from the source.
      const b = f.b;
      const r = toDisplay(this.view(), row);
      const dr = r > b.r2 ? r - b.r2 : r < b.r1 ? r - b.r1 : 0;
      const dc = col > b.c2 ? col - b.c2 : col < b.c1 ? col - b.c1 : 0;
      f.to =
        r >= 0 && dr && Math.abs(dr) >= Math.abs(dc)
          ? { ...b, r1: Math.min(b.r1, r), r2: Math.max(b.r2, r) }
          : dc
            ? { ...b, c1: Math.min(b.c1, col), c2: Math.max(b.c2, col) }
            : b;
      this.update();
    } else if (d === "ref") {
      const m = this.refMode;
      if ((m !== "rows" && col === null) || (m !== "cols" && row === null)) return;
      this.pointRef(this.dragFrom, { row: row ?? 0, col: col ?? 0 });
    } else if (d === "cells" && row !== null && col !== null)
      this.setSel({ anchor: s.anchor, focus: { row, col } });
    else if (d === "cols" && col !== null)
      this.setSel({ anchor: s.anchor, focus: { row: s.anchor.row, col }, mode: "cols" });
    else if (d === "rows" && row !== null)
      this.setSel({ anchor: s.anchor, focus: { row, col: s.anchor.col }, mode: "rows" });
  }

  /** Mouse down on the fill handle: starts a fill drag. */
  fillDown(ev: MouseEvent): void {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    ev.preventDefault();
    const b = displayBounds(this.syncSel(), this.view());
    if (!b || this.readOnly) return;
    this.drag = "fill";
    this.fill = { b, to: b };
    this.focusGrid();
    this.update();
  }

  /** Mouse up anywhere: ends a drag; a fill drag applies the fill. */
  dragEnd = (): void => {
    const f = this.drag === "fill" ? this.fill : null;
    this.drag = null;
    this.fill = null;
    if (f) this.fillTo(f.b, f.to);
  };

  /**
   * Fills display block `to` from the source block `b` inside it (one apply,
   * one undo step). `select` makes the selection cover `to`.
   */
  private fillTo(b: Bounds, to: Bounds, select = true): void {
    const dir: FillDir | null =
      to.r2 > b.r2
        ? "down"
        : to.r1 < b.r1
          ? "up"
          : to.c2 > b.c2
            ? "right"
            : to.c1 < b.c1
              ? "left"
              : null;
    const s = this.wb.activeSheet;
    const v = this.view();
    const rows: number[] = [];
    for (let d = to.r1; d <= to.r2; d++) rows.push(toStored(v, d));
    const k = dir === "down" || dir === "up" ? b.r2 - b.r1 + 1 : b.c2 - b.c1 + 1;
    const ops = dir ? fillOps(s, s.name, rows, to.c1, to.c2, dir, k) : [];
    if (!ops.length || !this.apply(ops).ok || !select) return this.update();
    // The active cell stays at the corner nearest the old one.
    const a = this.syncSel().anchor;
    const ad = toDisplay(v, a.row);
    const top = Math.abs(ad - to.r1) <= Math.abs(ad - to.r2);
    const left = Math.abs(a.col - to.c1) <= Math.abs(a.col - to.c2);
    this.setSel({
      anchor: { row: rows[top ? 0 : rows.length - 1]!, col: left ? to.c1 : to.c2 },
      focus: { row: rows[top ? rows.length - 1 : 0]!, col: left ? to.c2 : to.c1 },
    });
  }

  /**
   * Ctrl/Cmd+D (down) and Ctrl/Cmd+R (right): the first row (column) of the
   * selection fills the rest; a single row (column) copies the one above (left).
   */
  fillKey(dir: "down" | "right"): void {
    const b = displayBounds(this.syncSel(), this.view());
    if (!b || this.readOnly) return;
    if (dir === "down") {
      if (b.r1 < b.r2) this.fillTo({ ...b, r2: b.r1 }, b, false);
      else if (b.r1 > 0)
        this.fillTo({ ...b, r1: b.r1 - 1, r2: b.r1 - 1 }, { ...b, r1: b.r1 - 1 }, false);
    } else if (b.c1 < b.c2) this.fillTo({ ...b, c2: b.c1 }, b, false);
    else if (b.c1 > 0)
      this.fillTo({ ...b, c1: b.c1 - 1, c2: b.c1 - 1 }, { ...b, c1: b.c1 - 1 }, false);
  }

  /**
   * Double-click on the fill handle: fills down as far as the data in the
   * column to the left (or right, when the left is empty) continues.
   */
  autoFill(): void {
    const v = this.view();
    const b = displayBounds(this.syncSel(), v);
    if (!b || this.readOnly) return;
    const s = this.wb.activeSheet;
    const n = rowsShown(v);
    const has = (d: number, col: number) => {
      const x = d < n ? s.rows.get(toStored(v, d))?.get(col)?.input : undefined;
      return x !== undefined && x !== "";
    };
    const col = has(b.r2 + 1, b.c1 - 1) ? b.c1 - 1 : b.c2 + 1;
    let end = b.r2;
    while (has(end + 1, col)) end++;
    if (end > b.r2) this.fillTo(b, { ...b, r2: end });
  }

  selectAll(): void {
    const s = this.syncSel();
    this.setSel({ anchor: s.anchor, focus: { ...s.anchor }, mode: "all" });
  }

  // ---------------------------------------------------------------- keyboard

  onKey = (ev: KeyboardEvent): void => {
    if (ev.target !== this.gridEl || ev.isComposing) return;
    if (this.drag === "fill" && ev.key === "Escape") {
      ev.preventDefault();
      this.drag = null;
      this.fill = null;
      return this.update();
    }
    const a = keyAction(ev, this.page);
    if (!a) return;
    const ro = this.readOnly;
    switch (a.t) {
      case "move":
        this.setSel(moveSel(this.syncSel(), this.view(), a.dr, a.dc, a.extend), true);
        break;
      case "edit":
        this.startEdit(a.text);
        break;
      case "clear":
        if (!ro) this.onSel({ op: "clear" });
        break;
      case "undo":
      case "redo":
        this[a.t]();
        break;
      case "bold":
      case "italic":
        this.toggle(a.t);
        break;
      case "all":
        this.selectAll();
        break;
      case "numfmt":
        if (!ro) this.onSel({ op: "format", ...SHORTCUT_FMT[a.kind] });
        break;
      case "find":
      case "replace":
        this.openFind(a.t === "replace");
        break;
      case "filldown":
      case "fillright":
        // Read-only: leave Ctrl/Cmd+R to the browser (reload).
        if (ro) return;
        this.fillKey(a.t === "filldown" ? "down" : "right");
        break;
      default: {
        // copy, cut, paste: let the native clipboard event fire; fall back to
        // navigator.clipboard when it does not (Safari without a text selection).
        const p = a.t;
        this.pending = p;
        setTimeout(() => {
          if (this.pending !== p) return;
          this.pending = null;
          if (p === "paste")
            readClipboard().then(
              (t) => this.paste(t),
              () => {},
            );
          else writeClipboard(this.copy(p === "cut"));
        }, 0);
        return;
      }
    }
    ev.preventDefault();
  };

  toggle(k: "bold" | "italic"): void {
    if (this.readOnly) return;
    const { row, col } = this.syncSel().anchor;
    const on = !styleAt(this.wb.activeSheet, row, col)?.[k];
    this.onSel(k === "bold" ? { op: "format", bold: on } : { op: "format", italic: on });
  }

  // ---------------------------------------------------------------- clipboard

  onClip = (ev: ClipboardEvent): void => {
    if (!this.gridEl || document.activeElement !== this.gridEl || !ev.clipboardData) return;
    this.pending = null;
    ev.preventDefault();
    if (ev.type === "paste") this.paste(ev.clipboardData.getData("text/plain"));
    else ev.clipboardData.setData("text/plain", this.copy(ev.type === "cut"));
  };

  /**
   * Copies the displayed rows of the selection in display order (trimmed to the
   * used area); cut also clears them. Returns the TSV.
   */
  copy(cut: boolean): string {
    const s = this.wb.activeSheet;
    const sel = this.syncSel();
    const v = this.view();
    const b = selBounds(sel, v);
    let mr = 0;
    let mc = 0;
    for (const [r, cells] of s.rows) {
      mr = Math.max(mr, r);
      for (const c of cells.keys()) mc = Math.max(mc, c);
    }
    b.c2 = Math.min(b.c2, Math.max(b.c1, mc));
    let rows: number[] | undefined;
    if (v.order) {
      rows = selRows(sel, v);
      while (rows.length > 1 && !s.rows.get(rows[rows.length - 1]!)?.size) rows.pop();
    } else b.r2 = Math.min(b.r2, Math.max(b.r1, mr));
    cut &&= !this.readOnly;
    this.clip = copyRange(s, b, cut, rows);
    if (cut) {
      const bs: Bounds[] = rows ? runs(rows, b.c1, b.c2) : [b];
      this.apply(bs.map((x) => ({ op: "clear", tab: s.name, range: boundsText(x) })));
    }
    return this.clip.text;
  }

  /** Pastes at the selection; rows go to successive displayed rows. */
  paste(text: string): void {
    if (this.readOnly || !text) return;
    const s = this.wb.activeSheet;
    const v = this.view();
    const b = displayBounds(this.syncSel(), v);
    if (!b) return;
    // Past the last displayed row, rows continue after the last displayed stored
    // row (skipping hidden rows that hold data), growing the sheet as needed.
    const o = v.order;
    let next = o ? o.reduce((m, r) => Math.max(m, r), -1) : 0;
    const at = o
      ? (i: number) => {
          const d = b.r1 + i;
          if (d < o.length) return o[d]!;
          do next++;
          while (s.rows.get(next)?.size);
          return next;
        }
      : undefined;
    const p = pasteOps(text, this.clip, b, s.name, at);
    if (!p.rows.length) return;
    // Large pastes run in slices so the page stays responsive while they apply.
    if (p.rows.length * p.cols > ASYNC_PASTE_CELLS) {
      void this.wb.applyAsync(p.ops, { origin: "user" }).then((r) => {
        if (r.ok) this.selectPasted(p.rows, b.c1, p.cols);
      });
      return;
    }
    if (!this.apply(p.ops).ok) return;
    this.selectPasted(p.rows, b.c1, p.cols);
  }

  /** Selects the pasted rows that are displayed now. */
  private selectPasted(rows: number[], c1: number, cols: number): void {
    const v2 = this.view();
    const ds = rows.map((r) => toDisplay(v2, r)).filter((d) => d >= 0);
    if (!ds.length) return this.update();
    this.setSel({
      anchor: { row: toStored(v2, ds[0]!), col: c1 },
      focus: {
        row: toStored(
          v2,
          ds.reduce((m, d) => Math.max(m, d)),
        ),
        col: c1 + cols - 1,
      },
    });
  }

  handle(): SpreadsheetHandle {
    const wb = this.wb;
    return {
      workbook: wb,
      apply: (ops, opts) => wb.apply(ops, opts),
      applyAsync: (ops, opts) => wb.applyAsync(ops, opts),
      snapshot: () => wb.snapshot(),
      read: (range, opts) => wb.read(range, opts),
      undo: (opts) => wb.undo(opts),
      redo: (opts) => wb.redo(opts),
      flash: (ranges, opts) => this.flash(ranges, opts),
      select: (range) => void this.select(range),
      focus: () => this.focusGrid(),
    };
  }
}

/**
 * The spreadsheet component. Pass `ref` (Preact 11 forwards it as a prop) to
 * get a SpreadsheetHandle for driving the sheet from code.
 */
export function Spreadsheet(props: SpreadsheetProps & { ref?: Ref<SpreadsheetHandle> }) {
  const { workbook, initialSnapshot } = props;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- initialSnapshot is read once
  const wb = useMemo(() => workbook ?? createWorkbook(initialSnapshot), [workbook]);
  const c = useMemo(() => new Ctl(wb), [wb]);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  c.props = props;
  c.update = () => bump(0);
  useWorkbook(wb, (e) => c.onEvent(e));
  useImperativeHandle(props.ref ?? null, () => c.handle(), [c]);
  useEffect(() => {
    const up = c.dragEnd;
    const types = ["copy", "cut", "paste"] as const;
    for (const t of types) document.addEventListener(t, c.onClip);
    window.addEventListener("mouseup", up);
    return () => {
      for (const t of types) document.removeEventListener(t, c.onClip);
      window.removeEventListener("mouseup", up);
      for (const t of c.timers) clearTimeout(t);
      c.timers.clear();
    };
  }, [c]);
  c.syncSel();
  const h = props.height ?? 480;
  const cp: ChromeProps = { ui: c, version: c.uiVer };
  const menu = c.menu;
  return (
    <div
      class={`ss-root${props.class ? ` ${props.class}` : ""}${props.readOnly ? " ss-ro" : ""}`}
      style={{ height: typeof h === "number" ? `${h}px` : h }}
      onMouseDown={c.rootDown}
    >
      {props.toolbar !== false && <Toolbar {...cp} />}
      {props.formulaBar !== false && <FormulaBar c={c} />}
      <FilterChips {...cp} />
      {c.find && <FindBar c={c} />}
      <Grid c={c} />
      {props.tabs !== false && <TabBar {...cp} />}
      {c.ctx && (
        <ContextMenu
          c={c}
          kind={c.ctx.kind}
          anchor={pointAnchor(c.ctx.x, c.ctx.y)}
          onClose={() => {
            c.ctx = null;
            c.update();
            c.focusGrid();
          }}
        />
      )}
      {c.tagMgr && (
        <TagManager
          {...cp}
          anchor={c.tagMgr}
          onClose={() => {
            c.tagMgr = null;
            c.update();
          }}
        />
      )}
      {menu && (
        <FilterMenu
          {...cp}
          col={menu.col}
          anchor={menu.anchor}
          onClose={() => {
            c.menu = null;
            c.update();
            c.focusGrid();
          }}
        />
      )}
    </div>
  );
}
