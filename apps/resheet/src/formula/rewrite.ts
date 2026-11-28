// Token-level reference rewriting: structural edits (insert/delete rows and
// columns, rename/delete tab) and relative shifting for paste. Only reference
// tokens change; whitespace, text and everything else stay as typed.

import { MAX_COLS, MAX_ROWS, parseRange, quoteSheetName, type RangeAddr } from "../core/address.ts";
import { formatRef, inBounds, parseRef, type RefEnd, type RefInfo, tokenize } from "./tokenizer.ts";
import type { StructuralEdit } from "./types.ts";

const REF_ERR = "#REF!";

function mapRefs(formula: string, f: (r: RefInfo, text: string) => string): string {
  if (!formula.startsWith("=")) return formula;
  let out = "=";
  for (const t of tokenize(formula.slice(1)))
    out += t.type === "ref" ? f(parseRef(t.text)!, t.text) : t.text;
  return out;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Moves one axis of a reference for an insert (del false) or delete (del true)
 * of `count` rows/cols at `at`. Returns false when the reference is deleted.
 */
function moveAxis(
  r: RefInfo,
  axis: "row" | "col",
  at: number,
  count: number,
  del: boolean,
): boolean {
  const ends: RefEnd[] = r.b ? [r.a, r.b] : [r.a];
  if (r.a[axis] < 0) return true; // whole column/row along the other axis
  const max = axis === "row" ? MAX_ROWS : MAX_COLS;
  if (!del) {
    for (const e of ends) if (e[axis] >= at) e[axis] += count;
    return ends.every((e) => e[axis] < max);
  }
  const last = at + count - 1;
  const lo = Math.min(...ends.map((e) => e[axis]));
  const hi = Math.max(...ends.map((e) => e[axis]));
  const nlo = lo < at ? lo : lo > last ? lo - count : at;
  const nhi = hi < at ? hi : hi > last ? hi - count : at - 1;
  if (nhi < nlo) return false;
  const [first, second] = r.a[axis] <= (r.b ?? r.a)[axis] ? [r.a, r.b] : [r.b!, r.a];
  first[axis] = nlo;
  if (second) second[axis] = nhi;
  return true;
}

/**
 * Rewrites the references in formula text ("=…") for a structural edit made
 * on the workbook. Unqualified references belong to `hostSheetName`.
 * Non-formula text is returned unchanged.
 */
export function rewriteFormula(
  formula: string,
  hostSheetName: string,
  edit: StructuralEdit,
): string {
  return mapRefs(formula, (r, text) => {
    if (edit.kind === "renameSheet") {
      return r.sheet !== undefined && same(r.sheet, edit.from)
        ? quoteSheetName(edit.to) + "!" + text.slice(r.prefix.length)
        : text;
    }
    if (edit.kind === "deleteSheet")
      return r.sheet !== undefined && same(r.sheet, edit.sheet) ? REF_ERR : text;
    if (!same(r.sheet ?? hostSheetName, edit.sheet)) return text;
    const axis = edit.kind === "insertRows" || edit.kind === "deleteRows" ? "row" : "col";
    if (r.a[axis] < 0) return text;
    const ok = moveAxis(r, axis, edit.at, edit.count, edit.kind.startsWith("delete"));
    return ok ? formatRef(r) : REF_ERR;
  });
}

/** Shifts relative references by dRow/dCol (paste). References pushed off the sheet become #REF!. */
export function shiftFormula(formula: string, dRow: number, dCol: number): string {
  return mapRefs(formula, (r) => {
    for (const e of r.b ? [r.a, r.b] : [r.a]) {
      if (e.row >= 0 && !e.rowAbs && (e.row += dRow) < 0) return REF_ERR;
      if (e.col >= 0 && !e.colAbs && (e.col += dCol) < 0) return REF_ERR;
      if (!inBounds(e)) return REF_ERR;
    }
    return formatRef(r);
  });
}

export interface RangeRef {
  /** Reference text as written. */
  text: string;
  /** Start offset in the formula string (including the leading "="). */
  start: number;
  /** End offset (exclusive). */
  end: number;
  range: RangeAddr;
}

/** The references in a formula with their source spans (for UI highlighting). */
export function referencedRanges(formula: string): RangeRef[] {
  if (!formula.startsWith("=")) return [];
  const out: RangeRef[] = [];
  for (const t of tokenize(formula.slice(1))) {
    const range = t.type === "ref" ? parseRange(t.text) : null;
    if (range) out.push({ text: t.text, start: t.pos + 1, end: t.pos + 1 + t.text.length, range });
  }
  return out;
}
