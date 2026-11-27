// oxlint-disable react/immutability, react/refs -- the UI controller is a mutable object by design
// Top-level component: owns the UI controller (selection, editing, clipboard,
// keyboard) and renders the chrome, formula bar and grid.

import type { Ref } from "preact";
import { useEffect, useImperativeHandle, useMemo, useReducer } from "preact/hooks";
import {
  type ApplyResult,
  type CellAddr,
  type ChangeEvent,
  createWorkbook,
  type Bounds,
  formatCellAddress,
  formatRange,
  inputToEditText,
  isTags,
  type Op,
  parseRange,
  parseTypedInput,
  type Workbook,
} from "../core/index.ts";
import { type Clip, copyRange, pasteOps, readClipboard, writeClipboard } from "./clipboard.ts";
import { FilterChips } from "./FilterChips.tsx";
import { FilterMenu } from "./FilterMenu.tsx";
import { FormulaBar } from "./FormulaBar.tsx";
import { Grid } from "./Grid.tsx";
import {
  boundsText,
  canPointRef,
  columnHasTags,
  columnTags,
  completeTag,
  displayBounds,
  keyAction,
  moveSel,
  runs,
  selBounds,
  selRange,
  selRanges,
  selRows,
  single,
  tagSuggestions,
  tagToken,
  toDisplay,
  toStored,
  type View,
  viewOf,
} from "./selection.ts";
import { TabBar } from "./TabBar.tsx";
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
  /** Highlighted tag suggestion, -1 for none. */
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

/** UI state and actions. Implements the chrome contract (UiController). */
export class Ctl implements UiController {
  sel: Sel = single(0, 0);
  private selSheet = "";
  private saved = new Map<string, Sel>();
  edit: Edit | null = null;
  clip: Clip | null = null;
  menu: { col: number; anchor: DOMRect } | null = null;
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
  drag: "cells" | "ref" | "cols" | "rows" | null = null;
  private dragFrom: CellAddr = { row: 0, col: 0 };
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

  /** Ops of kind `op` over the displayed cells of the selection (one per run of stored rows). */
  private onSel(o: { op: "clear" } | { op: "format"; bold?: boolean; italic?: boolean }): void {
    const tab = this.wb.activeSheet.name;
    const ops = selRanges(this.syncSel(), this.view()).map((range) => ({ ...o, tab, range }));
    if (ops.length) this.apply(ops as Op[]);
  }

  undo(): boolean {
    return !this.readOnly && this.wb.undo();
  }
  redo(): boolean {
    return !this.readOnly && this.wb.redo();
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
    if (e.sheetId !== this.wb.activeSheet.id && this.wb.getSheet(e.sheetId))
      this.wb.setActiveTab(e.sheetId);
  }

  apply(ops: Op[]): ApplyResult {
    if (this.readOnly)
      return {
        ok: false,
        errors: [{ index: -1, op: ops, code: "readOnly", message: "the spreadsheet is read-only" }],
      };
    return this.wb.apply(ops);
  }

  focusGrid(): void {
    this.gridEl?.focus({ preventScroll: true });
  }

  openFilterMenu(col: number, anchor: DOMRect): void {
    this.menu = { col, anchor };
    this.update();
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
    if (cb && e.source !== "view") cb(this.wb.snapshot(), e.ops ?? []);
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
    const sel: Sel = { anchor: cl(r.start), focus: cl(r.end) };
    this.setSel(mode ? { ...sel, mode } : sel, true);
    return true;
  }

  // ---------------------------------------------------------------- editing

  startEdit(text?: string, src: "cell" | "bar" = "cell"): void {
    if (this.readOnly) return;
    const s = this.wb.activeSheet;
    const { row, col } = this.syncSel().anchor;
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
      sug: asTags && tagToken(t, t.length).token ? 0 : -1,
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
    if (s && e.text !== inputToEditText(s.rows.get(e.row)?.get(e.col)?.input ?? null)) {
      const input = parseTypedInput(e.text, { asTags: e.tags !== null });
      this.apply([{ op: "set", tab: s.name, range: formatCellAddress(e), values: [[input]] }]);
    }
    if (dr || dc) this.setSel(moveSel(this.syncSel(), this.view(), dr, dc, false), true);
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
    e.sug = e.tags && tagToken(text, caret).token ? 0 : -1;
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
    return e?.tags && !e.hide ? tagSuggestions(e.text, e.caret, e.tags) : [];
  }

  complete(tag: string): void {
    const e = this.edit;
    if (!e) return;
    const r = completeTag(e.text, e.caret, tag);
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
    const txt = formatRange(
      {
        start: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
        end: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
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

  cellDown(row: number, col: number, ev: MouseEvent): void {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const e = this.edit;
    if (e) {
      const inp = e.src === "bar" ? this.barInput : this.cellInput;
      if (inp?.selectionStart != null) e.caret = inp.selectionStart;
      if (e.point || canPointRef(e.text, e.caret)) {
        if (!ev.shiftKey) this.dragFrom = { row, col };
        this.drag = "ref";
        this.pointRef(this.dragFrom, { row, col });
        return;
      }
      const away = e.sheetId !== this.wb.activeSheet.id;
      this.commit();
      if (away) return this.focusGrid();
    }
    const s = this.syncSel();
    this.drag = "cells";
    this.setSel(ev.shiftKey ? { anchor: s.anchor, focus: { row, col } } : single(row, col));
    this.focusGrid();
  }

  headDown(kind: "cols" | "rows", i: number, ev: MouseEvent): void {
    if (ev.button !== 0) return;
    ev.preventDefault();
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
    if (d === "ref" && row !== null && col !== null) this.pointRef(this.dragFrom, { row, col });
    else if (d === "cells" && row !== null && col !== null)
      this.setSel({ anchor: s.anchor, focus: { row, col } });
    else if (d === "cols" && col !== null)
      this.setSel({ anchor: s.anchor, focus: { row: s.anchor.row, col }, mode: "cols" });
    else if (d === "rows" && row !== null)
      this.setSel({ anchor: s.anchor, focus: { row, col: s.anchor.col }, mode: "rows" });
  }

  selectAll(): void {
    const s = this.syncSel();
    this.setSel({ anchor: s.anchor, focus: { ...s.anchor }, mode: "all" });
  }

  // ---------------------------------------------------------------- keyboard

  onKey = (ev: KeyboardEvent): void => {
    if (ev.target !== this.gridEl || ev.isComposing) return;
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
    const on = !this.wb.activeSheet.rows.get(row)?.get(col)?.style?.[k];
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
    const at = v.order ? (i: number) => toStored(v, b.r1 + i) : undefined;
    const p = pasteOps(text, this.clip, b, s.name, at);
    if (!p.rows.length || !this.apply(p.ops).ok) return;
    this.setSel({
      anchor: { row: p.rows[0]!, col: b.c1 },
      focus: { row: p.rows[p.rows.length - 1]!, col: b.c1 + p.cols - 1 },
    });
  }

  handle(): SpreadsheetHandle {
    const wb = this.wb;
    return {
      workbook: wb,
      apply: (ops) => wb.apply(ops),
      snapshot: () => wb.snapshot(),
      read: (range, opts) => wb.read(range, opts),
      undo: () => wb.undo(),
      redo: () => wb.redo(),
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
    const up = () => (c.drag = null);
    const types = ["copy", "cut", "paste"] as const;
    for (const t of types) document.addEventListener(t, c.onClip);
    window.addEventListener("mouseup", up);
    return () => {
      for (const t of types) document.removeEventListener(t, c.onClip);
      window.removeEventListener("mouseup", up);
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
      <Grid c={c} />
      {props.tabs !== false && <TabBar {...cp} />}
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
