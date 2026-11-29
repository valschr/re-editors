// Run editing: the only place (with the UI) that works with character offsets.
// Every function returns new runs in normal form and never mutates its input.

import { MARK_NAMES, type MarkName, type Marks, type Run, plainText } from "./model.ts";

export function sameMarks(a: Marks, b: Marks): boolean {
  return (
    !a.bold === !b.bold &&
    !a.italic === !b.italic &&
    !a.strike === !b.strike &&
    !a.code === !b.code &&
    (a.link ?? "") === (b.link ?? "")
  );
}

/** The marks of a run (or marks object) without `text`, dropping false/empty values. */
export function marksOf(m: Marks): Marks {
  const out: Marks = {};
  if (m.bold) out.bold = true;
  if (m.italic) out.italic = true;
  if (m.strike) out.strike = true;
  if (m.code) out.code = true;
  if (m.link) out.link = m.link;
  return out;
}

export function run(text: string, marks: Marks = {}): Run {
  return { text, ...marksOf(marks) };
}

/** Normal form: no empty runs, adjacent runs with equal marks merged, no false flags. */
export function normalize(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && sameMarks(last, r)) out[out.length - 1] = { ...last, text: last.text + r.text };
    else out.push(run(r.text, r));
  }
  return out;
}

export function isNormal(runs: readonly Run[]): boolean {
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i]!;
    if (!r.text) return false;
    if (i > 0 && sameMarks(runs[i - 1]!, r)) return false;
    for (const k of MARK_NAMES) if (k in r && !r[k]) return false;
  }
  return true;
}

export function equalRuns(a: readonly Run[], b: readonly Run[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++)
    if (a[i]!.text !== b[i]!.text || !sameMarks(a[i]!, b[i]!)) return false;
  return true;
}

export const textLength = (runs: readonly Run[]): number =>
  runs.reduce((n, r) => n + r.text.length, 0);

/** Runs covering [start, end). */
export function sliceRuns(runs: readonly Run[], start: number, end = Infinity): Run[] {
  const out: Run[] = [];
  let pos = 0;
  for (const r of runs) {
    const a = Math.max(start, pos);
    const b = Math.min(end, pos + r.text.length);
    if (a < b) out.push({ ...r, text: r.text.slice(a - pos, b - pos) });
    pos += r.text.length;
    if (pos >= end) break;
  }
  return out;
}

export function concatRuns(...parts: readonly (readonly Run[])[]): Run[] {
  return normalize(parts.flat());
}

export function splitRuns(runs: readonly Run[], at: number): [Run[], Run[]] {
  return [sliceRuns(runs, 0, at), sliceRuns(runs, at)];
}

/** Replaces [start, end) with `insert` (text with marks, or runs). */
export function replaceRange(
  runs: readonly Run[],
  start: number,
  end: number,
  insert: string | readonly Run[],
  marks: Marks = {},
): Run[] {
  const middle = typeof insert === "string" ? [run(insert, marks)] : insert;
  return concatRuns(sliceRuns(runs, 0, start), middle, sliceRuns(runs, end));
}

export const deleteRange = (runs: readonly Run[], start: number, end: number): Run[] =>
  replaceRange(runs, start, end, []);

/** The run containing the character at `offset` (the one before it at a boundary). */
function runAt(runs: readonly Run[], offset: number, before: boolean): Run | undefined {
  let pos = 0;
  for (const r of runs) {
    const end = pos + r.text.length;
    if (before ? offset > pos && offset <= end : offset >= pos && offset < end) return r;
    pos = end;
  }
  return undefined;
}

/**
 * Marks new text typed at `offset` gets: those of the character before it
 * (of the first character at the start). A link does not extend past its end.
 */
export function marksAt(runs: readonly Run[], offset: number): Marks {
  const before = runAt(runs, offset, true);
  const r = before ?? runAt(runs, offset, false);
  if (!r) return {};
  const m = marksOf(r);
  if (m.link) {
    const after = runAt(runs, offset, false);
    if (!before || !after || after.link !== m.link) delete m.link;
  }
  return m;
}

/** True when every character in [start, end) has the mark (for toolbar state and toggling). */
export function hasMark(runs: readonly Run[], start: number, end: number, mark: MarkName): boolean {
  if (start >= end) return Boolean(marksAt(runs, start)[mark]);
  const part = sliceRuns(runs, start, end);
  return part.length > 0 && part.every((r) => Boolean(r[mark]));
}

/** Sets (value truthy) or removes a mark on [start, end). */
export function setMark(
  runs: readonly Run[],
  start: number,
  end: number,
  mark: MarkName,
  value: boolean | string | null | undefined,
): Run[] {
  const middle = sliceRuns(runs, start, end).map((r) => {
    const next: Run = { ...r };
    if (!value) delete next[mark];
    else if (mark === "link") next.link = String(value);
    else next[mark] = true;
    return next;
  });
  return concatRuns(sliceRuns(runs, 0, start), middle, sliceRuns(runs, end));
}

/** Toggles a boolean mark on [start, end): removes it if all of the range has it. */
export function toggleMark(
  runs: readonly Run[],
  start: number,
  end: number,
  mark: Exclude<MarkName, "link">,
): Run[] {
  return setMark(runs, start, end, mark, !hasMark(runs, start, end, mark));
}

/** The extent of the link around `offset`, if any. */
export function linkRange(
  runs: readonly Run[],
  offset: number,
): { start: number; end: number; href: string } | undefined {
  const r = runAt(runs, offset, false) ?? runAt(runs, offset, true);
  if (!r?.link) return undefined;
  // Spans of consecutive runs with this link; return the one holding the offset.
  let pos = 0;
  let start = -1;
  for (const x of runs) {
    const xEnd = pos + x.text.length;
    if (x.link === r.link) {
      if (start < 0) start = pos;
    } else if (start >= 0) {
      if (offset >= start && offset <= pos) return { start, end: pos, href: r.link };
      start = -1;
    }
    pos = xEnd;
  }
  return start >= 0 && offset >= start ? { start, end: pos, href: r.link } : undefined;
}

/** All occurrences of `find` in the plain text, as [start, end) offsets. */
export function findAll(text: string, find: string, matchCase: boolean): [number, number][] {
  if (!find) return [];
  const hay = matchCase ? text : text.toLowerCase();
  const needle = matchCase ? find : find.toLowerCase();
  const out: [number, number][] = [];
  let i = hay.indexOf(needle);
  while (i >= 0) {
    out.push([i, i + needle.length]);
    i = hay.indexOf(needle, i + needle.length);
  }
  return out;
}

/**
 * Replaces each [start, end) range (sorted, non-overlapping) with plain text
 * that takes the marks of the first replaced character.
 */
export function replaceRanges(
  runs: readonly Run[],
  ranges: readonly [number, number][],
  replacement: string,
): Run[] {
  let out = [...runs];
  for (let i = ranges.length - 1; i >= 0; i--) {
    const [a, b] = ranges[i]!;
    const marks = marksOf(runAt(out, a, false) ?? {});
    out = replaceRange(out, a, b, replacement, marks);
  }
  return out;
}

export { plainText };
