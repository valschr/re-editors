// Fill handle: series detection and the ops that fill a block from its source
// cells (drag the handle, Ctrl/Cmd+D, Ctrl/Cmd+R). Pure: no DOM, no Preact.

import {
  type Cell,
  type CellInput,
  type CellStyle,
  formatCellAddress,
  formatRange,
  isFormula,
  isTags,
  type Op,
  type Sheet,
  styleAt,
} from "../core/index.ts";
import { shiftFormula } from "../formula/index.ts";

export type FillDir = "down" | "up" | "right" | "left";

/** Constant step of a sequence of 2+ numbers, else null. */
function step(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const d = xs[1]! - xs[0]!;
  for (let i = 2; i < xs.length; i++)
    if (Math.abs(xs[i]! - xs[i - 1]! - d) > 1e-9 * Math.max(1, Math.abs(d))) return null;
  return d;
}

const round = (x: number) => Number(x.toPrecision(15));
const TRAIL = /^(.*?)(\d+)$/;

/**
 * Inputs for `n` cells continuing the source line `src` (in sheet order),
 * after it or, when `back`, before it (nearest first). Each entry is the input
 * and the index of the source cell it derives from. Two or more numbers with a
 * constant step continue as a series, as does text ending in a number
 * ("Item 1", "Item 2"); everything else, a single number included, repeats.
 * Formulas are returned unshifted.
 */
export function series(src: CellInput[], n: number, back: boolean): [CellInput, number][] {
  const k = src.length;
  const at = (i: number) => (back ? -1 - i : k + i);
  const src0 = (p: number) => ((p % k) + k) % k;
  let next: ((p: number) => CellInput) | null = null;
  if (src.every((x) => typeof x === "number")) {
    const xs = src as number[];
    const d = step(xs);
    if (d !== null) next = (p) => round(xs[0]! + d * p);
  } else if (src.every((x) => typeof x === "string" && !isFormula(x) && TRAIL.test(x))) {
    const m = (src as string[]).map((x) => TRAIL.exec(x)!);
    const pre = m[0]![1]!;
    const digits = m[0]![2]!;
    const width = digits.length > 1 && digits.startsWith("0") ? digits.length : 0;
    const d = m.every((x) => x[1] === pre) ? step(m.map((x) => Number(x[2]))) : null;
    if (d !== null)
      next = (p) => pre + String(Math.abs(round(Number(digits) + d * p))).padStart(width, "0");
  }
  return Array.from({ length: n }, (_, i): [CellInput, number] => {
    const p = at(i);
    const j = src0(p);
    if (next) return [next(p), j];
    const x = src[j]!;
    return [isTags(x) ? { tags: [...x.tags] } : x, j];
  });
}

/** Format op fields that give a cell exactly style `st`. */
function styleFields(st: CellStyle | undefined) {
  const f = st?.numFmt;
  return {
    bold: !!st?.bold,
    italic: !!st?.italic,
    strike: !!st?.strike,
    ...(f
      ? {
          numberFormat: f.kind,
          ...(f.decimals !== undefined && { decimals: f.decimals }),
          ...(f.currency !== undefined && { currency: f.currency }),
        }
      : { numberFormat: "general" as const }),
  };
}

/**
 * Ops filling a block. `rows` are the block's stored rows in display order
 * (hidden rows are not in it), `c1..c2` its columns. The source is the first
 * `k` rows (down), last `k` rows (up), first `k` columns (right) or last `k`
 * columns (left); the rest is filled per column (vertical) or per row
 * (horizontal). Formulas shift by the stored offset from the cell they repeat;
 * styles are copied with the values.
 */
export function fillOps(
  sheet: Sheet,
  tab: string,
  rows: number[],
  c1: number,
  c2: number,
  dir: FillDir,
  k: number,
): Op[] {
  const vert = dir === "down" || dir === "up";
  const back = dir === "up" || dir === "left";
  const w = c2 - c1 + 1;
  const n = (vert ? rows.length : w) - k;
  if (n <= 0 || k <= 0) return [];
  const s0 = back ? n : 0;
  const cell = (ri: number, ci: number): Cell | undefined =>
    sheet.rows.get(rows[ri]!)?.get(c1 + ci);
  // Filled inputs and styles by [row index][column index] (target cells only).
  const vals: CellInput[][] = rows.map(() => []);
  const sts: (CellStyle | undefined)[][] = rows.map(() => []);
  for (let l = 0; l < (vert ? w : rows.length); l++) {
    const pos = (a: number): [number, number] => (vert ? [a, l] : [l, a]);
    const src = Array.from({ length: k }, (_, j) => cell(...pos(s0 + j)));
    const inputs = src.map((x) => (x && x.input !== "" ? x.input : null));
    series(inputs, n, back).forEach(([input, j], i) => {
      const a = back ? s0 - 1 - i : s0 + k + i;
      const [ri, ci] = pos(a);
      const [sr, sc] = pos(s0 + j);
      vals[ri]![ci] = isFormula(input)
        ? shiftFormula(input as string, rows[ri]! - rows[sr]!, ci - sc)
        : input;
      const [sr2, sc2] = pos(s0 + j);
      sts[ri]![ci] = styleAt(sheet, rows[sr2]!, c1 + sc2);
    });
  }
  // Target rows and columns (indices), then one set per run of stored rows.
  const ris = vert
    ? Array.from({ length: n }, (_, i) => (back ? i : k + i))
    : rows.map((_, i) => i);
  const cis = vert
    ? Array.from({ length: w }, (_, i) => i)
    : Array.from({ length: n }, (_, i) => (back ? i : k + i));
  ris.sort((a, b) => rows[a]! - rows[b]!);
  const sets: Op[] = [];
  const fmts: Op[] = [];
  const tc = c1 + cis[0]!;
  for (let i = 0; i < ris.length;) {
    let e = i + 1;
    while (e < ris.length && rows[ris[e]!] === rows[ris[e - 1]!]! + 1) e++;
    const run = ris.slice(i, e);
    const r1 = rows[run[0]!]!;
    sets.push({
      op: "set",
      tab,
      range: formatCellAddress({ row: r1, col: tc }),
      values: run.map((ri) => cis.map((ci) => vals[ri]![ci]!)),
    });
    // Styles: one format per column and stretch of equal source style; plain
    // stretches only when a target cell has a style to remove.
    for (const ci of cis) {
      for (let a = 0; a < run.length;) {
        const key = JSON.stringify(styleFields(sts[run[a]!]![ci]));
        let b = a + 1;
        while (b < run.length && JSON.stringify(styleFields(sts[run[b]!]![ci])) === key) b++;
        const has = run.slice(a, b).some((ri) => styleAt(sheet, rows[ri]!, c1 + ci));
        if (sts[run[a]!]![ci] || has)
          fmts.push({
            op: "format",
            tab,
            range: formatRange({
              start: { row: r1 + a, col: c1 + ci },
              end: { row: r1 + b - 1, col: c1 + ci },
            }),
            ...styleFields(sts[run[a]!]![ci]),
          });
        a = b;
      }
    }
    i = e;
  }
  return [...sets, ...fmts];
}
