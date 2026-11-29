// Resolved look of an element under a theme: the defaults the renderer and the
// pptx writer share, so the canvas, thumbnails, present mode and the exported
// file never disagree.

import { usesHeadingFont } from "./layouts.ts";
import { DEFAULT_SIZE } from "./lint.ts";
import type { Align, Element, ShapeEl, Slide, VAlign } from "./model.ts";
import { contrastText, resolveColor, type ThemeFont, type ThemeTokens } from "./themes.ts";

export interface ResolvedText {
  /** px on the canvas. */
  size: number;
  /** #rrggbb */
  color: string;
  font: ThemeFont;
  align: Align;
  valign: VAlign;
}

export interface ResolvedShape {
  /** #rrggbb, or undefined for no fill. */
  fill: string | undefined;
  stroke: string | undefined;
  /** Stroke width in px. */
  strokeWidth: number;
}

export function shapeLook(el: ShapeEl, theme: ThemeTokens): ResolvedShape {
  const line = el.shape === "line";
  const fill =
    line || el.fill === "none" ? undefined : resolveColor(theme, el.fill ?? "accent", "#000000");
  const strokeKey = el.stroke ?? (line ? "text" : undefined);
  const stroke =
    strokeKey && strokeKey !== "none" ? resolveColor(theme, strokeKey, "#000000") : undefined;
  return { fill, stroke, strokeWidth: line ? 4 : 3 };
}

export function slideBackground(slide: Slide, theme: ThemeTokens): string {
  return resolveColor(theme, slide.background, theme.colors.background);
}

export function textLook(el: Element, theme: ThemeTokens): ResolvedText {
  const style =
    (
      el as {
        style?: {
          size?: keyof ThemeTokens["sizes"];
          align?: Align;
          valign?: VAlign;
          color?: string;
        };
      }
    ).style ?? {};
  const font = usesHeadingFont(el) ? theme.heading : theme.body;
  let color: string;
  if (style.color) color = resolveColor(theme, style.color, theme.colors.text);
  else if (el.type === "shape") {
    const fill = shapeLook(el, theme).fill;
    color = fill ? contrastText(fill) : theme.colors.text;
  } else color = theme.colors.text;
  const shape = el.type === "shape";
  return {
    size: theme.sizes[style.size ?? DEFAULT_SIZE[el.type]],
    color,
    font,
    align: style.align ?? (shape ? "center" : "left"),
    valign: style.valign ?? (shape || el.type === "table" ? "middle" : "top"),
  };
}
