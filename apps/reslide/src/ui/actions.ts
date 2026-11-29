// Builds operations for UI actions (paste, duplicate, new elements). The UI
// never changes the model itself; everything goes through these ops.

import { LAYOUTS } from "../core/layouts.ts";
import { CANVAS, type Element, type Paragraph, type Slide } from "../core/model.ts";
import type { Op } from "../core/ops.ts";

/** An addElement op recreating `el` on `slide` (new id unless given), moved by dx, dy. */
export function addElementOp(slide: string, el: Element, dx = 0, dy = 0, id?: string): Op {
  const base = {
    op: "addElement" as const,
    slide,
    x: el.x + dx,
    y: el.y + dy,
    w: el.w,
    h: el.h,
    ...(id && { id }),
  };
  switch (el.type) {
    case "text":
      return {
        ...base,
        type: "text",
        paragraphs: el.paragraphs,
        ...(Object.keys(el.style).length && { style: el.style }),
      };
    case "image":
      return {
        ...base,
        type: "image",
        src: el.src || "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
        ...(el.alt && { alt: el.alt }),
        fit: el.fit,
      };
    case "shape":
      return {
        ...base,
        type: "shape",
        shape: el.shape,
        ...(el.fill && { fill: el.fill }),
        ...(el.stroke && { stroke: el.stroke }),
        ...(el.text?.length && { paragraphs: el.text }),
        ...(el.style && { style: el.style }),
      };
    case "table":
      return {
        ...base,
        type: "table",
        cells: el.cells,
        ...(el.header === false && { header: false }),
        ...(el.style && { style: el.style }),
      };
  }
}

/** Ops that recreate `slide` (copied from anywhere) as a new slide at `index` (1-based). */
export function slideToOps(slide: Slide, id: string, index: number): Op[] {
  const ops: Op[] = [{ op: "addSlide", id, layout: slide.layout, index }];
  const roles = new Set<string>(LAYOUTS[slide.layout].placeholders.map((p) => p.role));
  const present = new Set(slide.elements.filter((e) => e.placeholder).map((e) => e.id));
  for (const role of roles)
    if (!present.has(role)) ops.push({ op: "deleteElement", slide: id, element: role });
  for (const el of slide.elements) {
    if (el.placeholder && roles.has(el.placeholder)) {
      ops.push({
        op: "updateElement",
        slide: id,
        element: el.id,
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        z: "front",
      });
      if (el.type === "text") {
        ops.push({ op: "setText", slide: id, element: el.id, paragraphs: el.paragraphs });
        if (Object.keys(el.style).length)
          ops.push({ op: "updateElement", slide: id, element: el.id, style: el.style });
      } else if (el.type === "image" && el.src)
        ops.push({ op: "updateElement", slide: id, element: el.id, src: el.src, fit: el.fit });
    } else ops.push(addElementOp(id, el));
  }
  if (slide.notes?.length) ops.push({ op: "setNotes", slide: id, paragraphs: slide.notes });
  if (slide.background) ops.push({ op: "setBackground", slide: id, color: slide.background });
  if (slide.hidden) ops.push({ op: "hideSlide", slide: id, hidden: true });
  return ops;
}

/** A free slide id not used by the deck ("s12"-style ids are left to the core). */
export function freeSlideId(slides: readonly Slide[], base = "slide"): string {
  const used = new Set(slides.map((s) => s.id));
  for (let n = slides.length + 1; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Tab-separated text with more than one cell, as table cells (a resheet range pastes as a table). */
export function parseTsv(text: string): string[][] | undefined {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (!lines.some((l) => l.includes("\t"))) return undefined;
  const rows = lines.map((l) => l.split("\t"));
  const cols = Math.max(...rows.map((r) => r.length));
  if (rows.length > 50 || cols > 20) return undefined;
  return rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ""));
}

/** Plain text of pasted lines as paragraphs, without Markdown parsing. */
export const plainParagraphs = (text: string): Paragraph[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => ({ runs: [{ text: l }] }));

/** A box of `w`×`h` centred on the canvas. */
export const centred = (w: number, h: number) => ({
  x: Math.round((CANVAS.w - w) / 2),
  y: Math.round((CANVAS.h - h) / 2),
  w,
  h,
});
