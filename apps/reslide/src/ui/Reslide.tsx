// The slide editor component. Pass `ref` (Preact 11 forwards it as a prop) to
// get a ReslideHandle for driving the deck from code.

import type { Ref } from "preact";
import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "preact/hooks";
import { type ApplyOptions, type ApplyResult, createDeck } from "../core/deck.ts";
import { paragraphsToMarkdown } from "../core/markdown.ts";
import {
  CANVAS,
  type Element,
  elementParagraphs,
  type LayoutName,
  type Paragraph,
  paragraphsText,
  type ShapeKind,
} from "../core/model.ts";
import type { Op, SlideRef, StyleInput, ZMove } from "../core/ops.ts";
import {
  addElementOp,
  centred,
  freeSlideId,
  parseTsv,
  plainParagraphs,
  slideToOps,
} from "./actions.ts";
import { Canvas, type Editing } from "./Canvas.tsx";
import { ContextMenu, LinkPrompt, MenuItem } from "./menus.tsx";
import { Notes } from "./Notes.tsx";
import { Present } from "./Present.tsx";
import { SlideStrip } from "./SlideStrip.tsx";
import type { TextEditorApi } from "./TextEditor.tsx";
import { allOf, rangeHasMark, toggleList, toggleMarkRange } from "./textedit.ts";
import { Toolbar, type ToolbarActions } from "./Toolbar.tsx";
import type { ReslideHandle, ReslideProps } from "./types.ts";

const isMac = () => typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);
const NONE: ReadonlySet<string> = new Set();
/** MIME type of re/slide's own clipboard data (with a text/plain copy for other apps). */
export const CLIP_TYPE = "application/x-reslide+json";

type Clip =
  | { kind: "elements"; elements: Element[]; from: string }
  | { kind: "slides"; slides: import("../core/model.ts").Slide[] };

/** Text-bearing content of an element, for toggling marks and lists on the whole element. */
function withParagraphs(
  el: Element,
  fn: (ps: Paragraph[]) => Paragraph[],
  slide: string,
): Op | null {
  if (el.type === "text")
    return { op: "setText", slide, element: el.id, paragraphs: fn(el.paragraphs) };
  if (el.type === "shape" && el.shape !== "line")
    return { op: "setText", slide, element: el.id, paragraphs: fn(el.text ?? []) };
  if (el.type === "table")
    return {
      op: "updateElement",
      slide,
      element: el.id,
      cells: el.cells.map((r) => r.map((c) => fn(c))),
    };
  return null;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function imageSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") return resolve({ w: 800, h: 600 });
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
    img.onerror = () => resolve({ w: 800, h: 600 });
    img.src = src;
  });
}

export function Reslide(props: ReslideProps & { ref?: Ref<ReslideHandle> }) {
  const { deck: given, initialSnapshot } = props;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- initialSnapshot is read once
  const deck = useMemo(() => given ?? createDeck(initialSnapshot), [given]);
  const readOnly = Boolean(props.readOnly);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [current, setCurrent] = useState<string | null>(() => deck.slides[0]?.id ?? null);
  const [selection, setSelection] = useState<string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [area, setArea] = useState<"strip" | "canvas">("canvas");
  const [present, setPresent] = useState<{ start: string | null } | null>(null);
  const [flash, setFlash] = useState<{
    slides: ReadonlySet<string>;
    elements: ReadonlySet<string>;
  }>({ slides: NONE, elements: NONE });
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    slide: string;
    element: string | null;
  } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<{ replace?: string; at?: { x: number; y: number } }>({});
  const editorApi = useRef<TextEditorApi | null>(null);
  const clip = useRef<{ clip: Clip; text: string; pastes: number } | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const curRef = useRef(current);
  curRef.current = current;
  const curIndex = useRef(0);

  const slides = deck.slides;
  const slide = slides.find((s) => s.id === current) ?? slides[0];
  const theme = deck.themeTokens();
  const selected = slide ? slide.elements.filter((e) => selection.includes(e.id)) : [];
  curIndex.current = Math.max(0, slide ? slides.indexOf(slide) : 0);

  // Follow the deck: re-render, keep the current slide valid, tell the host.
  useEffect(() => {
    setCurrent((c) => (c && deck.getSlide(c) ? c : (deck.slides[0]?.id ?? null)));
    return deck.subscribe((e) => {
      const cur = curRef.current;
      const sel = e.selection as { slide?: string } | undefined;
      if (sel?.slide && deck.getSlide(sel.slide) && e.source !== "apply") setCurrent(sel.slide);
      else if (!cur || !deck.getSlide(cur)) {
        // The current slide went away: show the one now at its position.
        const ids = deck.slides.map((s) => s.id);
        setCurrent(ids[Math.min(ids.length - 1, curIndex.current)] ?? null);
      }
      bump(0);
      propsRef.current.onChange?.(deck.snapshot(), e.ops, {
        source: e.source,
        ...(e.origin !== undefined && { origin: e.origin }),
      });
    });
  }, [deck]);

  // Selection only holds elements of the current slide.
  useEffect(() => {
    if (!slide) return;
    const ids = new Set(slide.elements.map((e) => e.id));
    if (selection.some((id) => !ids.has(id))) setSelection(selection.filter((id) => ids.has(id)));
  }, [slide, selection]);

  /** The UI's write path: every change is an op batch with origin "user". */
  const apply = (ops: Op[], opts: ApplyOptions = {}): ApplyResult => {
    if (!ops.length)
      return {
        ok: true,
        changed: { slides: [], elements: [], deck: false },
        inserted: [],
        deleted: [],
        warnings: [],
      };
    const res = deck.apply(ops, {
      origin: "user",
      meta: { before: { slide: curRef.current }, after: { slide: curRef.current } },
      ...opts,
    });
    if (!res.ok) console.warn("reslide: UI operation failed", res.errors);
    return res;
  };
  const undo = () => {
    setEditing(null);
    return deck.undo();
  };
  const redo = () => {
    setEditing(null);
    return deck.redo();
  };
  const goTo = (id: string) => {
    if (id === curRef.current) return;
    setCurrent(id);
    setSelection([]);
    setEditing(null);
  };

  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  useImperativeHandle(
    props.ref ?? null,
    (): ReslideHandle => ({
      deck,
      apply: (ops, opts) => deck.apply(ops, opts),
      snapshot: () => deck.snapshot(),
      read: (s?: SlideRef, o?) => deck.read(s, o),
      lint: (s?: SlideRef) => deck.lint(s),
      present(s?: SlideRef) {
        const target = s === undefined ? curRef.current : (deck.getSlide(s)?.id ?? null);
        if (deck.slides.some((x) => !x.hidden)) setPresent({ start: target });
      },
      undo,
      redo,
      select(s, element) {
        const target = deck.getSlide(s);
        if (!target) throw new Error(`reslide: no slide ${JSON.stringify(s)}`);
        setCurrent(target.id);
        setEditing(null);
        setSelection(element && target.elements.some((e) => e.id === element) ? [element] : []);
      },
      flash(changed, o = {}) {
        rootRef.current?.style.setProperty("--sl-flash-ms", `${o.duration ?? 1500}ms`);
        setFlash({
          slides: new Set((changed.slides ?? []).map((s) => s.id)),
          elements: new Set((changed.elements ?? []).map((e) => e.id)),
        });
        clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(
          () => setFlash({ slides: NONE, elements: NONE }),
          o.duration ?? 1500,
        );
      },
      focus: () => rootRef.current?.focus(),
    }),
    // undo and redo only use the deck and state setters.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [deck],
  );

  // ------------------------------------------------------------------ actions

  const sid = slide?.id ?? "";
  const targets = (): Element[] => {
    if (editing) {
      const el = slide?.elements.find((e) => e.id === editing.id);
      return el ? [el] : [];
    }
    return selected;
  };
  const addElements = (ops: Op[], edit = false) => {
    const res = apply(ops);
    if (!res.ok) return;
    const ids = res.changed.elements
      .filter((e) => e.slide === sid)
      .slice(-ops.length)
      .map((e) => e.id);
    setSelection(ids);
    setArea("canvas");
    if (edit && ids[0]) setEditing({ id: ids[0] });
    rootRef.current?.querySelector<HTMLElement>(".sl-canvas")?.focus({ preventScroll: true });
  };
  const insertImages = async (files: File[], at?: { x: number; y: number }) => {
    const ops: Op[] = [];
    let k = 0;
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      const src = await readFile(f);
      const target = fileTarget.current.replace;
      if (target) {
        ops.push({ op: "updateElement", slide: sid, element: target, src });
        break;
      }
      const n = await imageSize(src);
      const s = Math.min(1, 960 / n.w, 540 / n.h);
      const w = Math.max(8, Math.round(n.w * s));
      const h = Math.max(8, Math.round(n.h * s));
      const box = at
        ? { x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h }
        : centred(w, h);
      ops.push({
        op: "addElement",
        slide: sid,
        type: "image",
        ...box,
        x: box.x + k * 24,
        y: box.y + k * 24,
        src,
        ...(f.name && { alt: f.name.replace(/\.[^.]+$/, "") }),
      });
      k++;
    }
    fileTarget.current = {};
    if (!ops.length) return;
    if (ops[0]!.op === "updateElement") apply(ops);
    else addElements(ops);
  };

  const markAll = (mark: "bold" | "italic") => {
    const els = targets();
    const all = els.every((el) => {
      const ps = elementParagraphs(el);
      const [a, b] = allOf(ps);
      return !ps.length || rangeHasMark(ps, a, b, mark);
    });
    const ops = els
      .map((el) =>
        withParagraphs(
          el,
          (ps) => {
            const [a, b] = allOf(ps);
            return all === rangeHasMark(ps, a, b, mark) ? toggleMarkRange(ps, a, b, mark) : ps;
          },
          sid,
        ),
      )
      .filter((o): o is Op => !!o);
    apply(ops);
  };

  const actions: ToolbarActions = {
    undo,
    redo,
    addSlide(layout: LayoutName) {
      const index = slide ? slides.indexOf(slide) + 2 : 1;
      const res = apply([{ op: "addSlide", layout, index }]);
      if (res.ok && res.inserted[0]) goTo(res.inserted[0]);
    },
    insertText: () =>
      addElements(
        [{ op: "addElement", slide: sid, type: "text", ...centred(800, 120), paragraphs: [] }],
        true,
      ),
    insertShape: (shape: ShapeKind) =>
      addElements([
        shape === "line"
          ? { op: "addElement", slide: sid, type: "shape", shape, ...centred(600, 0) }
          : { op: "addElement", slide: sid, type: "shape", shape, ...centred(480, 270) },
      ]),
    insertImage() {
      fileTarget.current = {};
      fileRef.current?.click();
    },
    insertTable: () =>
      addElements([
        {
          op: "addElement",
          slide: sid,
          type: "table",
          ...centred(1200, 300),
          cells: [
            ["", "", ""],
            ["", "", ""],
            ["", "", ""],
          ],
        },
      ]),
    mark(m) {
      if (editing && editorApi.current) editorApi.current.mark(m);
      else markAll(m);
    },
    list(kind) {
      if (editing && editorApi.current) return editorApi.current.list(kind);
      apply(
        selected
          .map((el) =>
            withParagraphs(
              el,
              (ps) => (ps.length ? toggleList(ps, 0, ps.length - 1, kind) : ps),
              sid,
            ),
          )
          .filter((o): o is Op => !!o),
      );
    },
    link: () => editing && setLinkOpen(true),
    style(style: StyleInput) {
      apply(
        targets()
          .filter((e) => e.type !== "image")
          .map((e) => ({ op: "updateElement", slide: sid, element: e.id, style })),
      );
    },
    fill: (fill) =>
      apply(
        selected
          .filter((e) => e.type === "shape")
          .map((e) => ({ op: "updateElement", slide: sid, element: e.id, fill })),
      ),
    stroke: (stroke) =>
      apply(
        selected
          .filter((e) => e.type === "shape")
          .map((e) => ({ op: "updateElement", slide: sid, element: e.id, stroke })),
      ),
    order: (z: ZMove) =>
      apply(selected.map((e) => ({ op: "updateElement", slide: sid, element: e.id, z }))),
    deleteSelection() {
      apply(selected.map((e) => ({ op: "deleteElement", slide: sid, element: e.id })));
      setSelection([]);
      setEditing(null);
    },
    setLayout: (layout) => slide && apply([{ op: "setLayout", slide: sid, layout }]),
    setBackground: (color) => slide && apply([{ op: "setBackground", slide: sid, color }]),
    setTheme: (t) => apply([{ op: "setTheme", theme: t }]),
    present: () => slides.some((s) => !s.hidden) && setPresent({ start: slide?.id ?? null }),
  };

  const duplicateSlide = (id: string) => {
    const res = apply([{ op: "duplicateSlide", slide: id }]);
    if (res.ok && res.inserted[0]) goTo(res.inserted[0]);
  };
  const deleteSlide = (id: string) => {
    const i = slides.findIndex((s) => s.id === id);
    const next = slides[i + 1]?.id ?? slides[i - 1]?.id ?? null;
    apply([{ op: "deleteSlide", slide: id }]);
    if (next) goTo(next);
  };
  const duplicateElements = () => {
    if (!selected.length) return;
    addElements(
      selected.filter((e) => e.type !== "image" || e.src).map((e) => addElementOp(sid, e, 20, 20)),
    );
  };

  // ------------------------------------------------------------------ keyboard

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || present) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    const done = () => e.preventDefault();
    if (mod && k === "z") return (done(), e.shiftKey ? redo() : undo());
    if (mod && k === "y") return (done(), redo());
    if (mod && e.key === "Enter") return (done(), actions.present());
    if (!slide) return;
    const index = slides.indexOf(slide);
    if (area === "strip") {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const next = slides[index + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) goTo(next.id);
        return done();
      }
      if (readOnly) return;
      if (e.key === "Delete" || e.key === "Backspace") return (done(), deleteSlide(slide.id));
      if (mod && k === "d") return (done(), duplicateSlide(slide.id));
      if (e.key === "Enter") {
        setArea("canvas");
        rootRef.current?.querySelector<HTMLElement>(".sl-canvas")?.focus();
        return done();
      }
      return;
    }
    if (e.key === "PageDown" || e.key === "PageUp") {
      const next = slides[index + (e.key === "PageDown" ? 1 : -1)];
      if (next) goTo(next.id);
      return done();
    }
    if (e.key === "Escape") return (done(), setSelection([]));
    if (mod && k === "a") return (done(), setSelection(slide.elements.map((x) => x.id)));
    if (e.key === "Tab" && slide.elements.length) {
      const i = slide.elements.findIndex((x) => x.id === selection[0]);
      const n = slide.elements.length;
      setSelection([slide.elements[(i + (e.shiftKey ? -1 : 1) + n) % n]!.id]);
      return done();
    }
    if (readOnly) return;
    if ((e.key === "Delete" || e.key === "Backspace") && selected.length)
      return (done(), actions.deleteSelection());
    if (mod && k === "d") return (done(), duplicateElements());
    if (mod && (k === "b" || k === "i") && selected.length)
      return (done(), markAll(k === "b" ? "bold" : "italic"));
    if (e.key === "Enter" && selected.length === 1) {
      const el = selected[0]!;
      if (el.type === "text" || (el.type === "shape" && el.shape !== "line"))
        setEditing({ id: el.id });
      else if (el.type === "table") setEditing({ id: el.id, cell: [0, 0] });
      return done();
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const dir = arrows[e.key];
    if (dir && selected.length) {
      const step = e.shiftKey ? 10 : 1;
      // Read positions from the deck: repeated keys can arrive before a re-render.
      const now = deck.getSlide(sid)?.elements.filter((x) => selection.includes(x.id)) ?? [];
      apply(
        now.map((x) => ({
          op: "updateElement",
          slide: sid,
          element: x.id,
          x: x.x + dir[0] * step,
          y: x.y + dir[1] * step,
        })),
        { mergeKey: `nudge:${selected.map((x) => x.id).join(",")}` },
      );
      return done();
    }
  };

  // ------------------------------------------------------------------ clipboard

  const copy = (e: ClipboardEvent, cut: boolean) => {
    if ((e.target as HTMLElement).closest?.("input, textarea, [contenteditable]") || present)
      return;
    let c: Clip;
    let text: string;
    if (area === "strip" && slide) {
      c = { kind: "slides", slides: [slide] };
      text = slide.elements
        .map((x) => paragraphsText(elementParagraphs(x)))
        .filter(Boolean)
        .join("\n");
    } else if (selected.length) {
      c = {
        kind: "elements",
        elements: selected.filter((x) => x.type !== "image" || x.src),
        from: sid,
      };
      text = selected
        .map((x) =>
          x.type === "table"
            ? x.cells.map((r) => r.map((cell) => paragraphsText(cell)).join("\t")).join("\n")
            : paragraphsToMarkdown(elementParagraphs(x)),
        )
        .filter(Boolean)
        .join("\n");
    } else return;
    e.preventDefault();
    clip.current = { clip: c, text, pastes: 0 };
    e.clipboardData?.setData("text/plain", text || " ");
    try {
      e.clipboardData?.setData(CLIP_TYPE, JSON.stringify(c));
    } catch {
      // Some browsers only allow standard types; the in-memory copy covers paste in this editor.
    }
    if (cut && !readOnly) {
      if (c.kind === "slides") deleteSlide(c.slides[0]!.id);
      else actions.deleteSelection();
    }
  };

  const paste = (e: ClipboardEvent) => {
    if (
      (e.target as HTMLElement).closest?.("input, textarea, [contenteditable]") ||
      present ||
      readOnly
    )
      return;
    const data = e.clipboardData;
    const files = Array.from(data?.files ?? []).filter((f) => f.type.startsWith("image/"));
    const text = data?.getData("text/plain") ?? "";
    let own: Clip | undefined;
    try {
      const raw = data?.getData(CLIP_TYPE);
      if (raw) own = JSON.parse(raw) as Clip;
    } catch {
      own = undefined;
    }
    if (!own && clip.current && (text === clip.current.text || (!text && !files.length)))
      own = clip.current.clip;
    e.preventDefault();
    if (own?.kind === "slides") {
      let index = slide ? slides.indexOf(slide) + 2 : 1;
      const ops: Op[] = [];
      const taken = [...slides];
      const ids: string[] = [];
      for (const s of own.slides) {
        const id = freeSlideId(taken);
        taken.push({ ...s, id });
        ids.push(id);
        ops.push(...slideToOps(s, id, index++));
      }
      const res = apply(ops);
      if (res.ok && ids[0]) goTo(ids[0]);
      return;
    }
    if (!slide) return;
    if (own?.kind === "elements") {
      const n = clip.current && clip.current.clip === own ? ++clip.current.pastes : 1;
      const shift = own.from === sid ? 20 * n : 0;
      addElements(own.elements.map((el) => addElementOp(sid, el, shift, shift)));
      return;
    }
    if (files.length) return void insertImages(files);
    if (!text.trim()) return;
    const cells = parseTsv(text);
    if (cells) {
      const h = Math.min(900, cells.length * 70);
      return addElements([
        {
          op: "addElement",
          slide: sid,
          type: "table",
          ...centred(Math.min(1600, cells[0]!.length * 300), h),
          cells: cells.map((r) => r.map((c) => [{ runs: c ? [{ text: c }] : [] }])),
        },
      ]);
    }
    const ps = plainParagraphs(text);
    addElements([
      {
        op: "addElement",
        slide: sid,
        type: "text",
        ...centred(1200, Math.min(CANVAS.h - 80, 80 + ps.length * 50)),
        paragraphs: ps,
      },
    ]);
  };

  // ------------------------------------------------------------------ render

  const height = props.height ?? 560;
  const showToolbar = props.toolbar !== false && !readOnly;
  const menuSlide = menu ? slides.find((s) => s.id === menu.slide) : undefined;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      class={`sl-root${readOnly ? " sl-readonly" : ""}${props.class ? ` ${props.class}` : ""}`}
      style={{ height: typeof height === "number" ? `${height}px` : height }}
      onKeyDown={onKeyDown}
      onCopy={(e) => copy(e, false)}
      onCut={(e) => copy(e, true)}
      onPaste={paste}
    >
      {showToolbar && (
        <div class="sl-header">
          <input
            class="sl-deck-title"
            aria-label="Deck title"
            placeholder="Untitled deck"
            value={deck.title}
            onInput={(e) =>
              apply([{ op: "setTitle", title: (e.target as HTMLInputElement).value }], {
                mergeKey: "title",
              })
            }
          />
          <Toolbar
            actions={actions}
            theme={theme}
            themeName={deck.theme}
            slide={slide}
            selected={selected}
            editing={!!editing}
            canUndo={deck.canUndo()}
            canRedo={deck.canRedo()}
          />
        </div>
      )}
      <div class="sl-body">
        <SlideStrip
          slides={slides}
          theme={theme}
          current={slide?.id ?? null}
          onSelect={goTo}
          onMove={(id, index) => apply([{ op: "moveSlide", slide: id, index }])}
          onContextMenu={(e, id) =>
            setMenu({ x: e.clientX, y: e.clientY, slide: id, element: null })
          }
          readOnly={readOnly}
          flash={flash.slides}
          onFocus={() => setArea("strip")}
        />
        <div
          class="sl-main"
          onFocusCapture={(e) =>
            (e.target as HTMLElement).closest(".sl-canvas") && setArea("canvas")
          }
          onPointerDownCapture={() => setArea("canvas")}
        >
          {slide ? (
            <Canvas
              key={slide.id}
              slide={slide}
              theme={theme}
              selection={selection}
              onSelect={setSelection}
              editing={editing}
              onEdit={setEditing}
              apply={apply}
              undo={undo}
              redo={redo}
              readOnly={readOnly}
              flash={flash.elements}
              editorApi={editorApi}
              onLinkRequest={() => setLinkOpen(true)}
              onPickImage={(id) => {
                fileTarget.current = { replace: id };
                fileRef.current?.click();
              }}
              onDropFiles={(files, at) => void insertImages(files, at)}
              onContextMenu={(e, element) =>
                setMenu({ x: e.clientX, y: e.clientY, slide: sid, element })
              }
            />
          ) : (
            <div class="sl-empty-deck">
              <p>This deck has no slides.</p>
              {!readOnly && (
                <button type="button" class="sl-text-btn" onClick={() => actions.addSlide("title")}>
                  Add a slide
                </button>
              )}
            </div>
          )}
          {props.notes !== false && slide && (
            <Notes
              slide={slide}
              readOnly={readOnly}
              onChange={(text) =>
                apply([{ op: "setNotes", slide: slide.id, text }], {
                  mergeKey: `notes:${slide.id}`,
                })
              }
            />
          )}
        </div>
      </div>
      {linkOpen && (
        <div class="sl-link-wrap">
          <LinkPrompt
            onDone={(href) => {
              setLinkOpen(false);
              if (href !== undefined) editorApi.current?.link(href);
            }}
          />
        </div>
      )}
      {menu && menuSlide && !readOnly && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menu.element ? (
            <>
              <MenuItem onSelect={() => (setMenu(null), duplicateElements())}>Duplicate</MenuItem>
              <MenuItem onSelect={() => (setMenu(null), actions.order("front"))}>
                Bring to front
              </MenuItem>
              <MenuItem onSelect={() => (setMenu(null), actions.order("back"))}>
                Send to back
              </MenuItem>
              <MenuItem danger onSelect={() => (setMenu(null), actions.deleteSelection())}>
                Delete
              </MenuItem>
            </>
          ) : (
            <>
              <MenuItem onSelect={() => (setMenu(null), duplicateSlide(menu.slide))}>
                Duplicate slide
              </MenuItem>
              <MenuItem
                onSelect={() => (
                  setMenu(null),
                  apply([{ op: "hideSlide", slide: menu.slide, hidden: !menuSlide.hidden }])
                )}
              >
                {menuSlide.hidden ? "Show slide" : "Hide slide"}
              </MenuItem>
              <MenuItem
                disabled={slides.indexOf(menuSlide) === 0}
                onSelect={() => (
                  setMenu(null),
                  apply([{ op: "moveSlide", slide: menu.slide, index: slides.indexOf(menuSlide) }])
                )}
              >
                Move up
              </MenuItem>
              <MenuItem
                disabled={slides.indexOf(menuSlide) === slides.length - 1}
                onSelect={() => (
                  setMenu(null),
                  apply([
                    { op: "moveSlide", slide: menu.slide, index: slides.indexOf(menuSlide) + 2 },
                  ])
                )}
              >
                Move down
              </MenuItem>
              <MenuItem danger onSelect={() => (setMenu(null), deleteSlide(menu.slide))}>
                Delete slide
              </MenuItem>
            </>
          )}
        </ContextMenu>
      )}
      {present && (
        <Present
          slides={slides}
          theme={theme}
          start={present.start}
          onExit={(last) => {
            setPresent(null);
            if (last) goTo(last);
            rootRef.current?.focus();
          }}
        />
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif"
        hidden
        multiple
        onChange={(e) => {
          const input = e.target as HTMLInputElement;
          void insertImages(Array.from(input.files ?? []));
          input.value = "";
        }}
      />
    </div>
  );
}
