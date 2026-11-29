// JSON Schema (draft 2020-12) for the operations array, usable as a tool
// input_schema. It describes the agent interface: text as Markdown. The
// `paragraphs` fields the UI uses are accepted by apply but left out here.

import {
  COLOR_KEYS,
  ELEMENT_TYPES,
  LAYOUT_NAMES,
  ROLES,
  SHAPE_KINDS,
  TEXT_SIZES,
  THEME_NAMES,
} from "./model.ts";

const id = {
  type: "string",
  pattern: "^[a-z][a-z0-9-]{0,31}$",
  description: "Stable id you choose; generated (s4, e12) when omitted.",
} as const;
const slide = {
  anyOf: [
    { type: "string", minLength: 1 },
    { type: "integer", minimum: 1 },
  ],
  description: 'Slide id ("intro") or 1-based position (3). Ids are safer within a batch.',
} as const;
const element = {
  type: "string",
  minLength: 1,
  description:
    "Element id; placeholders use their role (title, subtitle, body, left, right, image).",
} as const;
const position = { type: "integer", minimum: 1, description: "1-based position." } as const;
const markdown = {
  type: "string",
  description:
    'Markdown, one paragraph per line: **bold** *italic* ~~strike~~ `code` [link](url); "- " bullets, "1. " numbers, 2 spaces of indent per level.',
} as const;
const color = {
  anyOf: [{ enum: COLOR_KEYS }, { type: "string", pattern: "^#[0-9a-fA-F]{6}$" }],
  description: "Theme colour key (follows theme changes) or #rrggbb.",
} as const;
const nullableColor = {
  anyOf: [color, { const: "none" }, { type: "null" }],
  description: 'Colour, "none", or null to reset.',
} as const;
const px = { type: "number", description: "px on the 1920x1080 canvas." } as const;
const style = {
  type: "object",
  description: "Text style; null resets a field.",
  properties: {
    size: { enum: [...TEXT_SIZES, null] },
    align: { enum: ["left", "center", "right", null] },
    valign: { enum: ["top", "middle", "bottom", null] },
    color: { anyOf: [color, { type: "null" }] },
  },
  additionalProperties: false,
} as const;
const src = {
  type: "string",
  description: "data:image/... or http(s) URL (PNG, JPEG or GIF for pptx).",
} as const;
const cells = {
  type: "array",
  description: "Rows of cells, each Markdown.",
  items: { type: "array", items: { type: "string" }, minItems: 1 },
  minItems: 1,
} as const;
const z = { enum: ["front", "back", "forward", "backward"] } as const;

function op<
  const N extends string,
  const P extends Record<string, object>,
  const R extends readonly string[],
>(name: N, description: string, props: P, required: R) {
  return {
    type: "object",
    description,
    properties: { op: { const: name }, ...props },
    required: ["op", ...required] as ["op", ...R],
    additionalProperties: false,
  } as const;
}

const opsArray = {
  type: "array",
  description: "Deck operations, applied in order as one atomic batch.",
  items: {
    oneOf: [
      op(
        "addSlide",
        "Add a slide with a layout; content fills placeholders by role (image: its URL).",
        {
          id,
          layout: { enum: LAYOUT_NAMES },
          index: position,
          content: {
            type: "object",
            properties: Object.fromEntries(ROLES.map((r) => [r, markdown])) as Record<
              (typeof ROLES)[number],
              typeof markdown
            >,
            additionalProperties: false,
          },
        },
        ["layout"],
      ),
      op("deleteSlide", "Delete a slide.", { slide }, ["slide"]),
      op("moveSlide", "Move a slide to a 1-based position.", { slide, index: position }, [
        "slide",
        "index",
      ]),
      op(
        "duplicateSlide",
        "Copy a slide (default: right after it).",
        { slide, id, index: position },
        ["slide"],
      ),
      op(
        "setLayout",
        "Change a slide's layout; placeholders move to the new boxes and keep their text.",
        { slide, layout: { enum: LAYOUT_NAMES } },
        ["slide", "layout"],
      ),
      op(
        "setText",
        "Replace the text of a text box, placeholder or shape.",
        { slide, element, text: markdown },
        ["slide", "element", "text"],
      ),
      op(
        "addElement",
        "Add an element. text: text, style. image: src, alt, fit. shape: shape, fill, stroke, text, style. table: cells, header, style.",
        {
          slide,
          type: { enum: ELEMENT_TYPES },
          id,
          x: px,
          y: px,
          w: px,
          h: px,
          text: markdown,
          style,
          src,
          alt: { type: "string" },
          fit: { enum: ["cover", "contain"] },
          shape: { enum: SHAPE_KINDS },
          fill: nullableColor,
          stroke: nullableColor,
          cells,
          header: { type: "boolean", description: "table: first row is a header (default true)." },
        },
        ["slide", "type", "x", "y", "w", "h"],
      ),
      op(
        "updateElement",
        "Move, resize, restyle or reorder an element. Fields must apply to its type.",
        {
          slide,
          element,
          x: px,
          y: px,
          w: px,
          h: px,
          z,
          style,
          src,
          alt: { type: "string" },
          fit: { enum: ["cover", "contain"] },
          fill: nullableColor,
          stroke: nullableColor,
          cells,
          header: { type: "boolean" },
        },
        ["slide", "element"],
      ),
      op("deleteElement", "Delete an element (placeholders too).", { slide, element }, [
        "slide",
        "element",
      ]),
      op("setNotes", "Replace a slide's speaker notes.", { slide, text: markdown }, [
        "slide",
        "text",
      ]),
      op(
        "setBackground",
        "Set a slide's background colour (null: the theme's).",
        { slide, color: { anyOf: [color, { type: "null" }] } },
        ["slide", "color"],
      ),
      op(
        "setTheme",
        "Set the deck theme; overrides replace theme colours (omitted: cleared).",
        {
          theme: { enum: THEME_NAMES },
          overrides: {
            type: "object",
            properties: Object.fromEntries(
              COLOR_KEYS.map((k) => [k, { type: "string", pattern: "^#[0-9a-fA-F]{6}$" }]),
            ),
            additionalProperties: false,
          },
        },
        ["theme"],
      ),
      op("setTitle", "Set the deck title.", { title: { type: "string" } }, ["title"]),
      op(
        "hideSlide",
        "Hide or show a slide in present mode.",
        { slide, hidden: { type: "boolean" } },
        ["slide", "hidden"],
      ),
    ],
  },
} as const;

/** JSON Schema for the operations array. */
export const opsSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  ...opsArray,
} as const;

/** Tool input schema: `{ ops: [...] }` (no nested `$schema`). */
export const opsToolSchema = {
  type: "object",
  properties: { ops: opsArray },
  required: ["ops"],
} as const;
