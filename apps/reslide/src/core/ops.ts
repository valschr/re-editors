// Operations: types, shape validation, and the executor. Every change to a
// deck, from an agent or from the UI, is one of these. The executor changes
// state only through the primitives in history.ts, which record how to reverse
// each change (failed batches roll back; undo replays the log backwards).

import { replaceSlide, setDeckProps, spliceSlides, type Tx } from "./history.ts";
import { emptyPlaceholder, LAYOUTS, layoutRoles } from "./layouts.ts";
import { parseParagraphs } from "./markdown.ts";
import {
  type Align,
  CANVAS,
  COLOR_KEYS,
  type Element,
  ELEMENT_TYPES,
  type ElementType,
  HEX_COLOR,
  isColor,
  LAYOUT_NAMES,
  type LayoutName,
  MARK_NAMES,
  type Paragraph,
  type PlaceholderRole,
  ROLES,
  SHAPE_KINDS,
  type ShapeKind,
  type Slide,
  TEXT_SIZES,
  type TextSize,
  type TextStyle,
  THEME_NAMES,
  type ThemeName,
  type ThemeOverrides,
  type VAlign,
} from "./model.ts";
import { closest } from "./suggest.ts";
import { normalize } from "./text.ts";

// ------------------------------------------------------------------ types

/** A slide: its id ("intro") or its 1-based position (3). */
export type SlideRef = string | number;

/** Style fields; `null` clears one back to the default. */
export interface StyleInput {
  size?: TextSize | null;
  align?: Align | null;
  valign?: VAlign | null;
  color?: string | null;
}

/** A table cell: Markdown (one line per paragraph) or paragraphs (used by the UI). */
export type CellInput = string | Paragraph[];

/** Fields that set an element's content and look; each applies to some types only. */
export interface ElementFields {
  /** text, shape, table. */
  style?: StyleInput;
  /** image: data: or http(s) URL. */
  src?: string;
  /** image. */
  alt?: string;
  /** image: "cover" (default) or "contain". */
  fit?: "cover" | "contain";
  /** shape (addElement only). */
  shape?: ShapeKind;
  /** shape: theme colour key, #rrggbb or "none"; null resets. */
  fill?: string | null;
  stroke?: string | null;
  /** text, shape (addElement only; later use setText): Markdown. */
  text?: string;
  /** text, shape (addElement only): paragraphs instead of `text` (used by the UI). */
  paragraphs?: Paragraph[];
  /** table: rows of cells. */
  cells?: CellInput[][];
  /** table: first row is a header (default true). */
  header?: boolean;
}

export type ZMove = "front" | "back" | "forward" | "backward";

export type Op =
  | {
      op: "addSlide";
      id?: string;
      layout: LayoutName;
      /** 1-based position of the new slide (default: at the end). */
      index?: number;
      /** Placeholder role -> Markdown (image: its URL). */
      content?: Partial<Record<PlaceholderRole, string>>;
    }
  | { op: "deleteSlide"; slide: SlideRef }
  | { op: "moveSlide"; slide: SlideRef; index: number }
  | { op: "duplicateSlide"; slide: SlideRef; id?: string; index?: number }
  | { op: "setLayout"; slide: SlideRef; layout: LayoutName }
  | { op: "setText"; slide: SlideRef; element: string; text?: string; paragraphs?: Paragraph[] }
  | ({
      op: "addElement";
      slide: SlideRef;
      type: ElementType;
      id?: string;
      x: number;
      y: number;
      w: number;
      h: number;
    } & ElementFields)
  | ({
      op: "updateElement";
      slide: SlideRef;
      element: string;
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      z?: ZMove;
    } & Omit<ElementFields, "shape" | "text" | "paragraphs">)
  | { op: "deleteElement"; slide: SlideRef; element: string }
  | { op: "setNotes"; slide: SlideRef; text?: string; paragraphs?: Paragraph[] }
  | { op: "setBackground"; slide: SlideRef; color: string | null }
  | { op: "setTheme"; theme: ThemeName; overrides?: ThemeOverrides | null }
  | { op: "setTitle"; title: string }
  | { op: "hideSlide"; slide: SlideRef; hidden: boolean };

export type OpName = Op["op"];

export interface ApplyError {
  /** Index of the op in the batch; -1 when not tied to one op. */
  index: number;
  op: unknown;
  code: string;
  message: string;
}

/** A failure while executing an op; becomes an ApplyError. */
export class OpFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** Hard limits that keep a deck usable (and an agent loop from running away). */
export const LIMITS = { slides: 1000, elementsPerSlide: 500, textChars: 100_000, coord: 20_000 };

// ------------------------------------------------------------------ shape validation

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const list = (xs: readonly unknown[]) => xs.map((x) => JSON.stringify(x)).join(", ");

/** A message, or "" when the value is fine. */
type Check = (v: unknown) => string;

const oneOf =
  (xs: readonly string[]): Check =>
  (v) => {
    if (typeof v === "string" && xs.includes(v)) return "";
    const hint = typeof v === "string" ? closest(v, xs) : undefined;
    return `must be one of ${list(xs)}${hint ? ` (did you mean "${hint}"?)` : ""}`;
  };

const ID_HINT =
  'use a lowercase letter, then letters, digits or "-" (max 32), like "intro" or "q3-chart"';
const idCheck: Check = (v) => (typeof v === "string" && ID_PATTERN.test(v) ? "" : ID_HINT);
const slideCheck: Check = (v) =>
  (typeof v === "string" && v.length > 0) || (isInt(v) && v >= 1)
    ? ""
    : 'must be a slide id ("intro") or a 1-based position (3)';
const str: Check = (v) =>
  typeof v !== "string"
    ? "must be a string"
    : v.length > LIMITS.textChars
      ? `is too long (${v.length} characters; at most ${LIMITS.textChars})`
      : "";
const nonEmpty: Check = (v) => (typeof v === "string" && v ? "" : "must be a non-empty string");
const bool: Check = (v) => (typeof v === "boolean" ? "" : "must be true or false");
const coord: Check = (v) =>
  isNum(v) && Math.abs(v) <= LIMITS.coord
    ? ""
    : `must be a number of px on the ${CANVAS.w}×${CANVAS.h} canvas`;
const size: Check = (v) =>
  isNum(v) && v >= 0 && v <= LIMITS.coord ? "" : "must be a number of px, 0 or more";
const position: Check = (v) => (isInt(v) && v >= 1 ? "" : "must be a 1-based position (1, 2, ...)");
const colorCheck = (allowNone: boolean, allowNull: boolean): Check => {
  const keys = [...COLOR_KEYS, ...(allowNone ? ["none"] : [])];
  return (v) =>
    (allowNull && v === null) || isColor(v) || (allowNone && v === "none")
      ? ""
      : `must be a theme colour (${keys.join(", ")}) or #rrggbb${allowNull ? ", or null to reset" : ""}`;
};
const srcCheck: Check = (v) =>
  typeof v === "string" && /^(data:image\/[a-z0-9.+-]+[;,]|https?:\/\/)/i.test(v)
    ? ""
    : 'must be a data:image/... URL or an http(s) URL, like "https://example.com/chart.png"';

function paragraphsCheck(v: unknown): string {
  if (!Array.isArray(v)) return "must be an array of paragraphs";
  for (const p of v) {
    if (!isObj(p) || !Array.isArray(p.runs))
      return 'each paragraph must look like {"runs":[{"text":"Hi"}]}';
    if (p.list !== undefined && p.list !== "bullet" && p.list !== "number")
      return 'paragraph list must be "bullet" or "number"';
    if (p.level !== undefined && !(isInt(p.level) && p.level >= 0 && p.level <= 3))
      return "paragraph level must be 0-3";
    for (const k of Object.keys(p))
      if (!["runs", "list", "level"].includes(k)) return `paragraph has unknown field "${k}"`;
    for (const r of p.runs as unknown[]) {
      if (!isObj(r) || typeof r.text !== "string")
        return 'each run must look like {"text":"Hi","bold":true}';
      for (const k of Object.keys(r))
        if (k !== "text" && !(MARK_NAMES as readonly string[]).includes(k))
          return `run has unknown field "${k}"`;
    }
  }
  return "";
}

function styleCheck(v: unknown): string {
  if (!isObj(v)) return 'must be an object like {"size":"lg","align":"center"}';
  const checks: Record<string, Check> = {
    size: (x) => (x === null ? "" : oneOf(TEXT_SIZES)(x)),
    align: (x) => (x === null ? "" : oneOf(["left", "center", "right"])(x)),
    valign: (x) => (x === null ? "" : oneOf(["top", "middle", "bottom"])(x)),
    color: colorCheck(false, true),
  };
  for (const [k, x] of Object.entries(v)) {
    const c = checks[k];
    if (!c) return `has unknown field "${k}". Fields: size, align, valign, color`;
    const m = c(x);
    if (m) return `.${k} ${m}`;
  }
  return "";
}

function cellsCheck(v: unknown): string {
  if (!Array.isArray(v) || !v.length || !v.every((r) => Array.isArray(r) && r.length))
    return 'must be rows of cells, like [["Region","Sales"],["North","**12**"]]';
  const cols = (v[0] as unknown[]).length;
  if (v.length > 50 || cols > 20) return "is too large (at most 50 rows and 20 columns)";
  for (const row of v as unknown[][]) {
    if (row.length !== cols) return `rows must all have ${cols} cells`;
    for (const c of row)
      if (typeof c !== "string" && paragraphsCheck(c)) return "cells must be Markdown strings";
  }
  return "";
}

function contentCheck(v: unknown): string {
  if (!isObj(v))
    return 'must map placeholder roles to Markdown, like {"title":"Q3","body":"- Up 12%"}';
  for (const [k, x] of Object.entries(v)) {
    if (!(ROLES as readonly string[]).includes(k)) {
      const hint = closest(k, ROLES);
      return `has unknown role "${k}"${hint ? ` (did you mean "${hint}"?)` : ""}. Roles: ${ROLES.join(", ")}`;
    }
    if (typeof x !== "string") return `.${k} must be a string`;
  }
  return "";
}

function overridesCheck(v: unknown): string {
  if (v === null) return "";
  if (!isObj(v)) return 'must be an object like {"accent":"#e11d48"}';
  for (const [k, x] of Object.entries(v)) {
    if (!(COLOR_KEYS as readonly string[]).includes(k))
      return `has unknown colour "${k}". Colours: ${COLOR_KEYS.join(", ")}`;
    if (typeof x !== "string" || !HEX_COLOR.test(x)) return `.${k} must be #rrggbb`;
  }
  return "";
}

const ELEMENT_FIELD_CHECKS: Record<keyof ElementFields, Check> = {
  style: styleCheck,
  src: srcCheck,
  alt: str,
  fit: oneOf(["cover", "contain"]),
  shape: oneOf(SHAPE_KINDS),
  fill: colorCheck(true, true),
  stroke: colorCheck(true, true),
  text: str,
  paragraphs: paragraphsCheck,
  cells: cellsCheck,
  header: bool,
};

/** Which element types each field applies to. */
const APPLIES: Record<keyof ElementFields, readonly ElementType[]> = {
  style: ["text", "shape", "table"],
  src: ["image"],
  alt: ["image"],
  fit: ["image"],
  shape: ["shape"],
  fill: ["shape"],
  stroke: ["shape"],
  text: ["text", "shape"],
  paragraphs: ["text", "shape"],
  cells: ["table"],
  header: ["table"],
};

const BOX_CHECKS = { x: coord, y: coord, w: size, h: size };

interface OpSpec {
  required: Record<string, Check>;
  optional: Record<string, Check>;
}

const SPECS: Record<OpName, OpSpec> = {
  addSlide: {
    required: { layout: oneOf(LAYOUT_NAMES) },
    optional: { id: idCheck, index: position, content: contentCheck },
  },
  deleteSlide: { required: { slide: slideCheck }, optional: {} },
  moveSlide: { required: { slide: slideCheck, index: position }, optional: {} },
  duplicateSlide: { required: { slide: slideCheck }, optional: { id: idCheck, index: position } },
  setLayout: { required: { slide: slideCheck, layout: oneOf(LAYOUT_NAMES) }, optional: {} },
  setText: {
    required: { slide: slideCheck, element: nonEmpty },
    optional: { text: str, paragraphs: paragraphsCheck },
  },
  addElement: {
    required: { slide: slideCheck, type: oneOf(ELEMENT_TYPES), ...BOX_CHECKS },
    optional: { id: idCheck, ...ELEMENT_FIELD_CHECKS },
  },
  updateElement: {
    required: { slide: slideCheck, element: nonEmpty },
    optional: {
      ...BOX_CHECKS,
      z: oneOf(["front", "back", "forward", "backward"]),
      style: styleCheck,
      src: srcCheck,
      alt: str,
      fit: ELEMENT_FIELD_CHECKS.fit,
      fill: ELEMENT_FIELD_CHECKS.fill,
      stroke: ELEMENT_FIELD_CHECKS.stroke,
      cells: cellsCheck,
      header: bool,
    },
  },
  deleteElement: { required: { slide: slideCheck, element: nonEmpty }, optional: {} },
  setNotes: {
    required: { slide: slideCheck },
    optional: { text: str, paragraphs: paragraphsCheck },
  },
  setBackground: { required: { slide: slideCheck, color: colorCheck(false, true) }, optional: {} },
  setTheme: { required: { theme: oneOf(THEME_NAMES) }, optional: { overrides: overridesCheck } },
  setTitle: { required: { title: str }, optional: {} },
  hideSlide: { required: { slide: slideCheck, hidden: bool }, optional: {} },
};

export const OP_NAMES = Object.keys(SPECS) as OpName[];

/** Shape problems of one op, as messages without the ops[i] prefix. */
function checkShape(op: unknown): [code: string, message: string][] {
  if (!isObj(op))
    return [["invalid_op", 'each op must be an object like {"op":"setTitle","title":"Q3"}']];
  const name = op.op;
  if (typeof name !== "string" || !(name in SPECS)) {
    const hint = typeof name === "string" ? closest(name, OP_NAMES) : undefined;
    return [
      [
        "unknown_op",
        `unknown op ${JSON.stringify(name)}${hint ? ` (did you mean "${hint}"?)` : ""}. Ops: ${OP_NAMES.join(", ")}`,
      ],
    ];
  }
  const spec = SPECS[name as OpName];
  const errs: [string, string][] = [];
  const all = { ...spec.required, ...spec.optional };
  for (const k of Object.keys(op)) {
    if (k === "op") continue;
    if (!(k in all)) {
      const hint = closest(k, Object.keys(all));
      errs.push([
        "unknown_field",
        `${name}: unknown field "${k}"${hint ? ` (did you mean "${hint}"?)` : ""}. Fields: ${Object.keys(all).join(", ")}`,
      ]);
    }
  }
  for (const k of Object.keys(spec.required))
    if (op[k] === undefined) errs.push(["missing_field", `${name}: "${k}" is required`]);
  for (const [k, c] of Object.entries(all)) {
    if (op[k] === undefined) continue;
    const m = c(op[k]);
    if (m) errs.push(["invalid_field", `${name}.${k} ${m}`]);
  }
  if (errs.length) return errs;
  // Cross-field rules that need no deck.
  if (
    (name === "setText" || name === "setNotes") &&
    (op.text === undefined) === (op.paragraphs === undefined)
  )
    errs.push(["missing_field", `${name}: give "text" (Markdown) or "paragraphs", not both`]);
  if (name === "addElement") {
    const type = op.type as ElementType;
    for (const k of Object.keys(ELEMENT_FIELD_CHECKS) as (keyof ElementFields)[])
      if (op[k] !== undefined && !APPLIES[k].includes(type))
        errs.push([
          "not_applicable",
          `addElement: "${k}" does not apply to ${type} elements (${APPLIES[k].join(", ")} only)`,
        ]);
    if (op.text !== undefined && op.paragraphs !== undefined)
      errs.push(["invalid_field", 'addElement: give "text" or "paragraphs", not both']);
    if (type === "image" && op.src === undefined)
      errs.push(["missing_field", 'addElement: an image needs "src"']);
    if (type === "shape" && op.shape === undefined)
      errs.push(["missing_field", `addElement: a shape needs "shape" (${SHAPE_KINDS.join(", ")})`]);
    if (type === "table" && op.cells === undefined)
      errs.push([
        "missing_field",
        'addElement: a table needs "cells", like [["Region","Sales"],["North","12"]]',
      ]);
  }
  if (name === "addSlide" && isObj(op.content)) {
    const roles = layoutRoles(op.layout as LayoutName);
    for (const k of Object.keys(op.content))
      if (!(roles as string[]).includes(k))
        errs.push([
          "invalid_field",
          `addSlide.content: layout "${String(op.layout)}" has no "${k}" placeholder. Placeholders: ${roles.join(", ") || "(none)"}`,
        ]);
    const img = op.content.image;
    if (typeof img === "string" && img && srcCheck(img))
      errs.push(["invalid_field", `addSlide.content.image ${srcCheck(img)}`]);
  }
  return errs;
}

/** Validates the shape of every op (no deck needed). Empty when all are well-formed. */
export function validateOps(ops: readonly unknown[]): ApplyError[] {
  const errors: ApplyError[] = [];
  ops.forEach((op, index) => {
    for (const [code, message] of checkShape(op))
      errors.push({ index, op, code, message: `ops[${index}]: ${message}` });
  });
  return errors;
}

// ------------------------------------------------------------------ helpers

function slideIndex(tx: Tx, ref: SlideRef): number {
  const slides = tx.state.slides;
  if (typeof ref === "number") {
    if (ref <= slides.length) return ref - 1;
    throw new OpFailure(
      "unknown_slide",
      `slide ${ref} does not exist; the deck has ${slides.length} slide${slides.length === 1 ? "" : "s"}`,
    );
  }
  const i = slides.findIndex((s) => s.id === ref);
  if (i >= 0) return i;
  const ids = slides.map((s) => s.id);
  const hint = closest(ref, ids);
  const shown =
    ids.length > 20 ? `${ids.slice(0, 20).join(", ")}, ... (${ids.length})` : ids.join(", ");
  throw new OpFailure(
    "unknown_slide",
    `unknown slide "${ref}"${hint ? ` (did you mean "${hint}"?)` : ""}. Slides: ${shown || "(none)"}`,
  );
}

function slideName(slide: Slide): string {
  return `"${slide.id}"`;
}

function elementIndex(slide: Slide, id: string): number {
  const i = slide.elements.findIndex((e) => e.id === id);
  if (i >= 0) return i;
  const ids = slide.elements.map((e) => e.id);
  const hint = closest(id, ids);
  throw new OpFailure(
    "unknown_element",
    `unknown element "${id}" on slide ${slideName(slide)}${hint ? ` (did you mean "${hint}"?)` : ""}. Elements: ${ids.join(", ") || "(none)"}`,
  );
}

/** Ids in use per batch, built once and kept up to date as ops add ids (see executeOp). */
const idCache = new WeakMap<Tx, Set<string>>();

/** Every id in use: slide ids and non-placeholder element ids. */
function usedIds(tx: Tx): Set<string> {
  let ids = idCache.get(tx);
  if (ids) return ids;
  ids = new Set<string>();
  for (const s of tx.state.slides) {
    ids.add(s.id);
    for (const e of s.elements) if (!e.placeholder) ids.add(e.id);
  }
  idCache.set(tx, ids);
  return ids;
}

function generateId(tx: Tx, prefix: "s" | "e", used: Set<string>): string {
  for (;;) {
    const id = `${prefix}${tx.state.nextId++}`;
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

function claimSlideId(tx: Tx, id: string | undefined): string {
  const used = new Set(tx.state.slides.map((s) => s.id));
  if (id === undefined) return generateId(tx, "s", usedIds(tx));
  if (used.has(id)) throw new OpFailure("duplicate_id", `a slide with id "${id}" already exists`);
  usedIds(tx).add(id);
  return id;
}

function claimElementId(tx: Tx, id: string | undefined): string {
  const used = usedIds(tx);
  if (id === undefined) return generateId(tx, "e", used);
  if ((ROLES as readonly string[]).includes(id))
    throw new OpFailure(
      "duplicate_id",
      `"${id}" is a placeholder role and cannot be an element id; pick another, like "${id}-2"`,
    );
  if (used.has(id))
    throw new OpFailure(
      "duplicate_id",
      `id "${id}" is already used in the deck (ids are unique per deck)`,
    );
  used.add(id);
  return id;
}

const md = (text: string) => parseParagraphs(text);

/** Paragraphs in normal form (empty runs dropped, adjacent equal marks merged). */
export const cleanParagraphs = (ps: readonly Paragraph[]): Paragraph[] =>
  ps.map((p) => {
    const out: Paragraph = { runs: normalize(p.runs) };
    if (p.list) {
      out.list = p.list;
      if (p.level) out.level = p.level;
    }
    return out;
  });

const textOf = (o: { text?: string; paragraphs?: Paragraph[] }): Paragraph[] | undefined =>
  o.paragraphs !== undefined
    ? cleanParagraphs(o.paragraphs)
    : o.text !== undefined
      ? md(o.text)
      : undefined;

const cellOf = (c: CellInput): Paragraph[] => (typeof c === "string" ? md(c) : cleanParagraphs(c));

function mergeStyle(style: TextStyle | undefined, input: StyleInput): TextStyle {
  const out: Record<string, unknown> = { ...style };
  for (const [k, v] of Object.entries(input)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as TextStyle;
}

function checkBox(el: { type: string; w: number; h: number; shape?: string }, where: string): void {
  const line = el.type === "shape" && el.shape === "line";
  if (!line && (el.w < 1 || el.h < 1))
    throw new OpFailure(
      "invalid_field",
      `${where}: w and h must be at least 1 px (only lines may be 0 thick)`,
    );
}

function fieldsApply(el: Element, op: Record<string, unknown>): void {
  for (const k of Object.keys(APPLIES) as (keyof ElementFields)[])
    if (op[k] !== undefined && !APPLIES[k].includes(el.type))
      throw new OpFailure(
        "not_applicable",
        `"${k}" does not apply to ${el.type} element "${el.id}" (${APPLIES[k].join(", ")} only)`,
      );
}

function newElement(id: string, op: Extract<Op, { op: "addElement" }>): Element {
  const box = { x: op.x, y: op.y, w: op.w, h: op.h };
  switch (op.type) {
    case "text":
      return {
        id,
        type: "text",
        ...box,
        paragraphs: textOf(op) ?? [],
        style: op.style ? mergeStyle(undefined, op.style) : {},
      };
    case "image":
      return {
        id,
        type: "image",
        ...box,
        src: op.src!,
        ...(op.alt !== undefined && { alt: op.alt }),
        fit: op.fit ?? "cover",
      };
    case "shape": {
      const text = textOf(op);
      return {
        id,
        type: "shape",
        ...box,
        shape: op.shape!,
        ...(op.fill != null && { fill: op.fill }),
        ...(op.stroke != null && { stroke: op.stroke }),
        ...(text && text.length && { text }),
        ...(op.style && { style: mergeStyle(undefined, op.style) }),
      };
    }
    case "table":
      return {
        id,
        type: "table",
        ...box,
        cells: op.cells!.map((row) => row.map(cellOf)),
        ...(op.header === false && { header: false }),
        ...(op.style && { style: mergeStyle(undefined, op.style) }),
      };
  }
}

function updatedElement(el: Element, op: Extract<Op, { op: "updateElement" }>): Element {
  fieldsApply(el, op as unknown as Record<string, unknown>);
  const next: Record<string, unknown> = { ...el };
  for (const k of ["x", "y", "w", "h", "src", "alt", "fit", "header"] as const)
    if (op[k] !== undefined) next[k] = op[k];
  for (const k of ["fill", "stroke"] as const)
    if (op[k] === null) delete next[k];
    else if (op[k] !== undefined) next[k] = op[k];
  if (op.style) next.style = mergeStyle((el as { style?: TextStyle }).style, op.style);
  if (op.cells) next.cells = op.cells.map((row) => row.map(cellOf));
  if (next.type === "table" && next.header === true) delete next.header;
  const out = next as unknown as Element;
  checkBox(out as Element & { shape?: string }, `element "${el.id}"`);
  return out;
}

function zMove(elements: Element[], i: number, z: ZMove): Element[] {
  const out = elements.slice();
  const [el] = out.splice(i, 1);
  const to =
    z === "front"
      ? out.length
      : z === "back"
        ? 0
        : z === "forward"
          ? Math.min(out.length, i + 1)
          : Math.max(0, i - 1);
  out.splice(to, 0, el!);
  return out;
}

/** The slide with its placeholders moved to `layout`'s boxes (see plan.md, Data model notes). */
function relayout(tx: Tx, slide: Slide, layout: LayoutName): Slide {
  const defs = LAYOUTS[layout].placeholders;
  const used = usedIds(tx);
  const elements: Element[] = [];
  const kept = new Set<string>();
  for (const el of slide.elements) {
    if (!el.placeholder) {
      elements.push(el);
      continue;
    }
    const def = defs.find((d) => d.role === el.placeholder);
    if (def) {
      kept.add(def.role);
      const moved: Element = { ...el, ...def.box };
      if (moved.type === "text" && def.style) moved.style = { ...def.style };
      elements.push(moved);
    } else if (!isEmptyContent(el)) {
      // Content of a role the new layout lacks becomes a plain element.
      const { placeholder: _drop, ...rest } = el;
      elements.push({ ...rest, id: generateId(tx, "e", used) } as Element);
    }
  }
  for (const def of defs) if (!kept.has(def.role)) elements.push(emptyPlaceholder(def));
  return { ...slide, layout, elements };
}

function isEmptyContent(el: Element): boolean {
  if (el.type === "image") return !el.src;
  if (el.type === "text") return !el.paragraphs.some((p) => p.runs.some((r) => r.text.trim()));
  return false;
}

function newSlide(
  id: string,
  layout: LayoutName,
  content: Partial<Record<PlaceholderRole, string>> | undefined,
): Slide {
  const elements = LAYOUTS[layout].placeholders.map((def) => {
    const el = emptyPlaceholder(def);
    const value = content?.[def.role];
    if (value === undefined) return el;
    if (el.type === "image") return { ...el, src: value };
    return { ...el, paragraphs: md(value) } as Element;
  });
  return { id, layout, elements };
}

function checkSlideCount(tx: Tx): void {
  if (tx.state.slides.length >= LIMITS.slides)
    throw new OpFailure("limit", `the deck already has ${LIMITS.slides} slides (the limit)`);
}

// ------------------------------------------------------------------ executor

export function executeOp(tx: Tx, op: Op): void {
  const slides = tx.state.slides;
  // Removing things frees ids: rebuild the id set on the next lookup.
  if (op.op === "deleteSlide" || op.op === "deleteElement") idCache.delete(tx);
  switch (op.op) {
    case "addSlide": {
      checkSlideCount(tx);
      const index = op.index ?? slides.length + 1;
      if (index > slides.length + 1)
        throw new OpFailure(
          "invalid_field",
          `index ${index} is past the end; use 1-${slides.length + 1}`,
        );
      const id = claimSlideId(tx, op.id);
      spliceSlides(tx, index - 1, 0, [newSlide(id, op.layout, op.content)]);
      return;
    }
    case "deleteSlide":
      spliceSlides(tx, slideIndex(tx, op.slide), 1, []);
      return;
    case "moveSlide": {
      const from = slideIndex(tx, op.slide);
      if (op.index > slides.length)
        throw new OpFailure(
          "invalid_field",
          `index ${op.index} is past the end; use 1-${slides.length}`,
        );
      const slide = slides[from]!;
      if (from === op.index - 1) return;
      spliceSlides(tx, from, 1, []);
      spliceSlides(tx, op.index - 1, 0, [slide]);
      return;
    }
    case "duplicateSlide": {
      checkSlideCount(tx);
      const from = slideIndex(tx, op.slide);
      const index = op.index ?? from + 2;
      if (index > slides.length + 1)
        throw new OpFailure(
          "invalid_field",
          `index ${index} is past the end; use 1-${slides.length + 1}`,
        );
      const src = slides[from]!;
      const id = claimSlideId(tx, op.id);
      const used = usedIds(tx);
      const copy: Slide = {
        ...src,
        id,
        elements: src.elements.map((e) =>
          e.placeholder ? e : { ...e, id: generateId(tx, "e", used) },
        ),
      };
      spliceSlides(tx, index - 1, 0, [copy]);
      return;
    }
    case "setLayout": {
      const i = slideIndex(tx, op.slide);
      const slide = slides[i]!;
      if (slide.layout === op.layout) return;
      replaceSlide(tx, i, relayout(tx, slide, op.layout));
      return;
    }
    case "setText": {
      const i = slideIndex(tx, op.slide);
      const slide = slides[i]!;
      const e = elementIndex(slide, op.element);
      const el = slide.elements[e]!;
      const ps = textOf(op)!;
      let next: Element;
      if (el.type === "text") next = { ...el, paragraphs: ps };
      else if (el.type === "shape") {
        const { text: _t, ...rest } = el;
        next = ps.length ? { ...rest, text: ps } : rest;
      } else
        throw new OpFailure(
          "not_applicable",
          el.type === "image"
            ? `"${el.id}" is an image; set its picture with updateElement src`
            : `"${el.id}" is a table; set its text with updateElement cells`,
        );
      const elements = slide.elements.slice();
      elements[e] = next;
      replaceSlide(tx, i, { ...slide, elements });
      return;
    }
    case "addElement": {
      const i = slideIndex(tx, op.slide);
      const slide = slides[i]!;
      if (slide.elements.length >= LIMITS.elementsPerSlide)
        throw new OpFailure(
          "limit",
          `slide ${slideName(slide)} already has ${LIMITS.elementsPerSlide} elements (the limit)`,
        );
      const el = newElement(claimElementId(tx, op.id), op);
      checkBox(el as Element & { shape?: string }, "addElement");
      replaceSlide(tx, i, { ...slide, elements: [...slide.elements, el] });
      return;
    }
    case "updateElement": {
      const i = slideIndex(tx, op.slide);
      const slide = slides[i]!;
      const e = elementIndex(slide, op.element);
      let elements = slide.elements.slice();
      elements[e] = updatedElement(slide.elements[e]!, op);
      if (op.z) elements = zMove(elements, e, op.z);
      replaceSlide(tx, i, { ...slide, elements });
      return;
    }
    case "deleteElement": {
      const i = slideIndex(tx, op.slide);
      const slide = slides[i]!;
      const e = elementIndex(slide, op.element);
      replaceSlide(tx, i, { ...slide, elements: slide.elements.filter((_, k) => k !== e) });
      return;
    }
    case "setNotes": {
      const i = slideIndex(tx, op.slide);
      const { notes: _n, ...rest } = slides[i]!;
      const ps = textOf(op)!;
      replaceSlide(tx, i, ps.length ? { ...rest, notes: ps } : rest);
      return;
    }
    case "setBackground": {
      const i = slideIndex(tx, op.slide);
      const { background: _b, ...rest } = slides[i]!;
      replaceSlide(tx, i, op.color === null ? rest : { ...rest, background: op.color });
      return;
    }
    case "hideSlide": {
      const i = slideIndex(tx, op.slide);
      const { hidden: _h, ...rest } = slides[i]!;
      replaceSlide(tx, i, op.hidden ? { ...rest, hidden: true } : rest);
      return;
    }
    case "setTheme":
      setDeckProps(tx, {
        theme: op.theme,
        themeOverrides:
          op.overrides && Object.keys(op.overrides).length ? { ...op.overrides } : undefined,
      });
      return;
    case "setTitle":
      setDeckProps(tx, { title: op.title });
      return;
  }
}
