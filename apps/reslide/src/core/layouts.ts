// Slide layouts: which placeholders a layout has, their boxes on the 1920×1080
// canvas and their default text style. A new slide gets an (empty) element per
// placeholder; its id on the slide is the role ("title", "body", ...).

import type { Box, Element, LayoutName, PlaceholderRole, TextStyle } from "./model.ts";

export interface PlaceholderDef {
  role: PlaceholderRole;
  box: Box;
  /** Text placeholders only. */
  style?: TextStyle;
  /** Shown in the editor while the placeholder is empty (never in present mode or export). */
  prompt: string;
}

export interface LayoutDef {
  name: LayoutName;
  label: string;
  placeholders: PlaceholderDef[];
}

const TITLE_BAR: PlaceholderDef = {
  role: "title",
  box: { x: 120, y: 60, w: 1680, h: 160 },
  style: { size: "xl", valign: "middle" },
  prompt: "Click to add title",
};

export const LAYOUTS: Record<LayoutName, LayoutDef> = {
  title: {
    name: "title",
    label: "Title",
    placeholders: [
      {
        role: "title",
        box: { x: 160, y: 300, w: 1600, h: 280 },
        style: { size: "title", align: "center", valign: "bottom" },
        prompt: "Click to add title",
      },
      {
        role: "subtitle",
        box: { x: 160, y: 610, w: 1600, h: 140 },
        style: { size: "lg", align: "center", valign: "top", color: "muted" },
        prompt: "Click to add subtitle",
      },
    ],
  },
  "title-body": {
    name: "title-body",
    label: "Title and body",
    placeholders: [
      TITLE_BAR,
      {
        role: "body",
        box: { x: 120, y: 250, w: 1680, h: 760 },
        style: { size: "md", valign: "top" },
        prompt: "Click to add text",
      },
    ],
  },
  "two-column": {
    name: "two-column",
    label: "Two columns",
    placeholders: [
      TITLE_BAR,
      {
        role: "left",
        box: { x: 120, y: 250, w: 816, h: 760 },
        style: { size: "md", valign: "top" },
        prompt: "Click to add text",
      },
      {
        role: "right",
        box: { x: 984, y: 250, w: 816, h: 760 },
        style: { size: "md", valign: "top" },
        prompt: "Click to add text",
      },
    ],
  },
  section: {
    name: "section",
    label: "Section header",
    placeholders: [
      {
        role: "title",
        box: { x: 160, y: 340, w: 1600, h: 240 },
        style: { size: "2xl", valign: "bottom" },
        prompt: "Click to add section title",
      },
      {
        role: "subtitle",
        box: { x: 160, y: 600, w: 1600, h: 140 },
        style: { size: "lg", valign: "top", color: "muted" },
        prompt: "Click to add subtitle",
      },
    ],
  },
  "image-text": {
    name: "image-text",
    label: "Image and text",
    placeholders: [
      { role: "image", box: { x: 0, y: 0, w: 960, h: 1080 }, prompt: "Image" },
      {
        role: "title",
        box: { x: 1040, y: 120, w: 760, h: 220 },
        style: { size: "xl", valign: "bottom" },
        prompt: "Click to add title",
      },
      {
        role: "body",
        box: { x: 1040, y: 380, w: 760, h: 580 },
        style: { size: "md", valign: "top" },
        prompt: "Click to add text",
      },
    ],
  },
  quote: {
    name: "quote",
    label: "Quote",
    placeholders: [
      {
        role: "body",
        box: { x: 200, y: 240, w: 1520, h: 480 },
        style: { size: "xl", align: "center", valign: "middle" },
        prompt: "Click to add quote",
      },
      {
        role: "subtitle",
        box: { x: 200, y: 760, w: 1520, h: 100 },
        style: { size: "md", align: "center", valign: "top", color: "muted" },
        prompt: "Click to add attribution",
      },
    ],
  },
  blank: { name: "blank", label: "Blank", placeholders: [] },
};

export const layoutRoles = (layout: LayoutName): PlaceholderRole[] =>
  LAYOUTS[layout].placeholders.map((p) => p.role);

export const placeholderDef = (
  layout: LayoutName,
  role: PlaceholderRole,
): PlaceholderDef | undefined => LAYOUTS[layout].placeholders.find((p) => p.role === role);

/** Title placeholders use the theme's heading font; everything else the body font. */
export const usesHeadingFont = (el: Pick<Element, "placeholder">): boolean =>
  el.placeholder === "title";

/** A new, empty element for a placeholder. */
export function emptyPlaceholder(def: PlaceholderDef): Element {
  if (def.role === "image")
    return { id: "image", type: "image", placeholder: "image", ...def.box, src: "", fit: "cover" };
  return {
    id: def.role,
    type: "text",
    placeholder: def.role,
    ...def.box,
    paragraphs: [],
    style: { ...def.style },
  };
}
