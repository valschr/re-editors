// oxlint-disable react/immutability, react/refs -- the UI controller is a mutable object by design
// Virtualized grid: one scroll container, a spacer-sized canvas, sticky
// column headers and row gutter. Only visible rows and columns (plus
// overscan) are rendered; rows are memoized and re-render only when one of
// their cells changed or the layout did.

import { Component, type ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import {
  type Cell,
  cellValue,
  DEFAULT_COL_WIDTH,
  formatValue,
  indexToCol,
  isError,
  isTags,
  ROW_HEIGHT as H,
  type Sheet,
  tagColor,
} from "../core/index.ts";
import { referencedRanges } from "../formula/index.ts";
import { CellEditor } from "./CellEditor.tsx";
import { ChevronDown } from "./icons.tsx";
import {
  colAt,
  displayBounds,
  displaySpan,
  REF_COLORS,
  rowsShown,
  toDisplay,
  toStored,
} from "./selection.ts";
import type { Ctl } from "./Spreadsheet.tsx";

/** Row-number gutter width (px). */
export const GUTTER = 48;
const OVERSCAN_ROWS = 8;
const OVERSCAN_COLS = 2;
const MIN_WIDTH = 24;

/** Renders one cell's content; exported for tests. */
export function cellContent(
  sheet: Sheet,
  cell: Cell | undefined,
): [string, ComponentChildren, (string | undefined)?] {
  const input = cell?.input;
  const st = cell?.style;
  let cls = "ss-cell";
  if (st?.bold) cls += " ss-b";
  if (st?.italic) cls += " ss-i";
  if (st?.strike) cls += " ss-s";
  if (isTags(input))
    return [
      `${cls} ss-tags`,
      input.tags.map((t) => (
        <span key={t} class={`ss-tag ss-tag-${tagColor(sheet, t)}`}>
          {t}
        </span>
      )),
    ];
  const v = cellValue(cell);
  if (typeof v === "number") return [`${cls} ss-num`, formatValue(v, st?.numFmt)];
  if (typeof v === "boolean") return [`${cls} ss-bool`, v ? "TRUE" : "FALSE"];
  if (isError(v)) return [`${cls} ss-err`, v.error, v.message];
  return [cls, v];
}

interface RowProps {
  sheet: Sheet;
  row: number;
  d: number;
  c0: number;
  c1: number;
  lefts: number[];
  stamp: number;
  epoch: number;
  idp: string;
}

class Row extends Component<RowProps> {
  override shouldComponentUpdate(n: RowProps): boolean {
    const p = this.props as unknown as Record<string, unknown>;
    for (const k in n) if ((n as unknown as Record<string, unknown>)[k] !== p[k]) return true;
    return false;
  }
  override render({ sheet, row, d, c0, c1, lefts, idp }: RowProps) {
    const cells = sheet.rows.get(row);
    const out = [];
    for (let col = c0; col < c1; col++) {
      const [cls, body, title] = cellContent(sheet, cells?.get(col));
      const x = lefts[col]!;
      out.push(
        <div
          key={col}
          id={`${idp}-${row}-${col}`}
          role="gridcell"
          aria-colindex={col + 2}
          class={cls}
          data-c={col}
          title={title}
          style={`left:${x}px;width:${lefts[col + 1]! - x}px`}
        >
          {body}
        </div>,
      );
    }
    return (
      <div role="row" class="ss-row" aria-rowindex={d + 2} data-r={row} style={`top:${d * H}px`}>
        {out}
      </div>
    );
  }
}

/** Reads data-r / data-c from the event target's ancestors. */
function hit(e: Event): [number | null, number | null] {
  const t = e.target as Element;
  const r = t.closest?.("[data-r]") as HTMLElement | null;
  const c = t.closest?.("[data-c]") as HTMLElement | null;
  return [r ? Number(r.dataset.r) : null, c ? Number(c.dataset.c) : null];
}

const box = (top: number, left: number, w: number, h: number) =>
  `top:${top}px;left:${left}px;width:${w}px;height:${h}px`;

export function Grid({ c }: { c: Ctl }) {
  const sheet = c.wb.activeSheet;
  const view = c.view();
  const n = rowsShown(view);
  const ro = c.readOnly;
  const scroller = useRef<HTMLDivElement>(null);
  const pos = useRef({ t: 0, l: 0 });
  // Scroll position per tab: a tab switch saves the old one and restores (or zeroes) the new one.
  const tabPos = useRef(new Map<string, { t: number; l: number }>());
  const tabId = useRef(sheet.id);
  const restore = useRef(false);
  if (tabId.current !== sheet.id) {
    tabPos.current.set(tabId.current, pos.current);
    pos.current = tabPos.current.get(sheet.id) ?? { t: 0, l: 0 };
    tabId.current = sheet.id;
    restore.current = true;
  }
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [rz, setRz] = useState<{ col: number; w: number } | null>(null);
  const [, force] = useReducer((x: number) => x + 1, 0);
  const lefts = useMemo(() => {
    const a = [0];
    for (let i = 0; i < view.cols; i++)
      a.push(a[i]! + (rz?.col === i ? rz.w : (sheet.colWidths[i] ?? DEFAULT_COL_WIDTH)));
    return a;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- epoch: widths changed in place
  }, [sheet, c.epoch, view.cols, rz]);
  const cw = lefts[view.cols]!;
  const vh = vp.h || 600;
  const vw = vp.w || 1200;

  const win = (t: number, l: number) => [
    Math.max(0, Math.floor(t / H) - OVERSCAN_ROWS),
    Math.min(n, Math.ceil((t + vh) / H) + OVERSCAN_ROWS),
    Math.max(0, colAt(lefts, l) - OVERSCAN_COLS),
    Math.min(view.cols, colAt(lefts, l + vw - GUTTER) + 1 + OVERSCAN_COLS),
  ];
  const [r0, r1, c0, c1] = win(pos.current.t, pos.current.l) as [number, number, number, number];
  const key = `${r0},${r1},${c0},${c1}`;
  const shown = useRef(key);
  shown.current = key;
  c.page = Math.max(1, Math.floor(vh / H) - 2);

  const onScroll = () => {
    const el = scroller.current!;
    pos.current = { t: el.scrollTop, l: el.scrollLeft };
    if (win(el.scrollTop, el.scrollLeft).join() !== shown.current) force(0);
  };

  useLayoutEffect(() => {
    const el = scroller.current!;
    c.gridEl = el;
    const measure = () => setVp({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, [c]);

  const sel = c.syncSel();
  const db = displayBounds(sel, view);
  const fd = toDisplay(view, sel.focus.row);

  // Reveal the selection focus after keyboard moves and jumps.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (restore.current && el) {
      restore.current = false;
      const p = pos.current;
      el.scrollTop = p.t;
      el.scrollLeft = p.l;
      pos.current = p;
    }
    if (!c.scrollPending || !el) return;
    c.scrollPending = false;
    if (fd < 0) return;
    const ch = el.clientHeight || vh;
    const cwv = el.clientWidth || vw;
    const top = H + fd * H;
    if (sel.mode !== "cols" && sel.mode !== "all") {
      if (top < el.scrollTop + H) el.scrollTop = top - H;
      else if (top + H > el.scrollTop + ch) el.scrollTop = top + H - ch;
    }
    const x = GUTTER + lefts[sel.focus.col]!;
    const w = lefts[sel.focus.col + 1]! - lefts[sel.focus.col]!;
    if (sel.mode !== "rows" && sel.mode !== "all") {
      if (x < el.scrollLeft + GUTTER) el.scrollLeft = x - GUTTER;
      else if (x + w > el.scrollLeft + cwv) el.scrollLeft = x + w - cwv;
    }
    onScroll();
  });

  const startResize = (col: number, e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = lefts[col + 1]! - lefts[col]!;
    let w = w0;
    const move = (ev: PointerEvent) => {
      w = Math.max(MIN_WIDTH, Math.round(w0 + ev.clientX - x0));
      setRz({ col, w });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setRz(null);
      if (w !== w0)
        c.apply([{ op: "setColWidth", tab: sheet.name, col: indexToCol(col), width: w }]);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Column headers.
  const heads = [];
  const filtered = new Set(sheet.filters.map((f) => f.col));
  for (let col = c0; col < c1; col++) {
    const x = lefts[col]!;
    const L = indexToCol(col);
    const on = db && col >= db.c1 && col <= db.c2;
    heads.push(
      <div
        key={col}
        role="columnheader"
        aria-colindex={col + 2}
        class={`ss-ch${on ? " ss-hsel" : ""}`}
        data-c={col}
        style={`left:${x}px;width:${lefts[col + 1]! - x}px`}
      >
        <span>{L}</span>
        <button
          type="button"
          tabIndex={-1}
          class={`ss-hbtn${filtered.has(col) || sheet.sort?.col === col ? " ss-on" : ""}`}
          aria-label={`Filter and sort column ${L}`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => c.openFilterMenu(col, e.currentTarget.getBoundingClientRect())}
        >
          <ChevronDown size={12} />
        </button>
        {!ro && (
          <div
            class="ss-resize"
            aria-hidden="true"
            onPointerDown={(e) => startResize(col, e)}
            onMouseDown={(e) => e.stopPropagation()}
          />
        )}
      </div>,
    );
  }

  // Rows and gutter.
  const rows = [];
  const gutter = [];
  for (let d = r0; d < r1; d++) {
    const row = toStored(view, d);
    const on = db && d >= db.r1 && d <= db.r2;
    gutter.push(
      <div key={row} class={`ss-rh${on ? " ss-hsel" : ""}`} data-r={row} style={`top:${d * H}px`}>
        {row + 1}
      </div>,
    );
    rows.push(
      <Row
        key={row}
        sheet={sheet}
        row={row}
        d={d}
        c0={c0}
        c1={c1}
        lefts={lefts}
        stamp={c.stamps.get(row) ?? 0}
        epoch={c.epoch}
        idp={c.idp}
      />,
    );
  }

  // Overlays: selection, active cell, formula references, editor.
  const overlays = [];
  const rect = (r1: number, c1: number, r2: number, c2: number) =>
    box(r1 * H, lefts[c1]!, lefts[c2 + 1]! - lefts[c1]!, (r2 - r1 + 1) * H);
  if (db && (db.r1 !== db.r2 || db.c1 !== db.c2))
    overlays.push(<div key="sel" class="ss-sel" style={rect(db.r1, db.c1, db.r2, db.c2)} />);
  const ad = toDisplay(view, sel.anchor.row);
  if (ad >= 0)
    overlays.push(
      <div key="act" class="ss-act" style={rect(ad, sel.anchor.col, ad, sel.anchor.col)} />,
    );
  // References are highlighted on the tab they point to (also while pointing from another tab).
  const any = c.edit;
  const ed = any && any.sheetId === sheet.id ? any : null;
  if (any?.text.startsWith("=")) {
    const lname = sheet.name.toLowerCase();
    const home = c.wb.getSheet(any.sheetId)?.name ?? "";
    referencedRanges(any.text).forEach((r, i) => {
      const { start, end } = r.range;
      if ((r.range.sheet ?? home).toLowerCase() !== lname) return;
      // Over the displayed rows of the range (a sorted view can reverse its ends).
      const span = displaySpan(view, start.row, end.row);
      if (!span || start.col >= view.cols) return;
      const cc = Math.min(end.col, view.cols - 1);
      overlays.push(
        <div
          key={`r${i}`}
          class={`ss-refbox ss-ref${i % REF_COLORS}`}
          style={rect(span[0], start.col, span[1], cc)}
        />,
      );
    });
  }
  const edD = ed ? toDisplay(view, ed.row) : -1;

  const activeRendered = ad >= r0 && ad < r1 && sel.anchor.col >= c0 && sel.anchor.col < c1;
  return (
    <div
      ref={scroller}
      class="ss-grid"
      role="grid"
      tabIndex={0}
      aria-label="Spreadsheet"
      aria-rowcount={n + 1}
      aria-colcount={view.cols + 1}
      aria-multiselectable="true"
      aria-readonly={ro || undefined}
      aria-activedescendant={
        activeRendered ? `${c.idp}-${sel.anchor.row}-${sel.anchor.col}` : undefined
      }
      onKeyDown={c.onKey}
      onScroll={onScroll}
    >
      <div class="ss-canvas" style={`width:${GUTTER + cw}px;height:${H + n * H}px`}>
        <div class="ss-head" role="row" aria-rowindex={1}>
          <div
            class="ss-corner"
            aria-label="Select all"
            onMouseDown={(e) => (e.preventDefault(), c.selectAll(), c.focusGrid())}
          />
          <div
            class="ss-heads"
            style={`width:${cw}px`}
            onMouseDown={(e) => {
              const [, col] = hit(e);
              if (col !== null) c.headDown("cols", col, e);
            }}
            onContextMenu={(e) => {
              const [, col] = hit(e);
              if (col !== null) c.contextMenu("cols", 0, col, e);
            }}
            onMouseOver={(e) => c.over(null, hit(e)[1])}
          >
            {heads}
          </div>
        </div>
        <div class="ss-body" style={`height:${n * H}px`}>
          <div
            class="ss-gutter"
            aria-hidden="true"
            onMouseDown={(e) => {
              const [row] = hit(e);
              if (row !== null) c.headDown("rows", row, e);
            }}
            onContextMenu={(e) => {
              const [row] = hit(e);
              if (row !== null) c.contextMenu("rows", row, 0, e);
            }}
            onMouseOver={(e) => c.over(hit(e)[0], null)}
          >
            {gutter}
          </div>
          <div
            class="ss-cells"
            style={`width:${cw}px`}
            onMouseDown={(e) => {
              const [row, col] = hit(e);
              if (row !== null && col !== null) c.cellDown(row, col, e);
            }}
            onContextMenu={(e) => {
              const [row, col] = hit(e);
              if (row !== null && col !== null && !(e.target as Element).closest(".ss-editor"))
                c.contextMenu("cells", row, col, e);
            }}
            onMouseOver={(e) => {
              if (c.drag) c.over(...hit(e));
            }}
            onDblClick={(e) => {
              if (hit(e)[1] !== null && !c.edit) c.startEdit();
            }}
          >
            {rows}
            {overlays}
            {ed && edD >= 0 && ed.col < view.cols && (
              <CellEditor
                c={c}
                top={edD * H}
                left={lefts[ed.col]!}
                width={lefts[ed.col + 1]! - lefts[ed.col]!}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
