// Versioned JSON snapshot of a deck: plain data that is easy to store, diff and
// hand back to an agent. fromSnapshot validates and copies, so a stored
// snapshot can never put the live deck into a shape the operations do not expect.

import {
  type DeckState,
  type Element,
  ELEMENT_TYPES,
  LAYOUT_NAMES,
  type Paragraph,
  type Slide,
  THEME_NAMES,
  type ThemeName,
  type ThemeOverrides,
} from "./model.ts";
import { cleanParagraphs } from "./ops.ts";

export const SNAPSHOT_VERSION = 1;

export interface DeckSnapshot {
  version: 1;
  id: string;
  title: string;
  theme: ThemeName;
  themeOverrides?: ThemeOverrides;
  slides: Slide[];
  /** Next number for generated ids. */
  nextId: number;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function toSnapshot(state: Readonly<DeckState>): DeckSnapshot {
  return clone({
    version: SNAPSHOT_VERSION,
    id: state.id,
    title: state.title,
    theme: state.theme,
    ...(state.themeOverrides && { themeOverrides: state.themeOverrides }),
    slides: state.slides,
    nextId: state.nextId,
  });
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function paragraphs(v: unknown, where: string): Paragraph[] {
  if (!Array.isArray(v)) throw new Error(`${where} must be an array of paragraphs`);
  for (const p of v)
    if (
      !isObj(p) ||
      !Array.isArray(p.runs) ||
      !p.runs.every((r) => isObj(r) && typeof r.text === "string")
    )
      throw new Error(`${where} has an invalid paragraph`);
  return cleanParagraphs(v as Paragraph[]);
}

function element(v: unknown, where: string): Element {
  if (
    !isObj(v) ||
    typeof v.id !== "string" ||
    !(ELEMENT_TYPES as readonly string[]).includes(v.type as string)
  )
    throw new Error(`${where} is not an element (id and type ${ELEMENT_TYPES.join("|")})`);
  for (const k of ["x", "y", "w", "h"])
    if (!isNum(v[k])) throw new Error(`${where}.${k} must be a number`);
  const el = clone(v) as unknown as Element;
  if (el.type === "text") {
    el.paragraphs = paragraphs(el.paragraphs ?? [], `${where}.paragraphs`);
    if (!isObj(el.style)) el.style = {};
  } else if (el.type === "shape") {
    if (el.text) el.text = paragraphs(el.text, `${where}.text`);
  } else if (el.type === "table") {
    if (!Array.isArray(el.cells) || !el.cells.length)
      throw new Error(`${where}.cells must be rows of cells`);
    el.cells = el.cells.map((row, r) => {
      if (!Array.isArray(row)) throw new Error(`${where}.cells[${r}] must be an array`);
      return row.map((c, k) => paragraphs(c, `${where}.cells[${r}][${k}]`));
    });
  } else if (typeof el.src !== "string") throw new Error(`${where}.src must be a string`);
  return el;
}

/** Validates a snapshot and returns a fresh deck state (throws with a reason). */
export function fromSnapshot(snap: unknown): DeckState {
  if (!isObj(snap)) throw new Error("snapshot must be an object");
  if (snap.version !== SNAPSHOT_VERSION)
    throw new Error(
      `unsupported snapshot version ${JSON.stringify(snap.version)} (expected ${SNAPSHOT_VERSION})`,
    );
  if (!Array.isArray(snap.slides)) throw new Error("snapshot.slides must be an array");
  const theme = (THEME_NAMES as readonly string[]).includes(snap.theme as string)
    ? (snap.theme as ThemeName)
    : "light";
  const slideIds = new Set<string>();
  const slides = snap.slides.map((s, i): Slide => {
    const where = `slides[${i}]`;
    if (!isObj(s) || typeof s.id !== "string" || !s.id)
      throw new Error(`${where}.id must be a string`);
    if (slideIds.has(s.id)) throw new Error(`${where}: duplicate slide id "${s.id}"`);
    slideIds.add(s.id);
    if (!(LAYOUT_NAMES as readonly string[]).includes(s.layout as string))
      throw new Error(`${where}.layout must be one of ${LAYOUT_NAMES.join(", ")}`);
    if (!Array.isArray(s.elements)) throw new Error(`${where}.elements must be an array`);
    const slide: Slide = {
      id: s.id,
      layout: s.layout as Slide["layout"],
      elements: s.elements.map((e, k) => element(e, `${where}.elements[${k}]`)),
    };
    if (typeof s.background === "string") slide.background = s.background;
    if (s.notes) slide.notes = paragraphs(s.notes, `${where}.notes`);
    if (s.hidden === true) slide.hidden = true;
    return slide;
  });
  const state: DeckState = {
    id: typeof snap.id === "string" && snap.id ? snap.id : newDeckId(),
    title: typeof snap.title === "string" ? snap.title : "",
    theme,
    slides,
    nextId: isNum(snap.nextId) && snap.nextId >= 1 ? Math.floor(snap.nextId) : 1,
  };
  if (isObj(snap.themeOverrides))
    state.themeOverrides = clone(snap.themeOverrides) as ThemeOverrides;
  return state;
}

export function newDeckId(): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `deck-${Date.now().toString(36)}-${rnd}`;
}
