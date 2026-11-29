// The deck model: plain, immutable data. An operation never changes a slide or
// element object in place, it replaces it, so the UI can skip what did not
// change (by object identity) and undo can keep the old objects.

/** The fixed canvas every slide is laid out on (16:9). Positions and sizes are px on it. */
export const CANVAS = { w: 1920, h: 1080 } as const;

/** Inline marks a run of text can carry. */
export interface Marks {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Link target (http(s), mailto, tel, or a relative/anchor URL). */
  link?: string;
}

/** A piece of text with the same marks. Adjacent runs never share marks (normal form). */
export interface Run extends Marks {
  text: string;
}

export const MARK_NAMES = ["bold", "italic", "strike", "code", "link"] as const;
export type MarkName = (typeof MARK_NAMES)[number];

export type ListKind = "bullet" | "number";
export type ListLevel = 0 | 1 | 2 | 3;

/** One line of text in a text box, shape, table cell or the notes. */
export interface Paragraph {
  runs: Run[];
  list?: ListKind;
  /** Indent level (lists only), 0-3. */
  level?: ListLevel;
}

export const TEXT_SIZES = ["xs", "sm", "md", "lg", "xl", "2xl", "title"] as const;
/** A named step of the theme's size scale; agents pick a step, not a number. */
export type TextSize = (typeof TEXT_SIZES)[number];
export type Align = "left" | "center" | "right";
export type VAlign = "top" | "middle" | "bottom";

export interface TextStyle {
  size?: TextSize;
  align?: Align;
  valign?: VAlign;
  /** Theme colour key or #rrggbb. */
  color?: string;
}

export const COLOR_KEYS = ["text", "muted", "accent", "background", "surface"] as const;
/** Theme colour keys follow a theme change; hex values do not. */
export type ColorKey = (typeof COLOR_KEYS)[number];

export const LAYOUT_NAMES = [
  "title",
  "title-body",
  "two-column",
  "section",
  "image-text",
  "quote",
  "blank",
] as const;
export type LayoutName = (typeof LAYOUT_NAMES)[number];

export const ROLES = ["title", "subtitle", "body", "left", "right", "image"] as const;
/** Placeholder roles; a placeholder's id on its slide is its role. */
export type PlaceholderRole = (typeof ROLES)[number];

/** px on the 1920×1080 canvas. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ElementBase extends Box {
  /** Unique in the deck; placeholders use their role (unique on their slide). */
  id: string;
  /** Set when the element came from the slide's layout. */
  placeholder?: PlaceholderRole;
}

export interface TextBox extends ElementBase {
  type: "text";
  paragraphs: Paragraph[];
  style: TextStyle;
}

export interface ImageEl extends ElementBase {
  type: "image";
  /** data: or http(s) URL; "" for an empty image placeholder. */
  src: string;
  alt?: string;
  fit: "cover" | "contain";
}

export const SHAPE_KINDS = ["rect", "rounded", "ellipse", "line"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export interface ShapeEl extends ElementBase {
  type: "shape";
  shape: ShapeKind;
  /** Theme colour key, #rrggbb or "none". */
  fill?: string;
  stroke?: string;
  text?: Paragraph[];
  style?: TextStyle;
}

export interface TableEl extends ElementBase {
  type: "table";
  /** rows × columns × paragraphs. */
  cells: Paragraph[][][];
  /** First row is a header (default true). */
  header?: boolean;
  style?: TextStyle;
}

export type Element = TextBox | ImageEl | ShapeEl | TableEl;
export type ElementType = Element["type"];
export const ELEMENT_TYPES = ["text", "image", "shape", "table"] as const;

export interface Slide {
  /** Stable id: survives inserts, moves and layout changes. */
  id: string;
  layout: LayoutName;
  /** z-order, back to front. */
  elements: Element[];
  /** Theme colour key or #rrggbb; the theme background when unset. */
  background?: string;
  notes?: Paragraph[];
  /** Skipped in present mode. */
  hidden?: boolean;
}

export const THEME_NAMES = ["light", "dark", "slate", "warm"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** Colours and fonts a deck can override on top of its preset. */
export interface ThemeOverrides {
  text?: string;
  muted?: string;
  accent?: string;
  background?: string;
  surface?: string;
}

/** The live deck state. */
export interface DeckState {
  id: string;
  title: string;
  theme: ThemeName;
  themeOverrides?: ThemeOverrides;
  slides: Slide[];
  /** Next number for generated ids ("s4", "e12"); never goes down, so ids are not reused. */
  nextId: number;
}

/** Plain text of runs. */
export const plainText = (runs: readonly Run[]): string => runs.map((r) => r.text).join("");

/** Plain text of paragraphs, one line each. */
export const paragraphsText = (ps: readonly Paragraph[] | undefined): string =>
  (ps ?? []).map((p) => plainText(p.runs)).join("\n");

/** The paragraphs an element shows (text box, shape text, table cells flattened). */
export function elementParagraphs(el: Element): Paragraph[] {
  switch (el.type) {
    case "text":
      return el.paragraphs;
    case "shape":
      return el.text ?? [];
    case "table":
      return el.cells.flat(2);
    case "image":
      return [];
  }
}

export const hasText = (ps: readonly Paragraph[] | undefined): boolean =>
  !!ps?.some((p) => p.runs.some((r) => r.text.trim()));

/** Is the element an empty placeholder (no text, or no image)? */
export function isEmptyPlaceholder(el: Element): boolean {
  if (!el.placeholder) return false;
  if (el.type === "image") return !el.src;
  return !hasText(elementParagraphs(el));
}

/** The slide's title text (its title placeholder), for outlines. */
export function slideTitle(slide: Slide): string {
  const t = slide.elements.find((e) => e.placeholder === "title");
  return t ? paragraphsText(elementParagraphs(t)).replace(/\n/g, " ").trim() : "";
}

export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
export const isColor = (v: unknown): v is string =>
  typeof v === "string" && (HEX_COLOR.test(v) || (COLOR_KEYS as readonly string[]).includes(v));
