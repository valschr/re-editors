// oxlint-disable react/immutability -- pointer state lives in refs that handlers update between renders
// The editing stage: the current slide scaled to fit, selection, move with
// snapping guides, resize handles, in-place text editing and overflow marks.
// Every change ends in one operation batch; drags only preview until release.

import type { CSSProperties } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ApplyOptions, ApplyResult } from "../core/deck.ts";
import { TEXT_LAYOUT } from "../core/lint.ts";
import { type Box, CANVAS, type Element, type Paragraph, type Slide } from "../core/model.ts";
import type { Op } from "../core/ops.ts";
import type { ThemeTokens } from "../core/themes.ts";
import { SlideView, textStyle } from "./render.tsx";
import { TextEditor, type TextEditorApi } from "./TextEditor.tsx";

export interface Editing {
  id: string;
  /** Table cell being edited. */
  cell?: [row: number, col: number];
  /** Screen point that started editing (caret placement). */
  point?: { x: number; y: number };
}

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

interface Props {
  slide: Slide;
  theme: ThemeTokens;
  selection: readonly string[];
  onSelect: (ids: string[]) => void;
  editing: Editing | null;
  onEdit: (e: Editing | null) => void;
  apply: (ops: Op[], opts?: ApplyOptions) => ApplyResult;
  undo: () => void;
  redo: () => void;
  readOnly: boolean;
  flash: ReadonlySet<string>;
  editorApi: { current: TextEditorApi | null };
  onLinkRequest: () => void;
  /** Double-click on an image: replace its picture. */
  onPickImage: (element: string) => void;
  onDropFiles: (files: File[], at: { x: number; y: number }) => void;
  onContextMenu: (e: MouseEvent, element: string | null) => void;
}

/** An attribute value safe inside a quoted selector (no CSS.escape in every DOM). */
const attr = (v: string) => v.replace(/["\\]/g, "\\$&");

/** Snap distance in screen px. */
const SNAP_PX = 6;

/** Moves `box` by (dx, dy), snapping its edges and centre to the targets. */
export function snapMove(
  box: Box,
  dx: number,
  dy: number,
  xs: readonly number[],
  ys: readonly number[],
  threshold: number,
): { dx: number; dy: number; gx: number | undefined; gy: number | undefined } {
  const pick = (start: number, size: number, d: number, targets: readonly number[]) => {
    let best: { adj: number; at: number } | undefined;
    for (const v of [start + d, start + d + size / 2, start + d + size])
      for (const t of targets) {
        const adj = t - v;
        if (Math.abs(adj) <= threshold && (!best || Math.abs(adj) < Math.abs(best.adj)))
          best = { adj, at: t };
      }
    return best;
  };
  const bx = pick(box.x, box.w, dx, xs);
  const by = pick(box.y, box.h, dy, ys);
  return { dx: dx + (bx?.adj ?? 0), dy: dy + (by?.adj ?? 0), gx: bx?.at, gy: by?.at };
}

/** The box after dragging `handle` by (dx, dy); `keep` keeps the aspect ratio. */
export function resizeBox(
  b: Box,
  handle: Handle,
  dx: number,
  dy: number,
  keep: boolean,
  min: number,
): Box {
  let { x, y, w, h } = b;
  if (handle.includes("e")) w = b.w + dx;
  if (handle.includes("w")) {
    w = b.w - dx;
    x = b.x + dx;
  }
  if (handle.includes("s")) h = b.h + dy;
  if (handle.includes("n")) {
    h = b.h - dy;
    y = b.y + dy;
  }
  if (keep && b.w > 0 && b.h > 0) {
    const ratio = b.w / b.h;
    if (handle === "n" || handle === "s") w = h * ratio;
    else if (handle === "e" || handle === "w") h = w / ratio;
    else if (Math.abs(w / b.w) > Math.abs(h / b.h)) h = w / ratio;
    else w = h * ratio;
    if (handle.includes("w")) x = b.x + b.w - w;
    if (handle.includes("n")) y = b.y + b.h - h;
    if (handle === "n" || handle === "s") x = b.x + (b.w - w) / 2;
    if (handle === "e" || handle === "w") y = b.y + (b.h - h) / 2;
  }
  if (w < min) {
    if (handle.includes("w")) x -= min - w;
    w = min;
  }
  if (h < min) {
    if (handle.includes("n")) y -= min - h;
    h = min;
  }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

type Drag =
  | {
      kind: "move";
      ids: string[];
      x0: number;
      y0: number;
      active: boolean;
      boxes: Map<string, Box>;
    }
  | { kind: "resize"; id: string; handle: Handle; x0: number; y0: number; box: Box; line: boolean };

export function Canvas(props: Props) {
  const { slide, theme, selection, editing } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const [preview, setPreviewState] = useState<Map<string, Box> | null>(null);
  // Pointer handlers can run before a re-render; they read the preview from here.
  const previewRef = useRef<Map<string, Box> | null>(null);
  const setPreview = (p: Map<string, Box> | null) => {
    previewRef.current = p;
    setPreviewState(p);
  };
  const [guides, setGuides] = useState<{ x?: number | undefined; y?: number | undefined }>({});
  const [overflow, setOverflow] = useState<string[]>([]);
  const drag = useRef<Drag | null>(null);
  // Pointer capture retargets click and dblclick to the stage, so remember what was pressed.
  const pressed = useRef<{ id: string; cell?: string | undefined } | null>(null);

  // Fit the 1920×1080 stage into the available space.
  useLayoutEffect(() => {
    const el = wrap.current!;
    const fit = () => {
      const w = el.clientWidth - 48;
      const h = el.clientHeight - 48;
      if (w > 0 && h > 0) setScale(Math.max(0.05, Math.min(w / CANVAS.w, h / CANVAS.h)));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure text overflow exactly (the core lint estimates it; see DESIGN.md).
  useLayoutEffect(() => {
    const root = stage.current;
    if (!root) return;
    const over: string[] = [];
    for (const el of slide.elements) {
      if (el.type === "image" || el.type === "table") continue;
      const node = root.querySelector<HTMLElement>(
        `.sl-slide [data-id="${attr(el.id)}"] .sl-text:not(.sl-prompt) .sl-flow`,
      );
      if (node && node.offsetHeight > el.h - 2 * TEXT_LAYOUT.padY + 2) over.push(el.id);
    }
    setOverflow((prev) => (prev.join() === over.join() ? prev : over));
  }, [slide, theme, editing]);

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const byId = (id: string) => slide.elements.find((e) => e.id === id);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    wrap.current?.focus({ preventScroll: true });
    const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle as
      | Handle
      | undefined;
    const elNode = target.closest<HTMLElement>(".sl-slide .sl-el");
    pressed.current = elNode
      ? { id: elNode.dataset.id!, cell: target.closest<HTMLElement>("td[data-cell]")?.dataset.cell }
      : null;
    const p = toCanvas(e);
    if (props.readOnly) {
      props.onSelect(elNode ? [elNode.dataset.id!] : []);
      return;
    }
    if (handle && selection.length === 1) {
      const el = byId(selection[0]!);
      if (!el) return;
      drag.current = {
        kind: "resize",
        id: el.id,
        handle,
        x0: p.x,
        y0: p.y,
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
        line: el.type === "shape" && el.shape === "line",
      };
    } else if (elNode) {
      const id = elNode.dataset.id!;
      if (editing?.id === id) return;
      let ids: string[];
      if (e.shiftKey)
        ids = selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
      else ids = selection.includes(id) ? [...selection] : [id];
      props.onSelect(ids);
      if (editing) props.onEdit(null);
      const boxes = new Map<string, Box>();
      for (const s of ids) {
        const el = byId(s);
        if (el) boxes.set(s, { x: el.x, y: el.y, w: el.w, h: el.h });
      }
      drag.current = { kind: "move", ids, x0: p.x, y0: p.y, active: false, boxes };
    } else {
      props.onSelect([]);
      if (editing) props.onEdit(null);
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toCanvas(e);
    let dx = p.x - d.x0;
    let dy = p.y - d.y0;
    if (d.kind === "move") {
      if (!d.active && Math.hypot(dx * scale, dy * scale) < 3) return;
      d.active = true;
      const all = [...d.boxes.values()];
      const union = {
        x: Math.min(...all.map((b) => b.x)),
        y: Math.min(...all.map((b) => b.y)),
        w: Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x)),
        h: Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y)),
      };
      let gx: number | undefined;
      let gy: number | undefined;
      if (!e.altKey) {
        const others = slide.elements.filter((x) => !d.boxes.has(x.id));
        const xs = [
          0,
          CANVAS.w / 2,
          CANVAS.w,
          ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w]),
        ];
        const ys = [
          0,
          CANVAS.h / 2,
          CANVAS.h,
          ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h]),
        ];
        ({ dx, dy, gx, gy } = snapMove(union, dx, dy, xs, ys, SNAP_PX / scale));
      }
      const next = new Map<string, Box>();
      for (const [id, b] of d.boxes)
        next.set(id, { ...b, x: Math.round(b.x + dx), y: Math.round(b.y + dy) });
      setPreview(next);
      setGuides({ x: gx, y: gy });
    } else {
      const box = resizeBox(d.box, d.handle, dx, dy, e.shiftKey, d.line ? 0 : 8);
      setPreview(new Map([[d.id, box]]));
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    const pv = previewRef.current;
    setPreview(null);
    setGuides({});
    if (!d || !pv) return;
    const ops: Op[] = [];
    for (const [id, b] of pv) {
      const el = byId(id);
      if (el && (el.x !== b.x || el.y !== b.y || el.w !== b.w || el.h !== b.h))
        ops.push({
          op: "updateElement",
          slide: slide.id,
          element: id,
          x: b.x,
          y: b.y,
          ...(d.kind === "resize" && { w: b.w, h: b.h }),
        });
    }
    if (ops.length) props.apply(ops);
  };

  const onDblClick = (e: MouseEvent) => {
    if (props.readOnly) return;
    const node = (e.target as HTMLElement).closest<HTMLElement>(".sl-slide .sl-el");
    const id = node?.dataset.id ?? pressed.current?.id;
    const el = id ? byId(id) : undefined;
    if (!el) return;
    if (el.type === "image") return props.onPickImage(el.id);
    if (el.type === "shape" && el.shape === "line") return;
    const point = { x: e.clientX, y: e.clientY };
    if (el.type === "table") {
      const cell =
        (e.target as HTMLElement).closest<HTMLElement>("td[data-cell]")?.dataset.cell ??
        pressed.current?.cell;
      const [r, c] = (cell ?? "0:0").split(":").map(Number);
      props.onEdit({ id: el.id, cell: [r!, c!], point });
    } else props.onEdit({ id: el.id, point });
    props.onSelect([el.id]);
  };

  // Leaving the slide or deleting the element ends editing.
  useEffect(() => {
    if (editing && !byId(editing.id)) props.onEdit(null);
  });

  const previewStyle = preview
    ? new Map<string, CSSProperties>(
        [...preview].map(([id, b]) => [
          id,
          { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` },
        ]),
      )
    : undefined;
  const boxOf = (el: Element): Box => preview?.get(el.id) ?? el;
  const inv = 1 / scale;

  return (
    <div
      ref={wrap}
      class="sl-canvas"
      tabIndex={-1}
      aria-label="Slide canvas"
      onDragOver={(e) => {
        if (!props.readOnly && e.dataTransfer?.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
          f.type.startsWith("image/"),
        );
        if (!files.length || props.readOnly) return;
        e.preventDefault();
        props.onDropFiles(files, toCanvas(e));
      }}
    >
      <div
        class="sl-stage-box"
        style={{ width: `${CANVAS.w * scale}px`, height: `${CANVAS.h * scale}px` }}
      >
        <div
          ref={stage}
          class="sl-stage"
          style={{ transform: `scale(${scale})`, "--sl-inv": inv }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDblClick={onDblClick}
          onContextMenu={(e) => {
            const node = (e.target as HTMLElement).closest<HTMLElement>(".sl-slide .sl-el");
            if (editing && node?.dataset.id === editing.id) return;
            e.preventDefault();
            const id = node?.dataset.id ?? null;
            if (id && !selection.includes(id)) props.onSelect([id]);
            props.onContextMenu(e, id);
          }}
        >
          <SlideView
            slide={slide}
            theme={theme}
            mode="edit"
            editing={editing && !editing.cell ? editing.id : undefined}
            preview={previewStyle}
          />
          <div class="sl-overlay">
            {slide.elements.map((el) => {
              const b = boxOf(el);
              const sel = selection.includes(el.id);
              const over = overflow.includes(el.id);
              const flash = props.flash.has(el.id);
              if (!sel && !over && !flash) return null;
              return (
                <div
                  key={el.id}
                  class={`sl-box${sel ? " sel" : ""}${over ? " over" : ""}${flash ? " flash" : ""}`}
                  style={{
                    left: `${b.x}px`,
                    top: `${b.y}px`,
                    width: `${b.w}px`,
                    height: `${b.h}px`,
                  }}
                  title={over ? "Text overflows this box" : undefined}
                >
                  {sel &&
                    selection.length === 1 &&
                    !props.readOnly &&
                    editing?.id !== el.id &&
                    (el.type === "shape" && el.shape === "line"
                      ? (["nw", "se"] as Handle[])
                      : HANDLES
                    ).map((h) => <div key={h} class={`sl-handle h-${h}`} data-handle={h} />)}
                </div>
              );
            })}
            {guides.x !== undefined && <div class="sl-guide v" style={{ left: `${guides.x}px` }} />}
            {guides.y !== undefined && <div class="sl-guide h" style={{ top: `${guides.y}px` }} />}
          </div>
          {editing && <EditorFor {...props} editing={editing} scale={scale} stage={stage} />}
        </div>
      </div>
    </div>
  );
}

/** The in-place editor over the element (or table cell) being edited. */
function EditorFor(
  props: Props & { editing: Editing; scale: number; stage: { current: HTMLDivElement | null } },
) {
  const { slide, theme, editing } = props;
  const el = slide.elements.find((e) => e.id === editing.id);
  if (!el || el.type === "image") return null;
  const mergeKey = `text:${slide.id}:${el.id}${editing.cell ? `:${editing.cell.join(":")}` : ""}`;
  const common = {
    label: `Text of ${el.id}`,
    onExit: () => props.onEdit(null),
    onUndo: props.undo,
    onRedo: props.redo,
    onLinkRequest: props.onLinkRequest,
    point: editing.point,
    apiRef: props.editorApi,
  };
  if (el.type === "table") {
    const [r, c] = editing.cell ?? [0, 0];
    const cell = el.cells[r]?.[c];
    if (!cell) return null;
    const td = props.stage.current?.querySelector<HTMLElement>(
      `.sl-slide [data-id="${attr(el.id)}"] td[data-cell="${r}:${c}"]`,
    );
    const box = td
      ? { x: el.x + td.offsetLeft, y: el.y + td.offsetTop, w: td.offsetWidth, h: td.offsetHeight }
      : { x: el.x, y: el.y, w: el.w / (el.cells[0]?.length ?? 1), h: el.h / el.cells.length };
    const st = textStyle(el, theme);
    const rows = el.cells.length;
    const cols = el.cells[0]!.length;
    return (
      <TextEditor
        key={`${el.id}:${r}:${c}`}
        {...common}
        class="sl-cell-editor"
        paragraphs={cell}
        style={Object.assign({}, st, {
          position: "absolute",
          left: `${box.x}px`,
          top: `${box.y}px`,
          width: `${box.w}px`,
          minHeight: `${box.h}px`,
          padding: `${TEXT_LAYOUT.cellPadY}px ${TEXT_LAYOUT.cellPadX}px`,
          background:
            r === 0 && el.header !== false ? theme.colors.surface : theme.colors.background,
          fontWeight: r === 0 && el.header !== false ? 600 : undefined,
        })}
        onCommit={(ps: Paragraph[]) => {
          const cells = el.cells.map((row, i) => row.map((x, j) => (i === r && j === c ? ps : x)));
          props.apply([{ op: "updateElement", slide: slide.id, element: el.id, cells }], {
            mergeKey,
          });
        }}
        onTab={(back) => {
          let i = r * cols + c + (back ? -1 : 1);
          i = Math.max(0, Math.min(rows * cols - 1, i));
          props.onEdit({ id: el.id, cell: [Math.floor(i / cols), i % cols] });
        }}
      />
    );
  }
  const ps = el.type === "text" ? el.paragraphs : (el.text ?? []);
  return (
    <TextEditor
      key={el.id}
      {...common}
      paragraphs={ps}
      style={Object.assign({}, textStyle(el, theme), {
        position: "absolute",
        left: `${el.x}px`,
        top: `${el.y}px`,
        width: `${el.w}px`,
        height: `${el.h}px`,
      })}
      onCommit={(next: Paragraph[]) =>
        props.apply([{ op: "setText", slide: slide.id, element: el.id, paragraphs: next }], {
          mergeKey,
        })
      }
    />
  );
}
