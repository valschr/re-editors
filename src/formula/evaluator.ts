// AST evaluation with Excel coercion, comparison and error propagation.

import { MAX_COLS, MAX_ROWS } from "../core/address.ts";
import { formatComputed } from "../core/format.ts";
import {
  type Cell,
  cellValue,
  type Computed,
  type ErrorCode,
  type ErrorValue,
  getCell,
  isError,
  type Sheet,
  type WorkbookState,
} from "../core/model.ts";
import { unknownTabMessage } from "../core/suggest.ts";
import type { Node } from "./parser.ts";

/** A resolved reference; bounds 0-based inclusive. */
export interface Ref {
  sh: Sheet;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** An evaluated value: a scalar, or a reference that functions may iterate. */
export type V = Computed | Ref;

export interface Cx {
  state: WorkbookState;
  /** Sheet of the formula cell; unqualified references point here. */
  host: Sheet;
  now: () => Date;
}

export const err = (error: ErrorCode, message?: string): ErrorValue =>
  message === undefined ? { error } : { error, message };

export const isRef = (v: V): v is Ref => typeof v === "object" && v !== null && "sh" in v;

/** Finds a sheet by name, case-insensitively. */
export function sheetByName(state: WorkbookState, name: string): Sheet | undefined {
  const lower = name.toLowerCase();
  return state.sheets.find((s) => s.name.toLowerCase() === lower);
}

export function evaluate(n: Node, cx: Cx): V {
  switch (n.k) {
    case "n":
    case "s":
    case "b":
    case "e":
      return n.v;
    case "m":
      return null;
    case "r": {
      const sh = n.sheet === undefined ? cx.host : sheetByName(cx.state, n.sheet);
      return sh
        ? { sh, r1: n.r1, c1: n.c1, r2: n.r2, c2: n.c2 }
        : err("#REF!", unknownTabMessage(cx.state, n.sheet!));
    }
    case "u": {
      const v = scalar(n.a, cx);
      if (n.op === "+") return v;
      const x = toNum(v);
      if (isError(x)) return x;
      return n.op === "-" ? -x : x / 100;
    }
    case "o": {
      // Operator chains are left-deep: walk the left spine in a loop, not recursively.
      const spine: (Node & { k: "o" })[] = [];
      let x: Node = n;
      for (; x.k === "o"; x = x.a) spine.push(x);
      let v = scalar(x, cx);
      for (let i = spine.length - 1; i >= 0; i--)
        v = binary(spine[i]!.op, v, scalar(spine[i]!.b, cx));
      return v;
    }
    case "f":
      return n.fn.call(n.args, cx);
  }
}

/** Value of a single cell reference; a multi-cell range in scalar context is #VALUE!. */
export function deref(r: Ref): Computed {
  if (r.r1 !== r.r2 || r.c1 !== r.c2)
    return err("#VALUE!", "a range was used where a single value is expected");
  return cellValue(getCell(r.sh, r.r1, r.c1));
}

export function scalar(n: Node, cx: Cx): Computed {
  const v = evaluate(n, cx);
  return isRef(v) ? deref(v) : v;
}

const NUM_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** Parses numeric text ("12", " 1.5e3 ", "50%"); undefined when it is not a number. */
export function parseNum(s: string): number | undefined {
  let t = s.trim();
  const pct = t.endsWith("%");
  if (pct) t = t.slice(0, -1).trimEnd();
  if (!NUM_TEXT.test(t)) return undefined;
  return pct ? Number(t) / 100 : Number(t);
}

export function toNum(v: Computed): number | ErrorValue {
  if (typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = parseNum(v);
    return n === undefined ? err("#VALUE!", `expected a number, got text "${v.slice(0, 40)}"`) : n;
  }
  return v;
}

export function toBool(v: Computed): boolean | ErrorValue {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v === null) return false;
  if (typeof v === "string") {
    const u = v.toUpperCase();
    return u === "TRUE"
      ? true
      : u === "FALSE"
        ? false
        : err("#VALUE!", `expected TRUE or FALSE, got "${v.slice(0, 40)}"`);
  }
  return v;
}

/** Text form of a value (numbers as Excel's General format). */
export function toText(v: Computed): string | ErrorValue {
  return isError(v) ? v : formatComputed(v);
}

const rank = (v: string | number | boolean) =>
  typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2;

/**
 * Excel ordering for non-error values: numbers < text < booleans; text is
 * case-insensitive; a blank compares as 0, "" or FALSE depending on the other side.
 */
export function compare(a: Computed, b: Computed): number {
  const blank = (o: Computed) => (typeof o === "string" ? "" : typeof o === "boolean" ? false : 0);
  const x = (a ?? blank(b)) as string | number | boolean;
  const y = (b ?? blank(a)) as string | number | boolean;
  const d = rank(x) - rank(y);
  if (d !== 0) return d;
  if (typeof x === "string") {
    const p = x.toLowerCase();
    const q = (y as string).toLowerCase();
    return p < q ? -1 : p > q ? 1 : 0;
  }
  if (typeof x === "number") {
    const yn = y as number;
    if (x === yn || Math.abs(x - yn) <= 1e-15 * Math.max(Math.abs(x), Math.abs(yn))) return 0;
    return x < yn ? -1 : 1;
  }
  return x === y ? 0 : x ? 1 : -1;
}

/** Turns a non-finite number into #NUM!. */
export const finite = (n: number): number | ErrorValue =>
  Number.isFinite(n) ? n : err("#NUM!", "result is not a finite number");

export function power(x: number, y: number): number | ErrorValue {
  if (x === 0 && y === 0) return err("#NUM!", "0^0 is undefined");
  if (x === 0 && y < 0) return err("#DIV/0!", "division by zero");
  return finite(x ** y);
}

function binary(op: string, a: Computed, b: Computed): Computed {
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (op === "&") return formatComputed(a) + formatComputed(b);
  if (op in CMP) return CMP[op]!(compare(a, b));
  const x = toNum(a);
  if (isError(x)) return x;
  const y = toNum(b);
  if (isError(y)) return y;
  switch (op) {
    case "+":
      return finite(x + y);
    case "-":
      return finite(x - y);
    case "*":
      return finite(x * y);
    case "/":
      return y === 0 ? err("#DIV/0!", "division by zero") : finite(x / y);
    default:
      return power(x, y);
  }
}

export const CMP: Record<string, (c: number) => boolean> = {
  "=": (c) => c === 0,
  "<>": (c) => c !== 0,
  "<": (c) => c < 0,
  "<=": (c) => c <= 0,
  ">": (c) => c > 0,
  ">=": (c) => c >= 0,
};

/** Clamps whole-column/row extents to the sheet size (for full-area iteration). */
export function clampRef(r: Ref): Ref {
  return {
    sh: r.sh,
    r1: r.r1,
    c1: r.c1,
    r2: r.r2 === MAX_ROWS - 1 ? Math.min(r.r2, Math.max(r.sh.rowCount - 1, r.r1)) : r.r2,
    c2: r.c2 === MAX_COLS - 1 ? Math.min(r.c2, Math.max(r.sh.colCount - 1, r.c1)) : r.c2,
  };
}

/** Visits the entries of m with keys in [lo, hi] in key order, without allocating for small spans. */
function eachIn<T>(
  m: Map<number, T>,
  lo: number,
  hi: number,
  cb: (k: number, v: T) => boolean,
): boolean {
  if (hi - lo + 1 <= m.size * 2) {
    for (let k = lo; k <= hi; k++) {
      const v = m.get(k);
      if (v !== undefined && cb(k, v)) return true;
    }
    return false;
  }
  const keys: number[] = [];
  let sorted = true;
  for (const k of m.keys()) {
    if (k < lo || k > hi) continue;
    if (keys.length && k < keys[keys.length - 1]!) sorted = false;
    keys.push(k);
  }
  if (!sorted) keys.sort((p, q) => p - q);
  for (const k of keys) if (cb(k, m.get(k)!)) return true;
  return false;
}

/**
 * Calls cb for every stored cell in a reference, row by row. Only stored cells
 * are visited, so whole-column ranges cost what the sheet holds. Return true to stop.
 */
export function forCells(
  r: Ref,
  cb: (cell: Cell, row: number, col: number) => boolean | void,
): void {
  let row = 0;
  const inner = (col: number, cell: Cell) => cb(cell, row, col) === true;
  eachIn(r.sh.rows, r.r1, r.r2, (k, cols) => {
    row = k;
    return eachIn(cols, r.c1, r.c2, inner);
  });
}

/** Calls cb for every position (blank or not) of a reference clamped to the sheet. Return true to stop. */
export function forArea(
  r: Ref,
  cb: (v: Computed, row: number, col: number) => boolean | void,
): void {
  const c = clampRef(r);
  for (let row = c.r1; row <= c.r2; row++) {
    const cols = r.sh.rows.get(row);
    for (let col = c.c1; col <= c.c2; col++)
      if (cb(cellValue(cols?.get(col)), row, col) === true) return;
  }
}
