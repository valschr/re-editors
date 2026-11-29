// Fluent JS API. Each call builds one operation (the same JSON an agent would
// send) and applies it; on failure it throws with the error message. Handles
// remember slides by id, so they stay valid when slides move.

import type { ApplyOptions, ApplyResult, Deck } from "./deck.ts";
import type { LayoutName, ShapeKind, ThemeName, ThemeOverrides } from "./model.ts";
import type { CellInput, ElementFields, Op, SlideRef, StyleInput, ZMove } from "./ops.ts";

type Box = { x: number; y: number; w: number; h: number };

export interface ElementHandle {
  readonly slide: string;
  readonly id: string;
  move(x: number, y: number): ElementHandle;
  resize(w: number, h: number): ElementHandle;
  /** Replaces the text (Markdown); text boxes and shapes. */
  setText(markdown: string): ElementHandle;
  setStyle(style: StyleInput): ElementHandle;
  setFill(color: string | null): ElementHandle;
  setStroke(color: string | null): ElementHandle;
  setSrc(src: string): ElementHandle;
  setCells(cells: CellInput[][]): ElementHandle;
  order(z: ZMove): ElementHandle;
  /** Any updateElement fields at once. */
  update(
    fields: Omit<Extract<Op, { op: "updateElement" }>, "op" | "slide" | "element">,
  ): ElementHandle;
  delete(): void;
}

export interface SlideHandle {
  readonly id: string;
  /** Current 1-based position. */
  readonly index: number;
  /** Sets the title placeholder's text (Markdown). */
  setTitle(markdown: string): SlideHandle;
  setSubtitle(markdown: string): SlideHandle;
  /** Sets the body placeholder's text (Markdown). */
  setBody(markdown: string): SlideHandle;
  setText(element: string, markdown: string): SlideHandle;
  setNotes(markdown: string): SlideHandle;
  setLayout(layout: LayoutName): SlideHandle;
  setBackground(color: string | null): SlideHandle;
  hide(hidden?: boolean): SlideHandle;
  move(index: number): SlideHandle;
  duplicate(opts?: { id?: string; index?: number }): SlideHandle;
  delete(): void;
  element(id: string): ElementHandle;
  addText(markdown: string, box: Box, opts?: { id?: string; style?: StyleInput }): ElementHandle;
  addShape(
    shape: ShapeKind,
    box: Box,
    opts?: { id?: string; fill?: string; stroke?: string; text?: string; style?: StyleInput },
  ): ElementHandle;
  addImage(
    src: string,
    box: Box,
    opts?: { id?: string; alt?: string; fit?: "cover" | "contain" },
  ): ElementHandle;
  addTable(
    cells: CellInput[][],
    box: Box,
    opts?: { id?: string; header?: boolean; style?: StyleInput },
  ): ElementHandle;
}

const FLUENT: ApplyOptions = { origin: "api" };

export function createFluent(deck: Deck) {
  const run = (op: Op): Extract<ApplyResult, { ok: true }> => {
    const res = deck.apply(op, FLUENT);
    if (!res.ok) throw new Error(res.errors.map((e) => e.message).join("\n"));
    return res;
  };

  function elementHandle(slide: string, id: string): ElementHandle {
    const update = (fields: Record<string, unknown>) => {
      run({ op: "updateElement", slide, element: id, ...fields } as Op);
      return h;
    };
    const h: ElementHandle = {
      slide,
      id,
      move: (x, y) => update({ x, y }),
      resize: (w, hh) => update({ w, h: hh }),
      setText: (markdown) => {
        run({ op: "setText", slide, element: id, text: markdown });
        return h;
      },
      setStyle: (style) => update({ style }),
      setFill: (fill) => update({ fill }),
      setStroke: (stroke) => update({ stroke }),
      setSrc: (src) => update({ src }),
      setCells: (cells) => update({ cells }),
      order: (z) => update({ z }),
      update: (fields) => update(fields as Record<string, unknown>),
      delete: () => void run({ op: "deleteElement", slide, element: id }),
    };
    return h;
  }

  function slideHandle(id: string): SlideHandle {
    const s = (op: Record<string, unknown>) => {
      run({ ...op, slide: id } as Op);
      return h;
    };
    const add = (type: string, box: Box, fields: ElementFields & { id?: string }) => {
      const res = run({ op: "addElement", slide: id, type, ...box, ...fields } as Op);
      const el = res.changed.elements.filter((e) => e.slide === id).pop();
      return elementHandle(id, fields.id ?? el!.id);
    };
    const h: SlideHandle = {
      id,
      get index() {
        return deck.slides.findIndex((x) => x.id === id) + 1;
      },
      setTitle: (markdown) => s({ op: "setText", element: "title", text: markdown }),
      setSubtitle: (markdown) => s({ op: "setText", element: "subtitle", text: markdown }),
      setBody: (markdown) => s({ op: "setText", element: "body", text: markdown }),
      setText: (element, markdown) => s({ op: "setText", element, text: markdown }),
      setNotes: (markdown) => s({ op: "setNotes", text: markdown }),
      setLayout: (layout) => s({ op: "setLayout", layout }),
      setBackground: (color) => s({ op: "setBackground", color }),
      hide: (hidden = true) => s({ op: "hideSlide", hidden }),
      move: (index) => s({ op: "moveSlide", index }),
      duplicate(opts = {}) {
        const res = run({ op: "duplicateSlide", slide: id, ...opts });
        return slideHandle(res.inserted[0]!);
      },
      delete: () => void run({ op: "deleteSlide", slide: id }),
      element: (el) => {
        const slide = deck.getSlide(id);
        if (!slide?.elements.some((e) => e.id === el))
          throw new Error(
            `no element "${el}" on slide "${id}". Elements: ${slide?.elements.map((e) => e.id).join(", ") || "(none)"}`,
          );
        return elementHandle(id, el);
      },
      addText: (markdown, box, o = {}) => add("text", box, { ...o, text: markdown }),
      addShape: (shape, box, o = {}) => add("shape", box, { ...o, shape }),
      addImage: (src, box, o = {}) => add("image", box, { ...o, src }),
      addTable: (cells, box, o = {}) => add("table", box, { ...o, cells }),
    };
    return h;
  }

  return {
    addSlide(
      layout: LayoutName,
      opts: { id?: string; index?: number; content?: Partial<Record<string, string>> } = {},
    ): SlideHandle {
      const res = run({ op: "addSlide", layout, ...opts } as Op);
      return slideHandle(res.inserted[0]!);
    },
    slide(ref: SlideRef): SlideHandle {
      const slide = deck.getSlide(ref);
      if (!slide)
        throw new Error(
          `no slide ${typeof ref === "number" ? ref : `"${ref}"`}; the deck has ${deck.slides.length}. Slides: ${deck.slides.map((x) => x.id).join(", ") || "(none)"}`,
        );
      return slideHandle(slide.id);
    },
    setTheme(theme: ThemeName, overrides?: ThemeOverrides): Deck {
      run({ op: "setTheme", theme, ...(overrides && { overrides }) });
      return deck;
    },
    setTitle(title: string): Deck {
      run({ op: "setTitle", title });
      return deck;
    },
  };
}
