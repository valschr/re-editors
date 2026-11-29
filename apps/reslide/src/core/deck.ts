// Public headless API: apply, undo/redo, subscribe, read, lint, snapshot and
// pptx. The same surface as resheet's workbook and redoc's document.

import { createFluent, type SlideHandle } from "./fluent.ts";
import { createTx, History, type Inverse, revert } from "./history.ts";
import { lintSlide, type Warning } from "./lint.ts";
import { paragraphsToMarkdown } from "./markdown.ts";
import {
  type DeckState,
  type Element,
  type LayoutName,
  type Paragraph,
  type Slide,
  slideTitle,
  type ThemeName,
  type ThemeOverrides,
} from "./model.ts";
import {
  type ApplyError,
  executeOp,
  type Op,
  OpFailure,
  type SlideRef,
  validateOps,
} from "./ops.ts";
import { type PptxOptions, toPPTX } from "./pptx.ts";
import { type DeckSnapshot, fromSnapshot, newDeckId, toSnapshot } from "./snapshot.ts";
import { themeOf, type ThemeTokens } from "./themes.ts";

export interface Changed {
  /** Slides added or changed by the batch, in deck order, with their 1-based position. */
  slides: { id: string; index: number }[];
  /** Elements added or changed (moved, restyled, new text), in slide then z order. */
  elements: { slide: string; id: string }[];
  /** The deck title or theme changed. */
  deck: boolean;
}

export type ApplyResult =
  | {
      ok: true;
      changed: Changed;
      /** Ids of slides the batch created, in the order it created them. */
      inserted: string[];
      /** Ids of slides that no longer exist. */
      deleted: string[];
      /** Layout problems on the slides the batch touched (see lint()), at most 100. */
      warnings: Warning[];
      /** How many more warnings there were beyond the first 100 (lint() lists all). */
      moreWarnings?: number;
    }
  | { ok: false; errors: ApplyError[] };

export interface ApplyOptions {
  /**
   * Who is making the change, e.g. "agent" or "user" (the built-in UI uses
   * "user"). Reported on change events and kept by undo and redo.
   */
  origin?: string;
  /**
   * Merges this batch into the previous undo step when that step has the same
   * key and was recorded less than `mergeMs` ago (the UI groups typing and
   * arrow-key nudges this way).
   */
  mergeKey?: string;
  /** Merge window for `mergeKey`, in ms (default 1000). */
  mergeMs?: number;
  /** Opaque data stored with the undo step (the UI stores the selection). */
  meta?: { before?: unknown; after?: unknown };
}

export interface ChangeEvent {
  source: "apply" | "undo" | "redo" | "load";
  /** Ids of slides that changed or were inserted and still exist. */
  slides: string[];
  inserted: string[];
  deleted: string[];
  /** The deck title or theme changed. */
  deck: boolean;
  /** The ops of the batch (apply only). */
  ops?: Op[];
  origin?: string;
  /** apply: the batch's meta.after; undo: the step's meta.before; redo: its meta.after. */
  selection?: unknown;
}

export type Listener = (event: ChangeEvent) => void;

/** An element as read() reports it: text as Markdown, long data: URLs shortened. */
export interface ElementView {
  id: string;
  type: Element["type"];
  placeholder?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  style?: Record<string, string>;
  src?: string;
  alt?: string;
  fit?: string;
  shape?: string;
  fill?: string;
  stroke?: string;
  cells?: string[][];
  header?: boolean;
}

export interface SlideView {
  id: string;
  index: number;
  layout: LayoutName;
  background?: string;
  hidden?: true;
  /** Back to front. */
  elements: ElementView[];
  notes?: string;
  warnings: Warning[];
}

export interface DeckOutline {
  title: string;
  theme: ThemeName;
  slideCount: number;
  slides: {
    index: number;
    id: string;
    layout: LayoutName;
    title: string;
    hidden?: true;
    warnings: number;
  }[];
  /** Set when the outline stopped early; continue with read(undefined, { from }). */
  truncated?: string;
}

export interface ReadOptions {
  /** Outline: first slide (id or 1-based position). */
  from?: SlideRef;
  /** Outline: most slides listed (default 200). */
  max?: number;
}

export interface DeckOptions {
  /** Undo steps kept (default 200). */
  historyLimit?: number;
}

export interface Deck {
  readonly id: string;
  readonly title: string;
  readonly theme: ThemeName;
  readonly themeOverrides: ThemeOverrides | undefined;
  /** The current slides (do not mutate; use apply). */
  readonly slides: readonly Slide[];
  /** The deck's theme tokens with overrides applied. */
  themeTokens(): ThemeTokens;
  getSlide(ref: SlideRef): Slide | undefined;
  /** Applies a batch atomically: all ops or none. Each batch is one undo step. */
  apply(ops: readonly Op[] | Op, opts?: ApplyOptions): ApplyResult;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  subscribe(listener: Listener): () => void;
  /** One slide with its elements and Markdown text; or, without a slide, the deck outline. */
  read(): DeckOutline;
  read(slide: undefined, opts: ReadOptions): DeckOutline;
  read(slide: SlideRef): SlideView;
  read(slide: SlideRef | undefined, opts?: ReadOptions): SlideView | DeckOutline;
  /** Layout warnings for one slide, or the whole deck. */
  lint(slide?: SlideRef): Warning[];
  snapshot(): DeckSnapshot;
  /** Replaces the deck (and clears history) without going through apply. */
  load(snapshot: DeckSnapshot): void;
  toPPTX(opts?: PptxOptions): Promise<Uint8Array>;

  // Fluent API: builds the same operations and throws with the error message.
  addSlide(
    layout: LayoutName,
    opts?: { id?: string; index?: number; content?: Partial<Record<string, string>> },
  ): SlideHandle;
  slide(ref: SlideRef): SlideHandle;
  setTheme(theme: ThemeName, overrides?: ThemeOverrides): Deck;
  setTitle(title: string): Deck;
}

interface Step {
  log: Inverse[];
  ops: Op[];
  origin?: string;
  mergeKey?: string;
  at: number;
  before?: unknown;
  after?: unknown;
}

const md = (ps: readonly Paragraph[] | undefined) => paragraphsToMarkdown(ps ?? []);

/** A data: URL shortened for read-back (agents do not need the bytes). */
const shortSrc = (src: string) =>
  src.startsWith("data:") && src.length > 120
    ? `${src.slice(0, 40)}... (${src.length} characters)`
    : src;

function viewOf(el: Element): ElementView {
  const v: ElementView = { id: el.id, type: el.type, x: el.x, y: el.y, w: el.w, h: el.h };
  if (el.placeholder) v.placeholder = el.placeholder;
  const style = (el as { style?: Record<string, string> }).style;
  if (style && Object.keys(style).length) v.style = { ...style };
  switch (el.type) {
    case "text":
      v.text = md(el.paragraphs);
      break;
    case "shape":
      v.shape = el.shape;
      if (el.fill) v.fill = el.fill;
      if (el.stroke) v.stroke = el.stroke;
      if (el.text?.length) v.text = md(el.text);
      break;
    case "image":
      v.src = shortSrc(el.src);
      if (el.alt) v.alt = el.alt;
      v.fit = el.fit;
      break;
    case "table":
      v.cells = el.cells.map((row) => row.map(md));
      if (el.header === false) v.header = false;
      break;
  }
  return v;
}

/** Most warnings an apply result lists (a huge batch should not flood an agent's context). */
const MAX_RESULT_WARNINGS = 100;

const EMPTY_CHANGED = (): Changed => ({ slides: [], elements: [], deck: false });

export function createDeck(snapshot?: DeckSnapshot | null, opts: DeckOptions = {}): Deck {
  let state: DeckState = snapshot
    ? fromSnapshot(snapshot)
    : { id: newDeckId(), title: "", theme: "light", slides: [], nextId: 1 };
  let history = new History<Step>(opts.historyLimit ?? 200);
  const listeners = new Set<Listener>();
  const emit = (e: ChangeEvent) => {
    for (const l of listeners) l(e);
  };

  type Before = {
    slides: Map<string, Slide>;
    order: string[];
    title: string;
    theme: string;
    overrides: unknown;
  };
  const capture = (): Before => ({
    slides: new Map(state.slides.map((s) => [s.id, s])),
    order: state.slides.map((s) => s.id),
    title: state.title,
    theme: state.theme,
    overrides: state.themeOverrides,
  });

  /** What differs from `before`, by object identity (operations never mutate in place). */
  function diff(before: Before, createdOrder: string[]) {
    const changed = EMPTY_CHANGED();
    state.slides.forEach((s, i) => {
      const old = before.slides.get(s.id);
      if (old === s) return;
      changed.slides.push({ id: s.id, index: i + 1 });
      const oldEls = new Map(old?.elements.map((e) => [e.id, e]));
      for (const e of s.elements)
        if (oldEls.get(e.id) !== e) changed.elements.push({ slide: s.id, id: e.id });
    });
    // Moves keep slide objects; report them as changed too.
    const now = state.slides.map((s) => s.id);
    const kept = before.order.filter((id) => now.includes(id));
    const keptNow = now.filter((id) => before.slides.has(id));
    if (kept.join() !== keptNow.join())
      keptNow.forEach((id, k) => {
        if (kept[k] !== id && !changed.slides.some((c) => c.id === id))
          changed.slides.push({ id, index: now.indexOf(id) + 1 });
      });
    changed.slides.sort((a, b) => a.index - b.index);
    changed.deck =
      before.title !== state.title ||
      before.theme !== state.theme ||
      before.overrides !== state.themeOverrides;
    const present = new Set(now);
    const inserted = createdOrder.filter((id) => present.has(id) && !before.slides.has(id));
    for (const id of now) if (!before.slides.has(id) && !inserted.includes(id)) inserted.push(id);
    const deleted = before.order.filter((id) => !present.has(id));
    return { changed, inserted, deleted };
  }

  function lintChanged(changed: Changed): Warning[] {
    const theme = themeOf(state);
    const ids = changed.deck ? state.slides.map((s) => s.id) : changed.slides.map((s) => s.id);
    const set = new Set(ids);
    return state.slides.flatMap((s, i) => (set.has(s.id) ? lintSlide(s, i + 1, theme) : []));
  }

  function apply(input: readonly Op[] | Op, o: ApplyOptions = {}): ApplyResult {
    if (!Array.isArray(input) && (typeof input !== "object" || input === null))
      return {
        ok: false,
        errors: [
          {
            index: -1,
            op: input,
            code: "invalid_batch",
            message: "apply takes an op or an array of ops",
          },
        ],
      };
    const ops = (Array.isArray(input) ? input : [input]) as Op[];
    const errors = validateOps(ops);
    if (errors.length) return { ok: false, errors };
    const before = capture();
    const nextIdBefore = state.nextId;
    const tx = createTx(state);
    const created: string[] = [];
    for (let i = 0; i < ops.length; i++) {
      const count = state.slides.length;
      try {
        executeOp(tx, ops[i]!);
      } catch (e) {
        revert(state, tx.log);
        // Generated ids stay consumed only by successful batches.
        state.nextId = nextIdBefore;
        const failure =
          e instanceof OpFailure
            ? e
            : new OpFailure("internal", `unexpected error: ${(e as Error)?.message ?? e}`);
        return {
          ok: false,
          errors: [
            { index: i, op: ops[i], code: failure.code, message: `ops[${i}]: ${failure.message}` },
          ],
        };
      }
      const op = ops[i]!;
      if ((op.op === "addSlide" || op.op === "duplicateSlide") && state.slides.length > count) {
        // The new slide is the one not seen before at the target position.
        const ids = new Set(before.order.concat(created));
        const fresh = state.slides.find((s) => !ids.has(s.id));
        if (fresh) created.push(fresh.id);
      }
    }
    const { changed, inserted, deleted } = diff(before, created);
    if (tx.log.length) {
      const now = Date.now();
      const top = history.undoStack[history.undoStack.length - 1];
      if (
        o.mergeKey !== undefined &&
        top &&
        top.mergeKey === o.mergeKey &&
        top.origin === o.origin &&
        now - top.at < (o.mergeMs ?? 1000) &&
        !history.redoStack.length
      ) {
        top.log.push(...tx.log);
        top.ops.push(...ops);
        top.at = now;
        if (o.meta && "after" in o.meta) top.after = o.meta.after;
      } else
        history.record({
          log: tx.log,
          ops,
          ...(o.origin !== undefined && { origin: o.origin }),
          ...(o.mergeKey !== undefined && { mergeKey: o.mergeKey }),
          at: now,
          ...(o.meta && "before" in o.meta && { before: o.meta.before }),
          ...(o.meta && "after" in o.meta && { after: o.meta.after }),
        });
      emit({
        source: "apply",
        slides: changed.slides.map((s) => s.id),
        inserted,
        deleted,
        deck: changed.deck,
        ops,
        ...(o.origin !== undefined && { origin: o.origin }),
        ...(o.meta && "after" in o.meta && { selection: o.meta.after }),
      });
    }
    const warnings = lintChanged(changed);
    return {
      ok: true,
      changed,
      inserted,
      deleted,
      warnings: warnings.slice(0, MAX_RESULT_WARNINGS),
      ...(warnings.length > MAX_RESULT_WARNINGS && {
        moreWarnings: warnings.length - MAX_RESULT_WARNINGS,
      }),
    };
  }

  function step(from: Step[], to: Step[], source: "undo" | "redo"): boolean {
    const s = from.pop();
    if (!s) return false;
    const before = capture();
    const tx = revert(state, s.log);
    to.push({ ...s, log: tx.log, at: 0 });
    const { changed, inserted, deleted } = diff(before, []);
    const selection = source === "undo" ? s.before : s.after;
    emit({
      source,
      slides: changed.slides.map((c) => c.id),
      inserted,
      deleted,
      deck: changed.deck,
      ...(s.origin !== undefined && { origin: s.origin }),
      ...(selection !== undefined && { selection }),
    });
    return true;
  }

  function indexOf(ref: SlideRef): number {
    if (typeof ref === "number") return ref >= 1 && ref <= state.slides.length ? ref - 1 : -1;
    return state.slides.findIndex((s) => s.id === ref);
  }

  function need(ref: SlideRef, what: string): number {
    const i = indexOf(ref);
    if (i < 0)
      throw new Error(
        `${what}: no slide ${typeof ref === "number" ? ref : `"${ref}"`}; the deck has ${state.slides.length} (read() lists them)`,
      );
    return i;
  }

  function read(ref?: SlideRef, o: ReadOptions = {}): SlideView | DeckOutline {
    const theme = themeOf(state);
    if (ref === undefined) {
      const start = o.from === undefined ? 0 : need(o.from, "read");
      const max = o.max ?? 200;
      const slice = state.slides.slice(start, start + max);
      const out: DeckOutline = {
        title: state.title,
        theme: state.theme,
        slideCount: state.slides.length,
        slides: slice.map((s, k) => ({
          index: start + k + 1,
          id: s.id,
          layout: s.layout,
          title: slideTitle(s),
          ...(s.hidden && { hidden: true as const }),
          warnings: lintSlide(s, start + k + 1, theme).length,
        })),
      };
      const next = state.slides[start + max];
      if (next)
        out.truncated = `showed slides ${start + 1}-${start + max} of ${state.slides.length}; continue with read(undefined, { from: "${next.id}" })`;
      return out;
    }
    const i = need(ref, "read");
    const s = state.slides[i]!;
    const view: SlideView = {
      id: s.id,
      index: i + 1,
      layout: s.layout,
      ...(s.background && { background: s.background }),
      ...(s.hidden && { hidden: true as const }),
      elements: s.elements.map(viewOf),
      warnings: lintSlide(s, i + 1, theme),
    };
    if (s.notes?.length) view.notes = md(s.notes);
    return view;
  }

  const deck = {
    get id() {
      return state.id;
    },
    get title() {
      return state.title;
    },
    get theme() {
      return state.theme;
    },
    get themeOverrides() {
      return state.themeOverrides;
    },
    get slides(): readonly Slide[] {
      return state.slides;
    },
    themeTokens: () => themeOf(state),
    getSlide: (ref: SlideRef) => state.slides[indexOf(ref)],
    apply,
    undo: () => step(history.undoStack, history.redoStack, "undo"),
    redo: () => step(history.redoStack, history.undoStack, "redo"),
    canUndo: () => history.undoStack.length > 0,
    canRedo: () => history.redoStack.length > 0,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    read,
    lint(ref?: SlideRef): Warning[] {
      const theme = themeOf(state);
      if (ref !== undefined) {
        const i = need(ref, "lint");
        return lintSlide(state.slides[i]!, i + 1, theme);
      }
      return state.slides.flatMap((s, i) => lintSlide(s, i + 1, theme));
    },
    snapshot: () => toSnapshot(state),
    load(snap: DeckSnapshot) {
      const before = state.slides.map((s) => s.id);
      state = fromSnapshot(snap);
      history = new History<Step>(opts.historyLimit ?? 200);
      const now = new Set(state.slides.map((s) => s.id));
      emit({
        source: "load",
        slides: state.slides.map((s) => s.id),
        inserted: [],
        deleted: before.filter((id) => !now.has(id)),
        deck: true,
      });
    },
    toPPTX: (o?: PptxOptions) => toPPTX(state, o),
  } as Deck;

  Object.assign(deck, createFluent(deck));
  return deck;
}
