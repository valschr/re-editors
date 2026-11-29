// The editing engine. Turns DOM input (beforeinput, keys, clipboard, mouse)
// into operations on the document, keeps the selection in model terms, and
// holds the UI state that menus and the toolbar read. The DOM of each text
// container is rendered from the model (dom.ts); this class never lets the
// browser change it, except during IME composition, which it reads back.

import type { ApplyOptions, ChangeEvent, Doc } from "../core/document.ts";
import { blocksToHtml, htmlToBlocks, runsToHtml } from "../core/html.ts";
import { blocksToMarkdown, inlineToMarkdown, parseMarkdown } from "../core/markdown.ts";
import {
  type Block,
  type BlockType,
  isListBlock,
  isTextBlock,
  type ListLevel,
  type MarkName,
  type Marks,
  plainText,
  type Run,
  runsAt,
  samePath,
  type TextPath,
  textPaths,
} from "../core/model.ts";
import type { BlockSpec, Op } from "../core/ops.ts";
import {
  concatRuns,
  findAll,
  hasMark,
  linkRange,
  marksAt,
  marksOf,
  normalize,
  replaceRange,
  setMark,
  sliceRuns,
  splitRuns,
  textLength,
} from "../core/text.ts";
import {
  allContainers,
  containerOf,
  findContainer,
  invalidate,
  nextBoundary,
  nextWord,
  offsetOf,
  parsePathKey,
  PATH_ATTR,
  pathKey,
  prevBoundary,
  prevWord,
  rangeIn,
  readText,
  renderRuns,
  selectIn,
} from "./dom.ts";

export type TextSel = { kind: "text"; path: TextPath; anchor: number; focus: number };
export type BlockSel = { kind: "blocks"; anchor: string; focus: string };
export type Sel = TextSel | BlockSel;
/** Selection after an edit, or a function of the ids the edit inserted. */
type After = Sel | null | ((inserted: string[]) => Sel | null);

export interface Rect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface SlashState {
  path: TextPath;
  /** Offset of the "/" in the container. */
  at: number;
  query: string;
  index: number;
  rect: Rect;
}

export interface LinkState {
  path: TextPath;
  start: number;
  end: number;
  href: string;
  rect: Rect;
  /** "view": a bubble for the link under the caret; "edit": the URL input. */
  mode: "view" | "edit";
}

export interface FindMatch {
  path: TextPath;
  start: number;
  end: number;
}

export interface FindState {
  replace: boolean;
  query: string;
  matchCase: boolean;
  matches: FindMatch[];
  current: number;
}

export interface UiState {
  sel: Sel | null;
  /** Marks at the caret or on the whole selection (toolbar state). */
  marks: Marks;
  /** Type of the block holding the selection (toolbar state). */
  blockType: string;
  floating: Rect | null;
  slash: SlashState | null;
  link: LinkState | null;
  find: FindState | null;
  /** Image insert popover: where the image goes. */
  image: { after?: string; replace?: string; rect: Rect } | null;
  drop: { id: string; side: "before" | "after" } | null;
  canUndo: boolean;
  canRedo: boolean;
}

const INITIAL: UiState = {
  sel: null,
  marks: {},
  blockType: "",
  floating: null,
  slash: null,
  link: null,
  find: null,
  image: null,
  drop: null,
  canUndo: false,
  canRedo: false,
};

export interface SlashItem {
  id: string;
  label: string;
  keywords: string;
  hint?: string;
}

export const SLASH_ITEMS: SlashItem[] = [
  { id: "paragraph", label: "Text", keywords: "text paragraph plain" },
  { id: "h1", label: "Heading 1", keywords: "heading title h1 #", hint: "#" },
  { id: "h2", label: "Heading 2", keywords: "heading subtitle h2 ##", hint: "##" },
  { id: "h3", label: "Heading 3", keywords: "heading h3 ###", hint: "###" },
  { id: "bullet", label: "Bulleted list", keywords: "bullet list unordered ul -", hint: "-" },
  { id: "number", label: "Numbered list", keywords: "numbered list ordered ol 1.", hint: "1." },
  { id: "todo", label: "To-do list", keywords: "todo task checkbox check []", hint: "[]" },
  { id: "quote", label: "Quote", keywords: "quote blockquote >", hint: ">" },
  { id: "code", label: "Code", keywords: "code snippet pre ```", hint: "```" },
  { id: "divider", label: "Divider", keywords: "divider rule line hr ---", hint: "---" },
  { id: "table", label: "Table", keywords: "table grid" },
  { id: "image", label: "Image", keywords: "image picture photo img" },
];

export function filterSlash(query: string): SlashItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return SLASH_ITEMS;
  return SLASH_ITEMS.filter((i) => i.label.toLowerCase().includes(q) || i.keywords.includes(q));
}

/** Block types offered in the toolbar's type menu. */
export const TYPE_CHOICES = [
  { id: "paragraph", label: "Text" },
  { id: "h1", label: "Heading 1" },
  { id: "h2", label: "Heading 2" },
  { id: "h3", label: "Heading 3" },
  { id: "bullet", label: "Bulleted list" },
  { id: "number", label: "Numbered list" },
  { id: "todo", label: "To-do list" },
  { id: "quote", label: "Quote" },
  { id: "code", label: "Code" },
] as const;

/** Type id used by the toolbar and slash menu ("h2" for a level-2 heading). */
export function typeId(b: Block | undefined): string {
  if (!b) return "";
  return b.type === "heading" ? `h${b.level}` : b.type;
}

const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = (e: KeyboardEvent | MouseEvent) => (isMac() ? e.metaKey : e.ctrlKey);

export const CLIPBOARD_MIME = "application/x-redoc+json";

/** Plain text that looks like Markdown (so pasting it builds blocks). */
export function looksLikeMarkdown(text: string): boolean {
  return (
    /^(#{1,6} |[-*+] |\d+[.)] |> |```|---\s*$|\|.*\|)/m.test(text) ||
    /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`/.test(text)
  );
}

export interface EditorOptions {
  readOnly?: boolean;
}

export class Editor {
  doc: Doc;
  root: HTMLElement | null = null;
  readOnly: boolean;
  ui: UiState = { ...INITIAL };
  private listeners = new Set<() => void>();
  /** Selection to set once the target container exists (after Preact renders). */
  private pendingSel: TextSel | null = null;
  /** Marks for the next typed text at a collapsed caret (Cmd+B with no selection). */
  private pendingMarks: { path: TextPath; at: number; marks: Marks } | null = null;
  private composing: { path: TextPath; el: HTMLElement } | null = null;
  /** Undo grouping for typing: a new group after whitespace, a jump or a pause. */
  private typing = { group: 0, key: "", caret: -1, space: false };
  /** True while this editor applies its own ops (their selection is set explicitly). */
  private applying = false;
  private unsubscribe: (() => void) | null = null;
  private dragFrom: string | null = null;

  constructor(doc: Doc, opts: EditorOptions = {}) {
    this.doc = doc;
    this.readOnly = opts.readOnly ?? false;
  }

  // ---------------------------------------------------------------- containers

  /** Text containers by path key, registered by the editable elements as they mount. */
  readonly containers = new Map<string, HTMLElement>();

  /** The DOM element of a text container (registry first; a DOM query as fallback). */
  container(path: TextPath): HTMLElement | null {
    const el = this.containers.get(pathKey(path));
    if (el?.isConnected) return el;
    return this.root ? findContainer(this.root, path) : null;
  }

  // ---------------------------------------------------------------- UI store

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  set(patch: Partial<UiState>): void {
    let changed = false;
    for (const k of Object.keys(patch) as (keyof UiState)[])
      if (this.ui[k] !== patch[k]) {
        changed = true;
        break;
      }
    if (!changed) return;
    this.ui = { ...this.ui, ...patch };
    for (const l of this.listeners) l();
  }

  // ---------------------------------------------------------------- lifecycle

  attach(root: HTMLElement): void {
    this.root = root;
    this.unsubscribe = this.doc.subscribe((e) => this.onDocChange(e));
    this.set({ canUndo: this.doc.canUndo(), canRedo: this.doc.canRedo() });
  }

  detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.root = null;
  }

  setDoc(doc: Doc): void {
    if (doc === this.doc) return;
    const root = this.root;
    this.detach();
    this.doc = doc;
    this.ui = { ...INITIAL };
    if (root) this.attach(root);
  }

  // ---------------------------------------------------------------- applying

  /**
   * Applies ops as the user. `after` is the selection to set once rendered;
   * a function gets the ids the batch inserted (blocks the UI creates take
   * the document's generated ids).
   */
  apply(ops: Op[], o: { after?: After; mergeKey?: string } = {}): boolean {
    if (this.readOnly || !ops.length) return false;
    const before = this.ui.sel;
    // Filled in once the inserted ids are known; undo/redo restore it.
    const holder = {} as Sel;
    const opts: ApplyOptions = {
      origin: "user",
      meta: { before, after: holder },
      ...(o.mergeKey !== undefined && { mergeKey: o.mergeKey }),
    };
    if (o.mergeKey === undefined) this.typing.key = "";
    this.applying = true;
    let inserted: string[] | null = null;
    try {
      const res = this.doc.apply(ops, opts);
      if (res.ok) inserted = res.inserted;
      else console.warn("redoc: edit rejected", res.errors);
    } finally {
      this.applying = false;
    }
    if (!inserted) return false;
    const after = typeof o.after === "function" ? o.after(inserted) : o.after;
    Object.assign(holder, after ?? before ?? {});
    if (after !== undefined) this.select(after);
    return true;
  }

  private onDocChange(e: ChangeEvent): void {
    const root = this.root;
    if (!root) return;
    // Keep the caret where it was when someone else (an agent) changes the document.
    const keep =
      !this.applying && e.source === "apply" && this.ui.sel?.kind === "text"
        ? this.readDomSel()
        : null;
    // Re-render changed text containers now (same task as the keystroke); new or
    // re-typed blocks render when Preact commits.
    for (const id of e.changed) {
      const block = this.doc.getBlock(id);
      if (!block) continue;
      for (const { path, runs } of textPaths(block)) {
        const el = this.container(path);
        if (!el || this.composing?.el === el) continue; // never rebuild under an IME
        renderRuns(
          el,
          block.type === "code" && !("cell" in path) && !("caption" in path) ? block.text : runs,
        );
      }
    }
    if (e.source === "undo" || e.source === "redo") {
      const s = e.selection as Sel | undefined;
      if (s?.kind) this.select(s);
    } else if (keep) this.select(clampSel(this.doc, keep));
    if (e.source === "load") this.set({ sel: null, slash: null, link: null, floating: null });
    this.set({ canUndo: this.doc.canUndo(), canRedo: this.doc.canRedo() });
    if (this.ui.find) this.refreshFind(false);
  }

  /** Called after Preact commits a render: applies a selection whose container is now in the DOM. */
  afterRender(): void {
    if (this.pendingSel) {
      const s = this.pendingSel;
      const el = this.container(s.path);
      if (el) {
        this.pendingSel = null;
        selectIn(el, s.anchor, s.focus);
        this.syncFromDom();
      }
    }
    if (this.ui.find) this.paintFind();
  }

  // ---------------------------------------------------------------- selection

  select(sel: Sel | null): void {
    if (!sel) {
      this.set({ sel: null });
      return;
    }
    if (sel.kind === "blocks") {
      this.pendingSel = null;
      this.root?.ownerDocument.getSelection()?.removeAllRanges();
      this.root?.focus({ preventScroll: true });
      this.set({ sel, floating: null, link: null, slash: null, blockType: this.blockTypeOf(sel) });
      this.scrollToBlock(sel.focus);
      return;
    }
    const el = this.container(sel.path);
    this.set({ sel });
    if (el) {
      this.pendingSel = null;
      selectIn(el, sel.anchor, sel.focus);
      this.syncFromDom();
    } else this.pendingSel = sel;
  }

  private scrollToBlock(id: string): void {
    const el = this.root?.querySelector(`[data-block-id="${cssEscape(id)}"]`) as HTMLElement | null;
    el?.scrollIntoView?.({ block: "nearest" });
  }

  /** The text selection from the DOM, if it lies in one container. */
  readDomSel(): TextSel | null {
    const root = this.root;
    if (!root) return null;
    const s = root.ownerDocument.getSelection();
    if (!s || !s.anchorNode || !s.focusNode) return null;
    const a = containerOf(s.anchorNode, root);
    const f = containerOf(s.focusNode, root);
    if (!a || a !== f) return null;
    const path = parsePathKey(a.getAttribute(PATH_ATTR)!);
    return {
      kind: "text",
      path,
      anchor: offsetOf(a, s.anchorNode, s.anchorOffset),
      focus: offsetOf(a, s.focusNode, s.focusOffset),
    };
  }

  /** Selection in model terms: start <= end. */
  private range(sel: TextSel): { path: TextPath; start: number; end: number } {
    return {
      path: sel.path,
      start: Math.min(sel.anchor, sel.focus),
      end: Math.max(sel.anchor, sel.focus),
    };
  }

  private textSel(): TextSel | null {
    const s = this.ui.sel;
    return s?.kind === "text" ? s : null;
  }

  /** Reads the DOM selection into UI state (toolbar marks, floating toolbar, link bubble, slash query). */
  syncFromDom(): void {
    if (this.composing) return;
    const sel = this.readDomSel();
    if (!sel) {
      if (
        this.ui.sel?.kind === "text" &&
        !this.root?.contains(this.root.ownerDocument.activeElement)
      )
        this.set({ floating: null, link: this.ui.link?.mode === "edit" ? this.ui.link : null });
      return;
    }
    if (
      this.pendingMarks &&
      (!samePath(this.pendingMarks.path, sel.path) || this.pendingMarks.at !== sel.focus)
    )
      this.pendingMarks = null;
    const block = this.doc.getBlock(sel.path.block);
    const runs = block ? (runsAt(block, sel.path) ?? []) : [];
    const { start, end } = this.range(sel);
    const marks: Marks = this.pendingMarks?.marks ?? {};
    if (!this.pendingMarks)
      for (const m of ["bold", "italic", "strike", "code"] as const)
        if (hasMark(runs, start, end, m)) marks[m] = true;
    const link = linkRange(runs, start);
    const patch: Partial<UiState> = { sel, marks, blockType: typeId(block) };
    const isCode = block?.type === "code" && !("cell" in sel.path);
    patch.floating = end > start && !isCode ? this.rectOf(sel.path, start, end) : null;
    if (this.ui.link?.mode !== "edit")
      patch.link =
        link && start === end && link.start < start && start < link.end
          ? {
              path: sel.path,
              ...link,
              rect: this.rectOf(sel.path, link.start, link.end) ?? zeroRect(),
              mode: "view",
            }
          : null;
    // The slash menu follows the text typed after "/".
    const slash = this.ui.slash;
    if (slash) {
      const text = plainText(runs);
      const q = text.slice(slash.at + 1, sel.focus);
      if (
        !samePath(slash.path, sel.path) ||
        start !== end ||
        sel.focus <= slash.at ||
        text[slash.at] !== "/" ||
        /\s{2}|\n/.test(q) ||
        q.length > 24
      )
        patch.slash = null;
      else if (q !== slash.query) patch.slash = { ...slash, query: q, index: 0 };
    }
    this.set(patch);
  }

  /** Rect of a text range relative to the page element (for floating UI). */
  rectOf(path: TextPath, start: number, end: number): Rect | null {
    const el = this.container(path);
    const page = this.root?.closest(".dc-page") ?? this.root;
    if (!el || !page) return null;
    let r: DOMRect | undefined;
    try {
      const range = rangeIn(el, start, end);
      const rects = range.getClientRects?.();
      r = rects && rects.length ? rects[0] : range.getBoundingClientRect?.();
    } catch {
      r = undefined;
    }
    if (!r || (r.width === 0 && r.height === 0 && r.top === 0)) r = el.getBoundingClientRect();
    const p = page.getBoundingClientRect();
    return {
      top: r.top - p.top,
      left: r.left - p.left,
      bottom: r.bottom - p.top,
      right: r.right - p.left,
    };
  }

  private blockTypeOf(sel: BlockSel): string {
    const ids = this.selectedIds(sel);
    const types = new Set(ids.map((id) => typeId(this.doc.getBlock(id))));
    return types.size === 1 ? [...types][0]! : "";
  }

  /** Ids in a block selection, in document order. */
  selectedIds(
    sel: BlockSel | null = this.ui.sel?.kind === "blocks" ? this.ui.sel : null,
  ): string[] {
    if (!sel) return [];
    const blocks = this.doc.blocks;
    const a = blocks.findIndex((b) => b.id === sel.anchor);
    const f = blocks.findIndex((b) => b.id === sel.focus);
    if (a < 0 || f < 0) return [];
    return blocks.slice(Math.min(a, f), Math.max(a, f) + 1).map((b) => b.id);
  }

  // ---------------------------------------------------------------- helpers

  private block(id: string): Block | undefined {
    return this.doc.getBlock(id);
  }

  private runs(path: TextPath): Run[] {
    const b = this.block(path.block);
    return (b && runsAt(b, path)) ?? [];
  }

  /** The op that writes `runs` to a path. */
  runsOp(path: TextPath, runs: Run[]): Op {
    const b = this.block(path.block);
    if ("cell" in path)
      return {
        op: "setCell",
        block: path.block,
        row: path.cell[0] + 1,
        col: path.cell[1] + 1,
        runs,
      };
    if ("caption" in path) return { op: "update", block: path.block, captionRuns: runs };
    if (b?.type === "code") return { op: "update", block: path.block, text: plainText(runs) };
    return { op: "update", block: path.block, runs };
  }

  private isCodePath(path: TextPath): boolean {
    return this.block(path.block)?.type === "code" && !("cell" in path) && !("caption" in path);
  }

  private caret(path: TextPath, at: number): TextSel {
    return { kind: "text", path, anchor: at, focus: at };
  }

  private index(id: string): number {
    return this.doc.blocks.findIndex((b) => b.id === id);
  }

  // ---------------------------------------------------------------- typing

  insertText(path: TextPath, start: number, end: number, text: string): void {
    const runs = this.runs(path);
    const code = this.isCodePath(path);
    let marks: Marks = {};
    if (!code) {
      if (
        this.pendingMarks &&
        samePath(this.pendingMarks.path, path) &&
        this.pendingMarks.at === start
      )
        marks = this.pendingMarks.marks;
      else if (end > start) marks = marksOf(sliceRuns(runs, start, start + 1)[0] ?? {});
      else marks = marksAt(runs, start);
    }
    if ("cell" in path || "caption" in path) delete marks.code;
    const next = replaceRange(runs, start, end, text, marks);
    const caret = start + text.length;
    // A new undo group after whitespace, when the caret jumped, or in another container.
    const key = pathKey(path);
    const space = /^\s+$/.test(text);
    if (
      this.typing.key !== key ||
      this.typing.caret !== start ||
      end > start ||
      (this.typing.space && !space)
    )
      this.typing.group++;
    this.apply([this.runsOp(path, next)], {
      after: this.caret(path, caret),
      mergeKey: `type:${key}:${this.typing.group}`,
    });
    this.typing = { ...this.typing, key, caret, space };
    if (Object.keys(marks).length || this.pendingMarks)
      this.pendingMarks = { path, at: caret, marks };
    if (!code && end === start) this.shortcuts(path, caret, text);
  }

  /** Markdown shortcuts at the start of a paragraph, and the slash menu. */
  private shortcuts(path: TextPath, caret: number, typed: string): void {
    if ("cell" in path || "caption" in path) return;
    const b = this.block(path.block);
    if (!b || !isTextBlock(b)) return;
    const text = plainText(b.runs);
    const prefix = text.slice(0, caret);
    const rest = sliceRuns(b.runs, caret);
    const turn = (spec: Partial<BlockSpec> & { type: BlockType }) => {
      // A separate undo step: undo brings back the typed characters.
      this.apply([{ op: "update", block: b.id, ...spec, runs: rest } as Op], {
        after: this.caret(path, 0),
      });
    };
    if (typed === "/" && (caret === 1 || /\s/.test(text[caret - 2] ?? ""))) {
      this.set({
        slash: {
          path,
          at: caret - 1,
          query: "",
          index: 0,
          rect: this.rectOf(path, caret - 1, caret) ?? zeroRect(),
        },
      });
      return;
    }
    if (typed === " " && b.type === "paragraph") {
      const p = prefix.slice(0, -1);
      if (/^#{1,3}$/.test(p)) return turn({ type: "heading", level: p.length });
      if (/^[-*+]$/.test(p)) return turn({ type: "bullet" });
      if (/^\d{1,3}[.)]$/.test(p)) return turn({ type: "number" });
      if (/^\[ ?\]$/.test(p)) return turn({ type: "todo" });
      if (/^\[[xX]\]$/.test(p)) return turn({ type: "todo", checked: true });
      if (p === ">") return turn({ type: "quote" });
    }
    if (typed === " " && b.type === "bullet" && /^\[ ?\]$/.test(prefix.slice(0, -1)))
      return turn({ type: "todo", level: b.level });
    if (b.type === "paragraph" && typed === "`" && text === "```") {
      this.apply([{ op: "update", block: b.id, type: "code", text: "" }], {
        after: this.caret(path, 0),
      });
      return;
    }
    if (b.type === "paragraph" && typed === "-" && text === "---")
      this.apply(
        [
          {
            op: "replace",
            block: b.id,
            blocks: [{ type: "divider" }, { type: "paragraph", text: "" }],
          },
        ],
        {
          after: (ins) => this.caret({ block: ins[0]! }, 0),
        },
      );
  }

  deleteRange(path: TextPath, start: number, end: number, group = "del"): void {
    if (end <= start) return;
    const next = replaceRange(this.runs(path), start, end, []);
    const key = `${group}:${pathKey(path)}`;
    const same = this.typing.key === key && this.typing.caret === end;
    if (!same) this.typing.group++;
    this.apply([this.runsOp(path, next)], {
      after: this.caret(path, start),
      mergeKey: `${key}:${this.typing.group}`,
    });
    this.typing = { ...this.typing, key, caret: start, space: false };
  }

  // ---------------------------------------------------------------- structure

  /** Enter: split the block (or end a list, leave a code block). */
  enter(path: TextPath, start: number, end: number): void {
    const b = this.block(path.block);
    if (!b) return;
    if ("cell" in path) return this.moveCell(path, 1, 0, true);
    if ("caption" in path) return this.insertParagraphAfter(b.id);
    const runs = runsAt(b, path) ?? [];
    if (b.type === "code") {
      const text = b.text;
      if (start === end && end === text.length && text.endsWith("\n")) {
        this.apply(
          [
            { op: "update", block: b.id, text: text.slice(0, -1) },
            { op: "insert", after: b.id, blocks: [{ type: "paragraph", text: "" }] },
          ],
          { after: (ins) => this.caret({ block: ins[0]! }, 0) },
        );
      } else this.insertText(path, start, end, "\n");
      return;
    }
    if (!isTextBlock(b)) return;
    const empty = !textLength(runs);
    if (empty && (isListBlock(b) || b.type === "quote")) {
      const op: Op =
        isListBlock(b) && b.level > 0
          ? { op: "update", block: b.id, level: b.level - 1 }
          : { op: "update", block: b.id, type: "paragraph" };
      this.apply([op], { after: this.caret(path, 0) });
      return;
    }
    const [left, right] = splitRuns(replaceRange(runs, start, end, []), start);
    const nextType: BlockSpec =
      b.type === "heading"
        ? { type: "paragraph" }
        : b.type === "todo"
          ? { type: "todo", level: b.level, checked: false }
          : isListBlock(b)
            ? { type: b.type, level: b.level }
            : { type: b.type };
    if (start === 0 && !empty && end === 0) {
      // At the start: a new empty block above; the text keeps its block and id.
      this.apply([{ op: "insert", before: b.id, blocks: [{ ...nextType, text: "" }] }], {
        after: this.caret(path, 0),
      });
      return;
    }
    this.apply(
      [
        { op: "update", block: b.id, runs: left },
        { op: "insert", after: b.id, blocks: [{ ...nextType, runs: right }] },
      ],
      { after: (ins) => this.caret({ block: ins[0]! }, 0) },
    );
  }

  insertParagraphAfter(id: string, text = ""): void {
    this.apply([{ op: "insert", after: id, blocks: [{ type: "paragraph", text }] }], {
      after: (ins) => this.caret({ block: ins[0]! }, text.length),
    });
  }

  /** Backspace with a collapsed caret at offset 0. */
  backspaceAtStart(path: TextPath): void {
    if ("cell" in path || "caption" in path) return;
    const b = this.block(path.block);
    if (!b) return;
    if (b.type === "code") {
      if (!b.text)
        this.apply([{ op: "update", block: b.id, type: "paragraph" }], {
          after: this.caret(path, 0),
        });
      return;
    }
    if (!isTextBlock(b)) return;
    if (isListBlock(b) && b.level > 0) {
      this.apply([{ op: "update", block: b.id, level: b.level - 1 }], {
        after: this.caret(path, 0),
      });
      return;
    }
    if (b.type !== "paragraph") {
      this.apply([{ op: "update", block: b.id, type: "paragraph" }], {
        after: this.caret(path, 0),
      });
      return;
    }
    const i = this.index(b.id);
    const prev = this.doc.blocks[i - 1];
    if (!prev) return;
    if (isTextBlock(prev) || prev.type === "code") {
      const prevRuns = runsAt(prev, { block: prev.id }) ?? [];
      const at = textLength(prevRuns);
      const merged =
        prev.type === "code"
          ? [{ text: plainText(prevRuns) + plainText(b.runs) }]
          : concatRuns(prevRuns, b.runs);
      this.apply([this.runsOp({ block: prev.id }, merged), { op: "delete", block: b.id }], {
        after: this.caret({ block: prev.id }, at),
      });
      return;
    }
    if (!b.runs.length)
      this.apply([{ op: "delete", block: b.id }], {
        after: { kind: "blocks", anchor: prev.id, focus: prev.id },
      });
    else this.select({ kind: "blocks", anchor: prev.id, focus: prev.id });
  }

  /** Delete with a collapsed caret at the end. */
  deleteAtEnd(path: TextPath): void {
    if ("cell" in path || "caption" in path) return;
    const b = this.block(path.block);
    if (!b || !(isTextBlock(b) || b.type === "code")) return;
    const next = this.doc.blocks[this.index(b.id) + 1];
    if (!next) return;
    const runs = runsAt(b, path) ?? [];
    if (isTextBlock(next) || next.type === "code") {
      const nextRuns = runsAt(next, { block: next.id }) ?? [];
      const merged =
        b.type === "code"
          ? [{ text: plainText(runs) + plainText(nextRuns) }]
          : concatRuns(runs, nextRuns);
      this.apply([this.runsOp(path, merged), { op: "delete", block: next.id }], {
        after: this.caret(path, textLength(runs)),
      });
    } else this.select({ kind: "blocks", anchor: next.id, focus: next.id });
  }

  // ---------------------------------------------------------------- commands

  /** Toggles a mark on the selection (or for the next typed text at a caret). */
  toggleMark(mark: Exclude<MarkName, "link">): void {
    const s = this.textSel();
    if (s?.kind !== "text" || this.isCodePath(s.path)) {
      if (this.ui.sel?.kind === "blocks") this.markBlocks(mark);
      return;
    }
    const { path, start, end } = this.range(s);
    const runs = this.runs(path);
    if (start === end) {
      const marks = { ...(this.pendingMarks?.marks ?? marksAt(runs, start)) };
      if (marks[mark]) delete marks[mark];
      else marks[mark] = true;
      this.pendingMarks = { path, at: start, marks };
      this.set({ marks });
      return;
    }
    const on = !hasMark(runs, start, end, mark);
    this.apply([this.runsOp(path, setMark(runs, start, end, mark, on))], { after: s });
  }

  private markBlocks(mark: Exclude<MarkName, "link">): void {
    const ids = this.selectedIds();
    const paths = ids.flatMap((id) => {
      const b = this.block(id)!;
      return b.type === "code" ? [] : textPaths(b);
    });
    const on = !paths.every((p) => !p.runs.length || hasMark(p.runs, 0, textLength(p.runs), mark));
    const ops = paths
      .filter((p) => p.runs.length)
      .map((p) => this.runsOp(p.path, setMark(p.runs, 0, textLength(p.runs), mark, on)));
    this.apply(ops, { after: this.ui.sel });
  }

  /** Sets (href) or removes (null) a link on a range. */
  setLink(path: TextPath, start: number, end: number, href: string | null): void {
    const runs = this.runs(path);
    if (start === end) {
      if (!href) return;
      const next = replaceRange(runs, start, end, href, { ...marksAt(runs, start), link: href });
      this.apply([this.runsOp(path, next)], { after: this.caret(path, start + href.length) });
    } else
      this.apply([this.runsOp(path, setMark(runs, start, end, "link", href))], {
        after: this.caret(path, end),
      });
    this.set({ link: null });
  }

  /** Opens the link editor for the selection (Cmd+K). */
  openLink(): void {
    const s = this.textSel();
    if (!s || this.isCodePath(s.path)) return;
    let { start, end } = this.range(s);
    const runs = this.runs(s.path);
    const existing = linkRange(runs, start);
    if (existing && start === end) ({ start, end } = existing);
    this.set({
      link: {
        path: s.path,
        start,
        end,
        href: existing?.href ?? "",
        rect: this.rectOf(s.path, start, end) ?? zeroRect(),
        mode: "edit",
      },
      floating: null,
    });
  }

  /** Blocks the toolbar acts on: the selected blocks, or the block holding the caret. */
  private targetIds(): string[] {
    const s = this.ui.sel;
    if (!s) return [];
    if (s.kind === "blocks") return this.selectedIds(s);
    return [s.path.block];
  }

  /** Changes the type of the selected blocks ("h2", "bullet", ...). Toggling the current list type turns it back into text. */
  setType(id: string): void {
    const ids = this.targetIds();
    if (!ids.length) return;
    const current = ids.map((i) => typeId(this.block(i)));
    const toggleOff =
      ["bullet", "number", "todo", "quote", "code"].includes(id) && current.every((t) => t === id);
    const target = toggleOff ? "paragraph" : id;
    const spec: { type: BlockType; level?: number } = /^h\d$/.test(target)
      ? { type: "heading", level: Number(target[1]) }
      : { type: target as BlockType };
    const ops: Op[] = [];
    for (const i of ids) {
      const b = this.block(i);
      if (!b || b.type === "table" || b.type === "divider" || b.type === "image") continue;
      if (target === "code" && ids.length > 1) continue;
      const level =
        spec.type === "heading"
          ? spec.level
          : isListBlock(b) && ["bullet", "number", "todo"].includes(spec.type)
            ? b.level
            : undefined;
      ops.push({ op: "update", block: i, type: spec.type, ...(level !== undefined && { level }) });
    }
    const s = this.ui.sel;
    this.apply(ops, { after: s?.kind === "text" ? s : (s ?? null) });
    if (s?.kind === "text" && !this.isCodePath(s.path) && this.block(s.path.block)?.type === "code")
      this.select(s);
  }

  /** Changes list levels of the selected list blocks (Tab / Shift+Tab). */
  indent(delta: 1 | -1): boolean {
    const ops: Op[] = [];
    for (const id of this.targetIds()) {
      const b = this.block(id);
      if (!b || !isListBlock(b)) continue;
      const level = Math.max(0, Math.min(3, b.level + delta)) as ListLevel;
      if (level !== b.level) ops.push({ op: "update", block: id, level });
    }
    if (ops.length) this.apply(ops, { after: this.ui.sel });
    return ops.length > 0;
  }

  toggleTodo(id: string): void {
    const b = this.block(id);
    if (b?.type === "todo") this.apply([{ op: "update", block: id, checked: !b.checked }]);
  }

  /** Inserts a block after the selection (or replaces an empty paragraph). */
  insertBlock(kind: "divider" | "table" | "image" | "code", extra: Partial<BlockSpec> = {}): void {
    const s = this.ui.sel;
    const anchorId =
      s?.kind === "text"
        ? s.path.block
        : s?.kind === "blocks"
          ? this.selectedIds(s).at(-1)
          : this.doc.blocks.at(-1)?.id;
    const anchor = anchorId ? this.block(anchorId) : undefined;
    const replace = anchor?.type === "paragraph" && !anchor.runs.length;
    const spec: BlockSpec =
      kind === "table"
        ? {
            type: "table",
            header: true,
            rows: [
              ["", "", ""],
              ["", "", ""],
              ["", "", ""],
            ],
          }
        : kind === "code"
          ? { type: "code", text: "" }
          : kind === "divider"
            ? { type: "divider" }
            : { type: "image", src: "", ...extra };
    const blocks: BlockSpec[] = [spec];
    if (kind === "divider") blocks.push({ type: "paragraph", text: "" });
    const ops: Op[] = anchor
      ? replace
        ? [{ op: "replace", block: anchor.id, blocks }]
        : [{ op: "insert", after: anchor.id, blocks }]
      : [{ op: "insert", blocks }];
    this.apply(ops, {
      after: (ins) => {
        // With replace, the first block keeps the anchor's id and is not "inserted".
        const ids = replace && anchor ? [anchor.id, ...ins] : ins;
        const id = ids[0]!;
        if (kind === "divider") return this.caret({ block: ids[1]! }, 0);
        if (kind === "table") return this.caret({ block: id, cell: [0, 0] }, 0);
        if (kind === "code") return this.caret({ block: id }, 0);
        return { kind: "blocks", anchor: id, focus: id };
      },
    });
  }

  /** Runs a slash menu item: removes "/query" and changes or inserts the block. */
  runSlash(item: SlashItem): void {
    const slash = this.ui.slash;
    this.set({ slash: null });
    if (!slash) return;
    const runs = this.runs(slash.path);
    const end = slash.at + 1 + slash.query.length;
    const rest = replaceRange(runs, slash.at, end, []);
    const id = slash.path.block;
    this.apply([this.runsOp(slash.path, rest)], { after: this.caret(slash.path, slash.at) });
    if (["divider", "table", "image", "code"].includes(item.id)) {
      if (item.id === "image") {
        const b = this.block(id);
        const empty = b && isTextBlock(b) && !b.runs.length;
        this.set({ image: { ...(empty ? { replace: id } : { after: id }), rect: slash.rect } });
        return;
      }
      if (item.id === "code") {
        const b = this.block(id);
        if (b && isTextBlock(b) && !b.runs.length) {
          this.apply([{ op: "update", block: id, type: "code", text: "" }], {
            after: this.caret({ block: id }, 0),
          });
          return;
        }
      }
      this.insertBlock(item.id as "divider" | "table" | "code");
      return;
    }
    this.setType(item.id);
  }

  /** Inserts an image (data: or http(s) URL) where the image popover was opened. */
  insertImage(src: string, alt?: string): void {
    const target = this.ui.image;
    this.set({ image: null });
    const spec: BlockSpec = { type: "image", src, ...(alt && { alt }) };
    if (target?.replace) {
      this.apply([{ op: "replace", block: target.replace, blocks: [spec] }], {
        after: { kind: "blocks", anchor: target.replace, focus: target.replace },
      });
    } else if (target?.after)
      this.apply([{ op: "insert", after: target.after, blocks: [spec] }], {
        after: (ins) => ({ kind: "blocks", anchor: ins[0]!, focus: ins[0]! }),
      });
    else this.insertBlock("image", { src, ...(alt && { alt }) });
  }

  openImage(): void {
    const s = this.ui.sel;
    const id =
      s?.kind === "text"
        ? s.path.block
        : s?.kind === "blocks"
          ? this.selectedIds(s).at(-1)
          : this.doc.blocks.at(-1)?.id;
    const b = id ? this.block(id) : undefined;
    const rect = (s?.kind === "text" && this.rectOf(s.path, s.focus, s.focus)) || zeroRect();
    const empty = b?.type === "paragraph" && !b.runs.length;
    this.set({ image: { ...(id && (empty ? { replace: id } : { after: id })), rect } });
  }

  undo(): void {
    if (!this.readOnly) this.doc.undo();
  }

  redo(): void {
    if (!this.readOnly) this.doc.redo();
  }

  // ---------------------------------------------------------------- tables

  /** Moves between cells; past the last row with `grow`, adds a row. */
  moveCell(
    path: TextPath & { cell: [number, number] },
    dRow: number,
    dCol: number,
    grow = false,
  ): void {
    const b = this.block(path.block);
    if (b?.type !== "table") return;
    const rows = b.rows.length;
    const cols = b.rows[0]?.length ?? 1;
    let r = path.cell[0];
    let c = path.cell[1] + dCol;
    if (c >= cols) {
      c = 0;
      r++;
    } else if (c < 0) {
      c = cols - 1;
      r--;
    }
    r += dRow;
    if (r < 0) return;
    if (r >= rows) {
      if (!grow) return;
      this.apply([{ op: "tableRows", block: b.id, action: "insert", at: rows + 1 }], {
        after: this.caret({ block: b.id, cell: [rows, dCol ? 0 : path.cell[1]] }, 0),
      });
      return;
    }
    const target: TextPath = { block: b.id, cell: [r, c] };
    const len = textLength(runsAt(b, target) ?? []);
    this.select({ kind: "text", path: target, anchor: 0, focus: len });
  }

  tableEdit(
    id: string,
    what:
      | "rowAbove"
      | "rowBelow"
      | "colLeft"
      | "colRight"
      | "deleteRow"
      | "deleteCol"
      | "header"
      | "delete",
  ): void {
    const s = this.textSel();
    const b = this.block(id);
    if (b?.type !== "table") return;
    const [r, c] = s && "cell" in s.path && s.path.block === id ? s.path.cell : [0, 0];
    const cell = (rr: number, cc: number) => this.caret({ block: id, cell: [rr, cc] }, 0);
    const rows = b.rows.length;
    const cols = b.rows[0]?.length ?? 1;
    switch (what) {
      case "rowAbove":
        return void this.apply([{ op: "tableRows", block: id, action: "insert", at: r + 1 }], {
          after: cell(r, c),
        });
      case "rowBelow":
        return void this.apply([{ op: "tableRows", block: id, action: "insert", at: r + 2 }], {
          after: cell(r + 1, c),
        });
      case "colLeft":
        return void this.apply([{ op: "tableCols", block: id, action: "insert", at: c + 1 }], {
          after: cell(r, c),
        });
      case "colRight":
        return void this.apply([{ op: "tableCols", block: id, action: "insert", at: c + 2 }], {
          after: cell(r, c + 1),
        });
      case "deleteRow":
        if (rows > 1)
          this.apply([{ op: "tableRows", block: id, action: "delete", at: r + 1 }], {
            after: cell(Math.min(r, rows - 2), c),
          });
        return;
      case "deleteCol":
        if (cols > 1)
          this.apply([{ op: "tableCols", block: id, action: "delete", at: c + 1 }], {
            after: cell(r, Math.min(c, cols - 2)),
          });
        return;
      case "header":
        return void this.apply([{ op: "update", block: id, header: !b.header }], { after: s });
      case "delete":
        return this.deleteBlocks([id]);
    }
  }

  // ---------------------------------------------------------------- block selection

  /** Deletes blocks and puts the caret at the end of the block before them. */
  deleteBlocks(ids: string[]): void {
    if (!ids.length) return;
    const first = this.index(ids[0]!);
    const last = this.index(ids[ids.length - 1]!);
    const before = this.doc.blocks[first - 1];
    const afterBlock = this.doc.blocks[last + 1];
    const ops: Op[] = [{ op: "delete", from: ids[0]!, to: ids[ids.length - 1]! }];
    let after: After = null;
    const target = before ?? afterBlock;
    if (target && (isTextBlock(target) || target.type === "code")) {
      const len = textLength(runsAt(target, { block: target.id }) ?? []);
      after = this.caret({ block: target.id }, target === before ? len : 0);
    } else if (target) after = { kind: "blocks", anchor: target.id, focus: target.id };
    else {
      ops.push({ op: "insert", blocks: [{ type: "paragraph", text: "" }] });
      after = (ins) => this.caret({ block: ins[0]! }, 0);
    }
    this.apply(ops, { after });
  }

  private moveBlockSel(delta: 1 | -1, extend: boolean): void {
    const s = this.ui.sel;
    if (s?.kind !== "blocks") return;
    const blocks = this.doc.blocks;
    const i = this.index(s.focus) + delta;
    const target = blocks[Math.max(0, Math.min(blocks.length - 1, i))];
    if (!target) return;
    this.select(
      extend ? { ...s, focus: target.id } : { kind: "blocks", anchor: target.id, focus: target.id },
    );
  }

  /** Puts the caret into a block (at its end, or start). */
  editBlock(id: string, atEnd = true): void {
    const b = this.block(id);
    if (!b) return;
    const paths = textPaths(b);
    if (b.type === "table" || b.type === "divider" || !paths.length) {
      if (b.type === "table") this.select(this.caret({ block: id, cell: [0, 0] }, 0));
      else this.select({ kind: "blocks", anchor: id, focus: id });
      return;
    }
    const p = paths[0]!;
    this.select(this.caret(p.path, atEnd ? textLength(p.runs) : 0));
  }

  selectAllBlocks(): void {
    const blocks = this.doc.blocks;
    if (blocks.length)
      this.select({ kind: "blocks", anchor: blocks[0]!.id, focus: blocks[blocks.length - 1]!.id });
  }

  // ---------------------------------------------------------------- clipboard

  private clipboard(): { text: string; html: string; json: string } | null {
    const s = this.ui.sel;
    if (s?.kind === "blocks") {
      const blocks = this.selectedIds(s).map((id) => this.block(id)!);
      return {
        text: blocksToMarkdown(blocks),
        html: blocksToHtml(blocks),
        json: JSON.stringify({ blocks }),
      };
    }
    const t = this.readDomSel() ?? this.textSel();
    if (!t) return null;
    const { path, start, end } = this.range(t);
    if (start === end) return null;
    const runs = sliceRuns(this.runs(path), start, end);
    // Marked text copies as inline Markdown; plain text stays plain (no stray backslashes).
    const marked = runs.some((r) => r.bold || r.italic || r.strike || r.code || r.link);
    const text = this.isCodePath(path) || !marked ? plainText(runs) : inlineToMarkdown(runs);
    return { text, html: runsToHtml(runs), json: JSON.stringify({ runs }) };
  }

  onCopy(e: ClipboardEvent): void {
    const data = this.clipboard();
    if (!data || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", data.text);
    e.clipboardData.setData("text/html", data.html);
    e.clipboardData.setData(CLIPBOARD_MIME, data.json);
  }

  onCut(e: ClipboardEvent): void {
    if (this.readOnly) return this.onCopy(e);
    const data = this.clipboard();
    if (!data || !e.clipboardData) return;
    this.onCopy(e);
    const s = this.ui.sel;
    if (s?.kind === "blocks") return this.deleteBlocks(this.selectedIds(s));
    const t = this.readDomSel();
    if (t) {
      const { path, start, end } = this.range(t);
      this.deleteRange(path, start, end, "cut");
    }
  }

  onPaste(e: ClipboardEvent): void {
    if (this.readOnly) return;
    const dt = e.clipboardData;
    if (!dt) return;
    e.preventDefault();
    const json = dt.getData(CLIPBOARD_MIME);
    const html = dt.getData("text/html");
    const text = dt.getData("text/plain");
    let blocks: Block[] | null = null;
    let runs: Run[] | null = null;
    if (json) {
      try {
        const v = JSON.parse(json) as { blocks?: Block[]; runs?: Run[] };
        if (Array.isArray(v.runs)) runs = normalize(v.runs);
        else if (Array.isArray(v.blocks)) blocks = v.blocks;
      } catch {
        /* fall back to HTML or text */
      }
    }
    const s = this.ui.sel;
    const t = s?.kind === "text" ? (this.readDomSel() ?? s) : null;
    if (!runs && !blocks) {
      if (t && (this.isCodePath(t.path) || "cell" in t.path || "caption" in t.path) && text) {
        runs = [{ text: this.isCodePath(t.path) ? text : text.replace(/\r?\n/g, " ") }];
      } else if (html) blocks = htmlToBlocks(html);
      else if (text) {
        if (looksLikeMarkdown(text)) blocks = parseMarkdown(text).blocks;
        else if (!/\n/.test(text.trim())) runs = [{ text: text.replace(/\r/g, "") }];
        else
          blocks = text
            .replace(/\r/g, "")
            .split(/\n{2,}|\n/)
            .filter((l) => l.trim())
            .map((l) => ({ id: "", type: "paragraph", runs: [{ text: l }] }));
      }
    }
    if (blocks && !blocks.length) return;
    if (s?.kind === "blocks") {
      const ids = this.selectedIds(s);
      const list = blocks ?? [{ id: "", type: "paragraph", runs: runs ?? [] } as Block];
      return this.replaceBlocksWith(ids, list);
    }
    if (!t) {
      // No selection: append at the end.
      const list = blocks ?? [{ id: "", type: "paragraph", runs: runs ?? [] } as Block];
      this.apply([{ op: "insert", blocks: list.map(toSpec) }]);
      return;
    }
    const { path, start, end } = this.range(t);
    if (blocks && blocks.length === 1 && isTextBlock(blocks[0]!)) {
      const only = blocks[0]!;
      const cur = this.block(path.block);
      // A heading or list item pasted into an empty paragraph takes its type.
      if (
        cur?.type === "paragraph" &&
        !cur.runs.length &&
        only.type !== "paragraph" &&
        !("cell" in path) &&
        !("caption" in path)
      ) {
        this.apply([{ op: "replace", block: cur.id, blocks: [{ ...toSpec(only), id: cur.id }] }], {
          after: this.caret(path, textLength(only.runs)),
        });
        return;
      }
      runs = only.runs;
      blocks = null;
    }
    if (runs) {
      const next = replaceRange(this.runs(path), start, end, runs);
      this.apply([this.runsOp(path, next)], { after: this.caret(path, start + textLength(runs)) });
      return;
    }
    if (!blocks) return;
    if ("cell" in path || "caption" in path || this.isCodePath(path)) {
      const flat = blocks
        .map((b) => (isTextBlock(b) ? plainText(b.runs) : b.type === "code" ? b.text : ""))
        .join("\n");
      const r = this.isCodePath(path) ? flat : flat.replace(/\n/g, " ");
      this.insertText(path, start, end, r);
      return;
    }
    this.pasteBlocks(path, start, end, blocks);
  }

  /**
   * Pastes blocks into a text block at a range: the block splits at the
   * caret, the first pasted block joins the text before it, the last joins
   * the text after it, and the rest go between. One replace op does it all.
   */
  private pasteBlocks(path: TextPath, start: number, end: number, blocks: Block[]): void {
    const cur = this.block(path.block);
    if (!cur || !isTextBlock(cur) || !blocks.length) return;
    const [left, right] = splitRuns(replaceRange(cur.runs, start, end, []), start);
    const withRuns = (b: Block, runs: Run[]): BlockSpec => ({ ...toSpec(b), runs });
    const seq: BlockSpec[] = [];
    const first = blocks[0]!;
    const last = blocks[blocks.length - 1]!;
    const middle = blocks.slice(1, -1);
    if (isTextBlock(first))
      seq.push(left.length ? withRuns(cur, concatRuns(left, first.runs)) : toSpec(first));
    else {
      if (left.length) seq.push(withRuns(cur, left));
      seq.push(toSpec(first));
    }
    seq.push(...middle.map(toSpec));
    // Where the caret goes: index in seq and offset (or a block selection).
    let caretAt: { index: number; offset: number } | { index: number; block: true };
    if (blocks.length > 1 && isTextBlock(last)) {
      seq.push(withRuns(last, concatRuns(last.runs, right)));
      caretAt = { index: seq.length - 1, offset: textLength(last.runs) };
    } else {
      if (blocks.length > 1) seq.push(toSpec(last));
      const lastPasted = seq.length - 1;
      if (right.length) {
        const tail =
          cur.type === "heading" ? ({ id: "", type: "paragraph", runs: [] } as Block) : cur;
        seq.push(withRuns(tail, right));
        caretAt = { index: seq.length - 1, offset: 0 };
      } else
        caretAt = isTextBlock(last)
          ? {
              index: lastPasted,
              offset: textLength(last.runs) + (lastPasted === 0 ? textLength(left) : 0),
            }
          : { index: lastPasted, block: true };
    }
    for (const spec of seq) delete spec.id;
    this.apply([{ op: "replace", block: cur.id, blocks: seq }], {
      after: (ins) => {
        const id = caretAt.index === 0 ? cur.id : ins[caretAt.index - 1]!;
        return "block" in caretAt
          ? { kind: "blocks", anchor: id, focus: id }
          : this.caret({ block: id }, caretAt.offset);
      },
    });
  }

  private replaceBlocksWith(ids: string[], blocks: Block[]): void {
    if (!ids.length || !blocks.length) return;
    const last = blocks[blocks.length - 1]!;
    this.apply(
      [
        { op: "insert", before: ids[0]!, blocks: blocks.map(toSpec) },
        { op: "delete", from: ids[0]!, to: ids[ids.length - 1]! },
      ],
      {
        after: (ins) => {
          const id = ins[ins.length - 1]!;
          return isTextBlock(last)
            ? this.caret({ block: id }, textLength(last.runs))
            : { kind: "blocks", anchor: id, focus: id };
        },
      },
    );
  }

  // ---------------------------------------------------------------- DOM events

  onBeforeInput(e: InputEvent): void {
    const root = this.root;
    if (!root || this.readOnly) return;
    const el = containerOf(e.target as Node, root);
    if (!el) return;
    if (e.isComposing || e.inputType.includes("Composition")) return; // read back at compositionend
    const sel = this.readDomSel();
    if (!sel) {
      e.preventDefault();
      return;
    }
    let { path, start, end } = this.range(sel);
    const text = plainText(this.runs(path));
    const type = e.inputType;
    e.preventDefault();
    switch (type) {
      case "insertText":
      case "insertReplacementText":
      case "insertFromYank": {
        const data = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
        if (type === "insertReplacementText") {
          // Spell-check replacement: the target range is the misspelled word.
          const r = e.getTargetRanges?.()[0];
          if (r && el.contains(r.startContainer)) {
            start = offsetOf(el, r.startContainer, r.startOffset);
            end = offsetOf(el, r.endContainer, r.endOffset);
          }
        }
        if (data) this.insertText(path, start, end, data);
        return;
      }
      case "insertParagraph":
        return this.enter(path, start, end);
      case "insertLineBreak":
        return this.insertText(path, start, end, "\n");
      case "deleteContentBackward":
        if (start !== end) return this.deleteRange(path, start, end);
        if (start === 0) return this.backspaceAtStart(path);
        return this.deleteRange(path, prevBoundary(text, start), start);
      case "deleteContentForward":
        if (start !== end) return this.deleteRange(path, start, end);
        if (start >= text.length) return this.deleteAtEnd(path);
        return this.deleteRange(path, start, nextBoundary(text, start));
      case "deleteWordBackward":
        if (start !== end) return this.deleteRange(path, start, end);
        if (start === 0) return this.backspaceAtStart(path);
        return this.deleteRange(path, prevWord(text, start), start, "delword");
      case "deleteWordForward":
        if (start !== end) return this.deleteRange(path, start, end);
        if (start >= text.length) return this.deleteAtEnd(path);
        return this.deleteRange(path, start, nextWord(text, start), "delword");
      case "deleteSoftLineBackward":
      case "deleteHardLineBackward": {
        if (start !== end) return this.deleteRange(path, start, end);
        const lineStart = text.lastIndexOf("\n", start - 1) + 1;
        if (start === 0) return this.backspaceAtStart(path);
        return this.deleteRange(
          path,
          lineStart === start ? start - 1 : lineStart,
          start,
          "delline",
        );
      }
      case "deleteSoftLineForward":
      case "deleteHardLineForward": {
        if (start !== end) return this.deleteRange(path, start, end);
        const nl = text.indexOf("\n", start);
        return this.deleteRange(
          path,
          start,
          nl < 0 ? text.length : Math.max(nl, start + 1),
          "delline",
        );
      }
      case "deleteByCut":
      case "deleteContent":
        return this.deleteRange(path, start, end);
      case "formatBold":
        return this.toggleMark("bold");
      case "formatItalic":
        return this.toggleMark("italic");
      case "formatStrikeThrough":
        return this.toggleMark("strike");
      case "historyUndo":
        return this.undo();
      case "historyRedo":
        return this.redo();
      default:
        // insertFromPaste/Drop are handled by their events; anything else would edit the DOM behind the model.
        return;
    }
  }

  onCompositionStart(e: CompositionEvent): void {
    const root = this.root;
    if (!root) return;
    const el = containerOf(e.target as Node, root);
    if (!el) return;
    const sel = this.readDomSel();
    // Replace a selection before the IME starts writing, so the diff stays simple.
    if (sel && sel.anchor !== sel.focus) {
      const { path, start, end } = this.range(sel);
      this.deleteRange(path, start, end);
    }
    this.composing = { path: parsePathKey(el.getAttribute(PATH_ATTR)!), el };
  }

  onCompositionEnd(): void {
    const c = this.composing;
    this.composing = null;
    if (!c) return;
    const before = plainText(this.runs(c.path));
    const after = readText(c.el);
    const domSel = this.readDomSel();
    invalidate(c.el);
    if (before === after) {
      this.rerender(c.path);
      if (domSel) this.select(domSel);
      return;
    }
    // The changed span: common prefix and suffix around it.
    let p = 0;
    while (p < before.length && p < after.length && before[p] === after[p]) p++;
    let s = 0;
    while (
      s < before.length - p &&
      s < after.length - p &&
      before[before.length - 1 - s] === after[after.length - 1 - s]
    )
      s++;
    const inserted = after.slice(p, after.length - s);
    this.typing.group++;
    this.insertText(c.path, p, before.length - s, inserted);
    this.rerender(c.path);
    this.select(this.caret(c.path, p + inserted.length));
  }

  private rerender(path: TextPath): void {
    const el = this.container(path);
    const b = this.block(path.block);
    if (!el || !b) return;
    const runs = runsAt(b, path) ?? [];
    renderRuns(el, this.isCodePath(path) && b.type === "code" ? b.text : runs, true);
  }

  onKeyDown(e: KeyboardEvent): void {
    const root = this.root;
    if (!root) return;
    const k = e.key;
    const m = mod(e);
    // Menus take the keys first.
    if (this.ui.slash) {
      const items = filterSlash(this.ui.slash.query);
      if (k === "ArrowDown" || k === "ArrowUp") {
        e.preventDefault();
        const n = items.length || 1;
        this.set({
          slash: {
            ...this.ui.slash,
            index: (this.ui.slash.index + (k === "ArrowDown" ? 1 : n - 1)) % n,
          },
        });
        return;
      }
      if ((k === "Enter" || k === "Tab") && items.length) {
        e.preventDefault();
        this.runSlash(items[Math.min(this.ui.slash.index, items.length - 1)]!);
        return;
      }
      if (k === "Escape") {
        e.preventDefault();
        this.set({ slash: null });
        return;
      }
    }
    if (m && !e.altKey) {
      const key = k.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        return e.shiftKey ? this.redo() : this.undo();
      }
      if (key === "y" && !isMac()) {
        e.preventDefault();
        return this.redo();
      }
      if (key === "f" || key === "h") {
        e.preventDefault();
        return this.openFind(key === "h");
      }
    }
    const target = e.target as HTMLElement;
    const el = containerOf(target, root);
    if (el) return this.textKeys(e, el);
    if (target === root) return this.blockKeys(e);
  }

  private textKeys(e: KeyboardEvent, el: HTMLElement): void {
    const sel = this.readDomSel();
    if (!sel || this.composing) return;
    const { path, start, end } = this.range(sel);
    const k = e.key;
    const m = mod(e);
    const len = textLength(this.runs(path));
    if (m && !e.altKey) {
      const key = k.toLowerCase();
      const mark =
        key === "b"
          ? "bold"
          : key === "i"
            ? "italic"
            : key === "e"
              ? "code"
              : key === "x" && e.shiftKey
                ? "strike"
                : null;
      if (mark && !(key === "x" && !e.shiftKey)) {
        e.preventDefault();
        return this.toggleMark(mark);
      }
      if (key === "k") {
        e.preventDefault();
        return this.openLink();
      }
      if (key === "a") {
        if (start === 0 && end === len) {
          e.preventDefault();
          this.selectAllBlocks();
        }
        return;
      }
    }
    if (k === "Escape") {
      e.preventDefault();
      if (this.ui.link) return this.set({ link: null });
      return this.select({ kind: "blocks", anchor: path.block, focus: path.block });
    }
    if (k === "Tab") {
      e.preventDefault();
      if ("cell" in path) return this.moveCell(path, 0, e.shiftKey ? -1 : 1, !e.shiftKey);
      if (this.isCodePath(path)) {
        if (!e.shiftKey) return this.insertText(path, start, end, "  ");
        const text = plainText(this.runs(path));
        const ls = text.lastIndexOf("\n", start - 1) + 1;
        const n = text.slice(ls, ls + 2) === "  " ? 2 : text[ls] === " " ? 1 : 0;
        if (n)
          this.apply([this.runsOp(path, [{ text: text.slice(0, ls) + text.slice(ls + n) }])], {
            after: this.caret(path, Math.max(ls, start - n)),
          });
        return;
      }
      this.indent(e.shiftKey ? -1 : 1);
      return;
    }
    if (k === "Enter" && m && this.isCodePath(path)) {
      e.preventDefault();
      return this.insertParagraphAfter(path.block);
    }
    if (k === "ArrowUp" || k === "ArrowDown") {
      const up = k === "ArrowUp";
      if (start !== end && !e.shiftKey) return;
      if (!this.atEdgeLine(el, up)) return;
      if (e.shiftKey) {
        if (
          !("cell" in path) &&
          ((up && start === 0) || (!up && end === len) || this.atEdgeLine(el, up))
        ) {
          e.preventDefault();
          const blocks = this.doc.blocks;
          const i = this.index(path.block) + (up ? -1 : 1);
          const other = blocks[i];
          this.select({ kind: "blocks", anchor: path.block, focus: other ? other.id : path.block });
        }
        return;
      }
      if ("cell" in path) {
        const b = this.block(path.block);
        const r = path.cell[0] + (up ? -1 : 1);
        if (b?.type === "table" && r >= 0 && r < b.rows.length) {
          e.preventDefault();
          return this.select(
            this.caret(
              { block: path.block, cell: [r, path.cell[1]] },
              up ? textLength(b.rows[r]![path.cell[1]]!) : 0,
            ),
          );
        }
      }
      e.preventDefault();
      return this.moveVertical(el, up);
    }
    if (
      (k === "ArrowLeft" && start === 0 && end === 0) ||
      (k === "ArrowRight" && start === len && end === len)
    ) {
      if (e.shiftKey || e.altKey || m) return;
      const all = allContainers(this.root!);
      const i = all.indexOf(el);
      const other = all[i + (k === "ArrowLeft" ? -1 : 1)];
      if (other) {
        e.preventDefault();
        const p = parsePathKey(other.getAttribute(PATH_ATTR)!);
        this.select(this.caret(p, k === "ArrowLeft" ? textLength(this.runs(p)) : 0));
      }
    }
  }

  /** True when the caret is on the first (up) or last (down) visual line of the container. */
  private atEdgeLine(el: HTMLElement, up: boolean): boolean {
    const s = el.ownerDocument.getSelection();
    if (!s || !s.rangeCount) return true;
    const box = el.getBoundingClientRect();
    if (!box.height) return true; // no layout (tests): treat as one line
    const r = s.getRangeAt(0).cloneRange();
    r.collapse(!up ? false : true);
    const rects = r.getClientRects();
    const caret = rects.length ? rects[rects.length - 1]! : null;
    if (!caret) return true;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    return up ? caret.top - box.top < line * 0.75 : box.bottom - caret.bottom < line * 0.75;
  }

  /** Moves the caret to the container above or below, keeping its x position. */
  private moveVertical(el: HTMLElement, up: boolean): void {
    const all = allContainers(this.root!);
    const i = all.indexOf(el);
    let target = all[i + (up ? -1 : 1)];
    // Skip the other cells of the same table row.
    const cell = el.getAttribute(PATH_ATTR)!.includes(":c:");
    if (cell) {
      const table = el.closest("table");
      while (target && target.closest("table") === table)
        target = all[all.indexOf(target) + (up ? -1 : 1)];
    }
    const blocks = this.doc.blocks;
    const here = this.index(parsePathKey(el.getAttribute(PATH_ATTR)!).block);
    // A divider or image between: select it as a block.
    const neighbour = blocks[here + (up ? -1 : 1)];
    if (
      neighbour &&
      (neighbour.type === "divider" || neighbour.type === "image") &&
      (!target ||
        parsePathKey(target.getAttribute(PATH_ATTR)!).block !== neighbour.id ||
        neighbour.type === "divider")
    )
      return this.select({ kind: "blocks", anchor: neighbour.id, focus: neighbour.id });
    if (!target) {
      const p = parsePathKey(el.getAttribute(PATH_ATTR)!);
      this.select(this.caret(p, up ? 0 : textLength(this.runs(p))));
      return;
    }
    const p = parsePathKey(target.getAttribute(PATH_ATTR)!);
    const s = el.ownerDocument.getSelection();
    const caretRect = s && s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null;
    const box = target.getBoundingClientRect();
    if (caretRect && box.height) {
      const y = up ? box.bottom - 4 : box.top + 4;
      const pos = caretFromPoint(el.ownerDocument, caretRect.left, y);
      if (pos && target.contains(pos.node)) {
        const at = offsetOf(target, pos.node, pos.offset);
        return this.select(this.caret(p, at));
      }
    }
    this.select(this.caret(p, up ? textLength(this.runs(p)) : 0));
  }

  private blockKeys(e: KeyboardEvent): void {
    const s = this.ui.sel;
    if (s?.kind !== "blocks") return;
    const k = e.key;
    const m = mod(e);
    const ids = this.selectedIds(s);
    if (m && k.toLowerCase() === "a") {
      e.preventDefault();
      return this.selectAllBlocks();
    }
    if (m && ["b", "i", "e"].includes(k.toLowerCase())) {
      e.preventDefault();
      return this.toggleMark(
        k.toLowerCase() === "b" ? "bold" : k.toLowerCase() === "i" ? "italic" : "code",
      );
    }
    if (m) return;
    switch (k) {
      case "ArrowUp":
      case "ArrowDown":
        e.preventDefault();
        return this.moveBlockSel(k === "ArrowUp" ? -1 : 1, e.shiftKey);
      case "Escape":
        e.preventDefault();
        return this.set({ sel: null });
      case "Enter": {
        e.preventDefault();
        const b = this.block(s.focus);
        if (b?.type === "image" || b?.type === "divider") return this.insertParagraphAfter(s.focus);
        return this.editBlock(s.focus);
      }
      case "Backspace":
      case "Delete":
        e.preventDefault();
        if (!this.readOnly) this.deleteBlocks(ids);
        return;
      case "Tab":
        e.preventDefault();
        this.indent(e.shiftKey ? -1 : 1);
        return;
    }
    if (k.length === 1 && !e.altKey && !this.readOnly) {
      // Typing replaces the selected blocks with a paragraph.
      e.preventDefault();
      this.replaceBlocksWith(ids, [{ id: "", type: "paragraph", runs: [{ text: k }] }]);
    }
  }

  // ---------------------------------------------------------------- mouse

  onMouseDown(e: MouseEvent): void {
    const root = this.root;
    if (!root || e.button !== 0) return;
    const target = e.target as HTMLElement;
    const blockEl = target.closest("[data-block-id]");
    const id = blockEl?.getAttribute("data-block-id") ?? null;
    if (target.closest(".dc-gutter")) return; // handled by the gutter buttons
    if (e.shiftKey && id) {
      const s = this.ui.sel;
      const from = s?.kind === "blocks" ? s.anchor : s?.kind === "text" ? s.path.block : null;
      if (from && from !== id) {
        e.preventDefault();
        return this.select({ kind: "blocks", anchor: from, focus: id });
      }
    }
    if (id && !containerOf(target, root)) {
      const b = this.block(id);
      if (b?.type === "divider" || (b?.type === "image" && target.tagName === "IMG")) {
        e.preventDefault();
        return this.select({ kind: "blocks", anchor: id, focus: id });
      }
    }
    if (!id && !this.readOnly && target.classList.contains("dc-blocks-end")) {
      e.preventDefault();
      return this.focusEnd();
    }
    if (this.ui.sel?.kind === "blocks" && id) this.set({ sel: null });
    this.dragFrom = id;
    const doc = root.ownerDocument;
    const move = (ev: MouseEvent) => {
      if (!this.dragFrom || !(ev.buttons & 1)) return;
      const under = doc.elementFromPoint?.(ev.clientX, ev.clientY)?.closest("[data-block-id]");
      const over = under?.getAttribute("data-block-id");
      if (over && over !== this.dragFrom && root.contains(under!)) {
        // Dragging across blocks selects whole blocks (one editable per block).
        doc.getSelection()?.removeAllRanges();
        root.classList.add("dc-dragging");
        const s = this.ui.sel;
        if (s?.kind !== "blocks" || s.focus !== over || s.anchor !== this.dragFrom)
          this.select({ kind: "blocks", anchor: this.dragFrom, focus: over });
      }
    };
    const up = () => {
      this.dragFrom = null;
      root.classList.remove("dc-dragging");
      doc.removeEventListener("mousemove", move);
      doc.removeEventListener("mouseup", up);
    };
    doc.addEventListener("mousemove", move);
    doc.addEventListener("mouseup", up);
  }

  /** Clicking below the last block: caret into a trailing empty paragraph (made if needed). */
  focusEnd(): void {
    const last = this.doc.blocks.at(-1);
    if (last?.type === "paragraph" && !last.runs.length)
      return this.select(this.caret({ block: last.id }, 0));
    this.apply([{ op: "insert", blocks: [{ type: "paragraph", text: "" }] }], {
      after: (ins) => this.caret({ block: ins[0]! }, 0),
    });
  }

  // ---------------------------------------------------------------- drag and drop

  dragStart(e: DragEvent, id: string): void {
    const s = this.ui.sel;
    const ids =
      s?.kind === "blocks" && this.selectedIds(s).includes(id) ? this.selectedIds(s) : [id];
    e.dataTransfer?.setData("application/x-redoc-blocks", JSON.stringify(ids));
    e.dataTransfer?.setData("text/plain", blocksToMarkdown(ids.map((i) => this.block(i)!)));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    if (!(s?.kind === "blocks" && ids.length > 1))
      this.select({ kind: "blocks", anchor: id, focus: id });
  }

  dragOver(e: DragEvent): void {
    if (this.readOnly) return;
    const types = e.dataTransfer?.types ?? [];
    const files = Array.from(types).includes("Files");
    if (!Array.from(types).includes("application/x-redoc-blocks") && !files) return;
    e.preventDefault();
    const el = (e.target as HTMLElement).closest?.("[data-block-id]");
    if (!el) return;
    const r = el.getBoundingClientRect();
    const side = e.clientY < r.top + r.height / 2 ? "before" : "after";
    const id = el.getAttribute("data-block-id")!;
    if (this.ui.drop?.id !== id || this.ui.drop.side !== side) this.set({ drop: { id, side } });
  }

  drop(e: DragEvent): void {
    const drop = this.ui.drop;
    this.set({ drop: null });
    if (!drop || this.readOnly) return;
    e.preventDefault();
    const raw = e.dataTransfer?.getData("application/x-redoc-blocks");
    if (raw) {
      const ids = JSON.parse(raw) as string[];
      if (ids.includes(drop.id)) return;
      this.apply(
        [{ op: "move", from: ids[0]!, to: ids[ids.length - 1]!, [drop.side]: drop.id } as Op],
        {
          after: { kind: "blocks", anchor: ids[0]!, focus: ids[ids.length - 1]! },
        },
      );
      return;
    }
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
      f.type.startsWith("image/"),
    );
    for (const f of files)
      void readDataUrl(f).then((src) => {
        this.apply([
          {
            op: "insert",
            [drop.side]: drop.id,
            blocks: [{ type: "image", src, alt: f.name.replace(/\.[^.]+$/, "") }],
          } as Op,
        ]);
      });
  }

  // ---------------------------------------------------------------- find

  openFind(replace: boolean): void {
    const s = this.textSel();
    let query = this.ui.find?.query ?? "";
    if (s && s.anchor !== s.focus) {
      const { path, start, end } = this.range(s);
      const t = plainText(this.runs(path)).slice(start, end);
      if (t && !t.includes("\n")) query = t;
    }
    this.set({
      find: {
        replace: replace || (this.ui.find?.replace ?? false),
        query,
        matchCase: this.ui.find?.matchCase ?? false,
        matches: [],
        current: 0,
      },
    });
    this.refreshFind(true);
  }

  closeFind(): void {
    const f = this.ui.find;
    this.set({ find: null });
    clearHighlights();
    const m = f?.matches[f.current];
    if (m) this.select({ kind: "text", path: m.path, anchor: m.start, focus: m.end });
  }

  setFind(patch: Partial<Pick<FindState, "query" | "matchCase" | "replace">>): void {
    if (!this.ui.find) return;
    this.set({ find: { ...this.ui.find, ...patch } });
    this.refreshFind(true);
  }

  /** Recomputes matches; `reset` jumps to the first match at or after the selection. */
  refreshFind(reset: boolean): void {
    const f = this.ui.find;
    if (!f) return;
    const matches: FindMatch[] = [];
    if (f.query)
      for (const b of this.doc.blocks)
        for (const p of textPaths(b))
          for (const [start, end] of findAll(plainText(p.runs), f.query, f.matchCase))
            matches.push({ path: p.path, start, end });
    let current = reset ? 0 : Math.min(f.current, Math.max(0, matches.length - 1));
    if (reset) {
      const s = this.ui.sel;
      const at = s ? this.index(s.kind === "text" ? s.path.block : s.anchor) : 0;
      const i = matches.findIndex((m) => this.index(m.path.block) >= at);
      current = i < 0 ? 0 : i;
    }
    this.set({ find: { ...f, matches, current } });
    this.paintFind();
  }

  findStep(delta: 1 | -1): void {
    const f = this.ui.find;
    if (!f || !f.matches.length) return;
    this.set({
      find: { ...f, current: (f.current + delta + f.matches.length) % f.matches.length },
    });
    this.paintFind(true);
  }

  replaceCurrent(replacement: string): void {
    const f = this.ui.find;
    const m = f?.matches[f.current];
    if (!f || !m) return;
    const runs = this.runs(m.path);
    const marks = marksOf(sliceRuns(runs, m.start, m.start + 1)[0] ?? {});
    this.apply([this.runsOp(m.path, replaceRange(runs, m.start, m.end, replacement, marks))]);
    this.refreshFind(false);
  }

  replaceAll(replacement: string): void {
    const f = this.ui.find;
    if (!f || !f.matches.length || !f.query) return;
    this.apply([
      { op: "replaceText", find: f.query, replace: replacement, all: true, matchCase: f.matchCase },
    ]);
    this.refreshFind(false);
  }

  /** Highlights matches with the CSS Custom Highlight API (no DOM changes), where available. */
  paintFind(scroll = false): void {
    const f = this.ui.find;
    const root = this.root;
    if (!f || !root) return;
    const current = f.matches[f.current];
    if (scroll && current) this.container(current.path)?.scrollIntoView?.({ block: "nearest" });
    const api = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
    const HighlightCtor = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!api || !HighlightCtor) return;
    const all: Range[] = [];
    let cur: Range | undefined;
    for (const m of f.matches) {
      const el = this.container(m.path);
      if (!el) continue;
      try {
        const r = rangeIn(el, m.start, m.end);
        if (m === current) cur = r;
        else all.push(r);
      } catch {
        /* container changed under us; the next refresh repaints */
      }
    }
    api.set("dc-find", new HighlightCtor(...all));
    api.set("dc-find-current", new HighlightCtor(...(cur ? [cur] : [])));
  }
}

function clearHighlights(): void {
  const api = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  api?.delete("dc-find");
  api?.delete("dc-find-current");
}

/** A block as a spec for insert ops (keeps runs; drops the id, the document assigns one). */
export function toSpec(b: Block): BlockSpec {
  const { id: _id, ...rest } = b as Block & Record<string, unknown>;
  const spec = { ...rest } as unknown as BlockSpec & { caption?: unknown };
  if (b.type === "image" && b.caption) {
    delete spec.caption;
    spec.captionRuns = b.caption;
  }
  if (b.type === "image" && !/^(https?:\/\/|data:image\/)/i.test(b.src))
    return { type: "paragraph", text: b.alt ?? "" };
  return spec;
}

function clampSel(doc: Doc, s: TextSel): TextSel {
  const b = doc.getBlock(s.path.block);
  const len = b ? textLength(runsAt(b, s.path) ?? []) : 0;
  return { ...s, anchor: Math.min(s.anchor, len), focus: Math.min(s.focus, len) };
}

const zeroRect = (): Rect => ({ top: 0, left: 0, bottom: 0, right: 0 });

function cssEscape(s: string): string {
  return s.replace(/["\\]/g, "\\$&");
}

function caretFromPoint(
  doc: Document,
  x: number,
  y: number,
): { node: Node; offset: number } | null {
  const d = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  }
  return null;
}

export function readDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
