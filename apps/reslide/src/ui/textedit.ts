// Model-level text edits for the in-place editor: split, marks, lists and
// levels on paragraphs, addressed by text positions. The editor reads the DOM
// into paragraphs, applies one of these, writes the DOM back and commits.

import type { ListKind, ListLevel, MarkName, Paragraph } from "../core/model.ts";
import { concatRuns, hasMark, setMark, sliceRuns, textLength } from "../core/text.ts";
import type { Pos } from "./textdom.ts";

const before = (a: Pos, b: Pos) => a.p < b.p || (a.p === b.p && a.o <= b.o);
export const order = (a: Pos, b: Pos): [Pos, Pos] => (before(a, b) ? [a, b] : [b, a]);

const len = (p: Paragraph | undefined) => (p ? textLength(p.runs) : 0);

/** Deletes [start, end) across paragraphs (the first paragraph keeps its list). */
export function deleteRange(ps: readonly Paragraph[], start: Pos, end: Pos): Paragraph[] {
  const [a, b] = order(start, end);
  const out = ps.slice();
  const first = out[a.p] ?? { runs: [] };
  const last = out[b.p] ?? { runs: [] };
  out.splice(a.p, b.p - a.p + 1, {
    ...first,
    runs: concatRuns(sliceRuns(first.runs, 0, a.o), sliceRuns(last.runs, b.o)),
  });
  return out;
}

/** Enter: splits the paragraph at the caret; on an empty list item, ends the list instead. */
export function splitAt(
  ps: readonly Paragraph[],
  start: Pos,
  end: Pos,
): { ps: Paragraph[]; caret: Pos } {
  const [a] = order(start, end);
  const out = deleteRange(ps.length ? ps : [{ runs: [] }], start, end);
  const p = out[a.p]!;
  if (p.list && !len(p)) {
    const { list: _l, level: _v, ...plain } = p;
    out[a.p] = plain;
    return { ps: out, caret: a };
  }
  const head: Paragraph = { ...p, runs: sliceRuns(p.runs, 0, a.o) };
  const tail: Paragraph = { ...p, runs: sliceRuns(p.runs, a.o) };
  out.splice(a.p, 1, head, tail);
  return { ps: out, caret: { p: a.p + 1, o: 0 } };
}

/** Applies `fn` to each paragraph's part of [start, end). */
function eachRange(
  ps: readonly Paragraph[],
  start: Pos,
  end: Pos,
  fn: (p: Paragraph, from: number, to: number) => Paragraph,
): Paragraph[] {
  const [a, b] = order(start, end);
  return ps.map((p, i) => {
    if (i < a.p || i > b.p) return p;
    const from = i === a.p ? a.o : 0;
    const to = i === b.p ? b.o : len(p);
    return from < to ? fn(p, from, to) : p;
  });
}

/** True when all text in the range has the mark. */
export function rangeHasMark(
  ps: readonly Paragraph[],
  start: Pos,
  end: Pos,
  mark: MarkName,
): boolean {
  const [a, b] = order(start, end);
  let any = false;
  for (let i = a.p; i <= b.p; i++) {
    const p = ps[i];
    if (!p) continue;
    const from = i === a.p ? a.o : 0;
    const to = i === b.p ? b.o : len(p);
    if (from >= to) continue;
    any = true;
    if (!hasMark(p.runs, from, to, mark)) return false;
  }
  return any;
}

/** Toggles bold/italic/strike/code on the range (removed if all of it has the mark). */
export function toggleMarkRange(
  ps: readonly Paragraph[],
  start: Pos,
  end: Pos,
  mark: Exclude<MarkName, "link">,
): Paragraph[] {
  const on = !rangeHasMark(ps, start, end, mark);
  return eachRange(ps, start, end, (p, from, to) => ({
    ...p,
    runs: setMark(p.runs, from, to, mark, on),
  }));
}

export function setLinkRange(
  ps: readonly Paragraph[],
  start: Pos,
  end: Pos,
  href: string | null,
): Paragraph[] {
  return eachRange(ps, start, end, (p, from, to) => ({
    ...p,
    runs: setMark(p.runs, from, to, "link", href),
  }));
}

/** The whole text of paragraphs as a range. */
export const allOf = (ps: readonly Paragraph[]): [Pos, Pos] => [
  { p: 0, o: 0 },
  { p: Math.max(0, ps.length - 1), o: len(ps[ps.length - 1]) },
];

/** Changes the indent level of list paragraphs in [pa, pb] by `delta`. */
export function shiftLevel(
  ps: readonly Paragraph[],
  pa: number,
  pb: number,
  delta: number,
): Paragraph[] {
  return ps.map((p, i) => {
    if (i < pa || i > pb || !p.list) return p;
    const level = Math.max(0, Math.min(3, (p.level ?? 0) + delta)) as ListLevel;
    const { level: _l, ...rest } = p;
    return level ? { ...rest, level } : rest;
  });
}

/** Turns paragraphs [pa, pb] into a list of `kind`, or back to plain text if they all already are. */
export function toggleList(
  ps: readonly Paragraph[],
  pa: number,
  pb: number,
  kind: ListKind,
): Paragraph[] {
  const all = ps.slice(pa, pb + 1).every((p) => p.list === kind);
  return ps.map((p, i) => {
    if (i < pa || i > pb) return p;
    const { list: _l, level, ...rest } = p;
    return all ? rest : { ...rest, list: kind, ...(level && { level }) };
  });
}

/**
 * Markdown shortcuts while typing: "- " or "* " at the start of a plain
 * paragraph makes a bullet, "1. " a numbered item. Returns null when nothing applies.
 */
export function markdownShortcut(
  ps: readonly Paragraph[],
  caret: Pos,
): { ps: Paragraph[]; caret: Pos } | null {
  const p = ps[caret.p];
  if (!p || p.list) return null;
  const text = p.runs.map((r) => r.text).join("");
  const m = /^(?:([-*])|(1)[.)]) /.exec(text);
  if (!m || caret.o !== m[0].length) return null;
  const out = ps.slice();
  out[caret.p] = { runs: sliceRuns(p.runs, m[0].length), list: m[1] ? "bullet" : "number" };
  return { ps: out, caret: { p: caret.p, o: 0 } };
}

/** Inserts plain text at the selection; newlines start new paragraphs (with the current list). */
export function insertText(
  ps: readonly Paragraph[],
  start: Pos,
  end: Pos,
  text: string,
): { ps: Paragraph[]; caret: Pos } {
  const [a] = order(start, end);
  const out = deleteRange(ps.length ? ps : [{ runs: [] }], start, end);
  const p = out[a.p]!;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const head = sliceRuns(p.runs, 0, a.o);
  const tail = sliceRuns(p.runs, a.o);
  const marks = { ...(head[head.length - 1] ?? tail[0]) } as Record<string, unknown>;
  delete marks.text;
  delete marks.link;
  const run = (t: string) => (t ? [{ ...marks, text: t }] : []);
  const made: Paragraph[] = lines.map((line, i) => {
    const runs = i === 0 ? concatRuns(head, run(line)) : run(line);
    return { ...p, runs: i === lines.length - 1 ? concatRuns(runs, tail) : runs };
  });
  out.splice(a.p, 1, ...made);
  const lastLine = lines[lines.length - 1]!;
  const caret = { p: a.p + lines.length - 1, o: (lines.length === 1 ? a.o : 0) + lastLine.length };
  return { ps: out, caret };
}
