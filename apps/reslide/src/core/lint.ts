// Layout warnings, computed without a DOM so an agent sees a broken slide
// without rendering it. Text overflow is estimated from per-character width
// classes for the theme's font class; the UI measures exactly and shows the
// same warning on the element (see DESIGN.md for how often they agree).

import {
  CANVAS,
  type Element,
  elementParagraphs,
  isEmptyPlaceholder,
  type Paragraph,
  type Slide,
  type TextSize,
} from "./model.ts";
import { usesHeadingFont } from "./layouts.ts";
import { type FontClass, type ThemeTokens } from "./themes.ts";

/** Text layout constants shared by the renderer, the estimate and pptx export. */
export const TEXT_LAYOUT = {
  /** Inner padding of text boxes and shapes, px. */
  padX: 16,
  padY: 8,
  /** Table cell padding, px. */
  cellPadX: 12,
  cellPadY: 8,
  /** Line height as a multiple of the font size. */
  lineHeight: 1.2,
  /** Space after each paragraph, as a multiple of the font size. */
  paraGap: 0.25,
  /** Indent per list level (including the marker gutter), as a multiple of the font size. */
  listIndent: 1.25,
} as const;

export const DEFAULT_SIZE: Record<Element["type"], TextSize> = {
  text: "md",
  shape: "md",
  table: "sm",
  image: "md",
};

export type WarningCode = "overflow" | "offCanvas" | "overlap" | "emptyPlaceholder" | "tooMuchText";

export interface Warning {
  code: WarningCode;
  /** Slide id and its 1-based position. */
  slide: string;
  index: number;
  /** The element concerned (for overlap, the first of the two). */
  element?: string;
  /** overlap: the other element. */
  other?: string;
  message: string;
}

/** Most words on a slide before `tooMuchText`. */
export const MAX_WORDS = 60;

// ------------------------------------------------------------------ text measurement

// Average advance per character, as a fraction of the font size, for a
// typical sans (Arial/Helvetica/system UI) and serif (Georgia) face.
const WIDTHS: Record<
  FontClass,
  {
    narrow: number;
    lower: number;
    wide: number;
    upper: number;
    wideUpper: number;
    digit: number;
    space: number;
    other: number;
  }
> = {
  sans: {
    narrow: 0.25,
    lower: 0.53,
    wide: 0.8,
    upper: 0.67,
    wideUpper: 0.86,
    digit: 0.56,
    space: 0.28,
    other: 0.58,
  },
  serif: {
    narrow: 0.28,
    lower: 0.54,
    wide: 0.82,
    upper: 0.7,
    wideUpper: 0.9,
    digit: 0.6,
    space: 0.25,
    other: 0.6,
  },
};

function charWidth(c: string, f: FontClass): number {
  const w = WIDTHS[f];
  if (c === " ") return w.space;
  if (/[ijlI.,:;'!|]/.test(c)) return w.narrow;
  if (/[ftr()[\]{}"-]/.test(c)) return (w.narrow + w.lower) / 2;
  if (/[mw]/.test(c)) return w.wide;
  if (/[MW]/.test(c)) return w.wideUpper;
  if (/[a-z]/.test(c)) return w.lower;
  if (/[A-Z]/.test(c)) return w.upper;
  if (/[0-9]/.test(c)) return w.digit;
  // CJK and other full-width characters.
  if (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/.test(c)) return 1;
  return w.other;
}

/** Estimated width (px) of each word and space-separated token of a paragraph. */
function tokens(p: Paragraph, size: number, f: FontClass): { w: number; space: boolean }[] {
  const out: { w: number; space: boolean }[] = [];
  for (const r of p.runs) {
    const scale = r.code ? 0 : r.bold ? 1.06 : 1;
    for (const part of r.text.split(/( +)/)) {
      if (!part) continue;
      const space = part[0] === " ";
      let w = 0;
      for (const c of part) w += r.code ? 0.6 : charWidth(c, f) * scale;
      w *= size;
      const last = out[out.length - 1];
      // A run boundary inside a word continues the word.
      if (last && !space && !last.space) last.w += w;
      else out.push({ w, space });
    }
  }
  return out;
}

/** Lines a paragraph wraps to at `width` px (at least 1). */
export function wrapLines(p: Paragraph, width: number, size: number, f: FontClass): number {
  let lines = 1;
  let x = 0;
  for (const t of tokens(p, size, f)) {
    if (t.space) {
      x += t.w;
      continue;
    }
    if (x > 0 && x + t.w > width) {
      lines++;
      x = 0;
    }
    if (t.w > width) {
      // A word longer than the line breaks anywhere.
      lines += Math.ceil(t.w / width) - 1;
      x = t.w % width;
    } else x += t.w;
  }
  return lines;
}

/** Estimated height (px) of paragraphs set in a box `width` px wide (no padding). */
export function estimateTextHeight(
  ps: readonly Paragraph[],
  width: number,
  size: number,
  f: FontClass,
): number {
  const L = TEXT_LAYOUT;
  let h = 0;
  ps.forEach((p, i) => {
    const indent = p.list ? ((p.level ?? 0) + 1) * L.listIndent * size : 0;
    h += wrapLines(p, Math.max(size, width - indent), size, f) * L.lineHeight * size;
    if (i < ps.length - 1) h += L.paraGap * size;
  });
  return h;
}

function fontClassOf(el: Element, theme: ThemeTokens): FontClass {
  return (usesHeadingFont(el) ? theme.heading : theme.body).metrics;
}

export const elementSize = (el: Element, theme: ThemeTokens): number =>
  theme.sizes[(el as { style?: { size?: TextSize } }).style?.size ?? DEFAULT_SIZE[el.type]];

/** Estimated content height and available height of an element's text, or undefined if it has none. */
export function textFit(
  el: Element,
  theme: ThemeTokens,
): { needed: number; room: number } | undefined {
  const L = TEXT_LAYOUT;
  const size = elementSize(el, theme);
  const f = fontClassOf(el, theme);
  if (el.type === "text" || el.type === "shape") {
    const ps = elementParagraphs(el);
    if (!ps.length) return undefined;
    return {
      needed: estimateTextHeight(ps, el.w - 2 * L.padX, size, f),
      room: el.h - 2 * L.padY,
    };
  }
  if (el.type === "table") {
    const cols = el.cells[0]?.length ?? 1;
    const cellW = el.w / cols - 2 * L.cellPadX;
    let needed = 0;
    for (const row of el.cells) {
      let rowH = L.lineHeight * size;
      for (const cell of row) rowH = Math.max(rowH, estimateTextHeight(cell, cellW, size, f));
      needed += rowH + 2 * L.cellPadY;
    }
    return { needed, room: el.h };
  }
  return undefined;
}

// ------------------------------------------------------------------ warnings

const TEXTUAL = (el: Element) => el.type === "text" || (el.type === "shape" && !!el.text?.length);

function intersects(a: Element, b: Element): boolean {
  const t = 2; // touching edges do not count
  return a.x + t < b.x + b.w && b.x + t < a.x + a.w && a.y + t < b.y + b.h && b.y + t < a.y + a.h;
}

const words = (ps: readonly Paragraph[]) =>
  ps.reduce(
    (n, p) =>
      n +
      (p.runs
        .map((r) => r.text)
        .join("")
        .match(/\S+/g)?.length ?? 0),
    0,
  );

/** Warnings for one slide (`index` is its 1-based position). */
export function lintSlide(slide: Slide, index: number, theme: ThemeTokens): Warning[] {
  const out: Warning[] = [];
  const at = `slide "${slide.id}" (${index})`;
  const base = { slide: slide.id, index };
  let total = 0;
  for (const el of slide.elements) {
    total += words(elementParagraphs(el));
    if (isEmptyPlaceholder(el)) {
      out.push({
        ...base,
        code: "emptyPlaceholder",
        element: el.id,
        message: `${at}: placeholder "${el.id}" is empty (it is left out of present mode and export); fill it${el.type === "image" ? " with updateElement src" : " with setText"} or delete it`,
      });
      continue;
    }
    const fit = textFit(el, theme);
    if (fit && fit.needed > fit.room + 2)
      out.push({
        ...base,
        code: "overflow",
        element: el.id,
        message: `${at}: text in "${el.id}" overflows its box (needs about ${Math.round(fit.needed)} px of height, has ${Math.round(Math.max(0, fit.room))}); shorten it, use a smaller size, or make the box taller`,
      });
    const line = el.type === "shape" && el.shape === "line";
    const right = el.x + el.w;
    const bottom = el.y + el.h;
    if (
      el.x < -1 ||
      el.y < -1 ||
      right > CANVAS.w + 1 ||
      bottom > CANVAS.h + 1 ||
      (!line && (right <= 0 || bottom <= 0))
    )
      out.push({
        ...base,
        code: "offCanvas",
        element: el.id,
        message: `${at}: "${el.id}" (x ${el.x}, y ${el.y}, w ${el.w}, h ${el.h}) extends past the ${CANVAS.w}×${CANVAS.h} canvas`,
      });
  }
  const textual = slide.elements.filter((e) => TEXTUAL(e) && !isEmptyPlaceholder(e));
  for (let i = 0; i < textual.length; i++)
    for (let j = i + 1; j < textual.length; j++) {
      const a = textual[i]!;
      const b = textual[j]!;
      if (intersects(a, b))
        out.push({
          ...base,
          code: "overlap",
          element: a.id,
          other: b.id,
          message: `${at}: text elements "${a.id}" and "${b.id}" overlap; move or resize one`,
        });
    }
  if (total > MAX_WORDS)
    out.push({
      ...base,
      code: "tooMuchText",
      message: `${at} has ${total} words; slides read best under ${MAX_WORDS}: split it or move detail to the notes`,
    });
  return out;
}
