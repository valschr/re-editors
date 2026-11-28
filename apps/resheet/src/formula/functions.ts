// The built-in function table. Function bodies throw an ErrorValue to fail;
// the F wrapper turns it into the function's result.

import {
  cellValue,
  type Computed,
  type ErrorValue,
  getCell,
  isError,
  isTags,
} from "../core/model.ts";
import { dateToSerial, fromSerial, MAX_SERIAL, toSerial } from "./dates.ts";
import {
  clampRef,
  CMP,
  compare,
  type Cx,
  err,
  evaluate,
  finite,
  forArea,
  forCells,
  isRef,
  parseNum,
  power,
  type Ref,
  scalar,
  toBool,
  toNum,
  toText,
  type V,
} from "./evaluator.ts";
import type { FnDef, Node } from "./parser.ts";

function F(min: number, max: number, body: (a: Node[], cx: Cx) => V, volatile = false): FnDef {
  return {
    min,
    max,
    volatile,
    call(a, cx) {
      try {
        return body(a, cx);
      } catch (e) {
        if (isError(e)) return e;
        throw e;
      }
    },
  };
}

const ok = <T>(v: T | ErrorValue): T => {
  if (isError(v)) throw v;
  return v;
};
const N = (v: Computed) => ok(toNum(v));
const I = (v: Computed) => Math.trunc(N(v));
const T = (v: Computed) => ok(toText(v));
const B = (v: Computed) => ok(toBool(v));
const val = (n: Node, cx: Cx) => ok(scalar(n, cx));
const fin = (n: number) => ok(finite(n)) || 0; // also turns -0 into 0
const fail = (code: Parameters<typeof err>[0], message: string): never => {
  throw err(code, message);
};

/** All arguments as scalars; the first error is the result. */
const S = (min: number, max: number, f: (v: Computed[], cx: Cx) => Computed) =>
  F(min, max, (a, cx) =>
    f(
      a.map((n) => val(n, cx)),
      cx,
    ),
  );
const N1 = (f: (x: number) => number | ErrorValue) => S(1, 1, (v) => ok(f(N(v[0]!))));
const T1 = (f: (s: string) => Computed) => S(1, 1, (v) => f(T(v[0]!)));

function refArg(n: Node, cx: Cx, fn: string): Ref {
  const v = evaluate(n, cx);
  if (isError(v)) throw v;
  if (!isRef(v)) return fail("#VALUE!", `${fn} expects a cell or range reference`);
  return v;
}

/** Numbers of the arguments: references contribute only their numbers, direct values are coerced. */
function nums(args: Node[], cx: Cx, cb: (n: number) => void): void {
  for (const a of args) {
    const v = evaluate(a, cx);
    if (isRef(v))
      forCells(v, (c) => {
        const x = cellValue(c);
        if (typeof x === "number") cb(x);
        else if (isError(x)) throw x;
      });
    else cb(N(v));
  }
}

function logic(args: Node[], cx: Cx, and: boolean): boolean {
  let seen = false;
  let acc = and;
  const add = (b: boolean) => {
    seen = true;
    acc = and ? acc && b : acc || b;
  };
  for (const a of args) {
    const v = evaluate(a, cx);
    if (isRef(v))
      forCells(v, (c) => {
        const x = cellValue(c);
        if (isError(x)) throw x;
        if (typeof x === "number" || typeof x === "boolean") add(x !== 0 && x !== false);
      });
    else if (v !== null) add(B(v));
  }
  return seen ? acc : fail("#VALUE!", `${and ? "AND" : "OR"} found no logical values`);
}

function roundTo(x: number, digits: number, mode: (n: number) => number): number {
  const f = 10 ** Math.trunc(digits);
  const n = Number((Math.abs(x) * f).toPrecision(15));
  return fin((Math.sign(x) * mode(n)) / f);
}
const round = (mode: (n: number) => number) => S(2, 2, (v) => roundTo(N(v[0]!), N(v[1]!), mode));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/~]/g, "\\$&");

/** Excel wildcard pattern (* ? and ~ escape) as a case-insensitive regexp. */
export function wildcard(p: string): RegExp {
  let s = "";
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]!;
    if (ch === "~" && i + 1 < p.length && "*?~".includes(p[i + 1]!)) s += escapeRe(p[++i]!);
    else s += ch === "*" ? "[^]*" : ch === "?" ? "[^]" : escapeRe(ch);
  }
  return new RegExp(`^${s}$`, "i");
}

/** SUMIF/COUNTIF criterion: a value, or text like ">=10", "<>done", "a*". */
export function criterion(c: Computed): (v: Computed) => boolean {
  let op = "=";
  let t: Computed = c ?? 0;
  if (typeof c === "string") {
    const m = /^(<=|>=|<>|<|>|=)?([^]*)$/.exec(c)!;
    op = m[1] ?? "=";
    const rest = m[2]!;
    if (rest === "")
      return op === "="
        ? (v) => v === null || v === ""
        : op === "<>"
          ? (v) => v !== null && v !== ""
          : () => false;
    const n = parseNum(rest);
    const u = rest.toUpperCase();
    t = n ?? (u === "TRUE" || u === "FALSE" ? u === "TRUE" : rest);
  }
  const cmp = CMP[op]!;
  const target = t;
  if (typeof target === "string") {
    if (op === "=" || op === "<>") {
      const re = wildcard(target);
      return (v) => (typeof v === "string" && re.test(v)) === (op === "=");
    }
    return (v) => typeof v === "string" && cmp(compare(v, target));
  }
  return (v) => {
    let x = v;
    if (typeof v === "string" && typeof target === "number" && (op === "=" || op === "<>"))
      x = parseNum(v) ?? v;
    if (x === null || isError(x) || typeof x !== typeof target) return op === "<>";
    return cmp(compare(x, target));
  };
}

/** SUMIF (0), COUNTIF (1), AVERAGEIF (2). */
function ifAgg(a: Node[], cx: Cx, kind: 0 | 1 | 2, fn: string): number {
  const r = refArg(a[0]!, cx, fn);
  const pred = criterion(val(a[1]!, cx));
  const sr = kind !== 1 && a[2] && a[2].k !== "m" ? refArg(a[2], cx, fn) : r;
  let sum = 0;
  let count = 0;
  const visit = (v: Computed, row: number, col: number) => {
    if (!pred(v)) return;
    if (kind === 1) {
      count++;
      return;
    }
    const x = sr === r ? v : cellValue(getCell(sr.sh, sr.r1 + row - r.r1, sr.c1 + col - r.c1));
    if (isError(x)) throw x;
    if (typeof x === "number") {
      sum += x;
      count++;
    }
  };
  if (pred(null)) forArea(r, visit);
  else forCells(r, (cell, row, col) => visit(cellValue(cell), row, col));
  if (kind === 2 && count === 0) fail("#DIV/0!", `${fn}: no cells match`);
  return kind === 0 ? fin(sum) : kind === 1 ? count : fin(sum / count);
}

/**
 * Position (0-based) of x among n values. mode 0: exact (text wildcards);
 * 1: largest value <= x (ascending data); -1: smallest value >= x (descending data).
 */
function find(n: number, get: (i: number) => Computed, x: Computed, mode: number): number {
  if (mode === 0) {
    const re = typeof x === "string" ? wildcard(x) : undefined;
    for (let i = 0; i < n; i++) {
      const v = get(i);
      if (
        re
          ? typeof v === "string" && re.test(v)
          : v !== null && !isError(v) && typeof v === typeof x && compare(v, x) === 0
      )
        return i;
    }
    return -1;
  }
  let best = -1;
  for (let i = 0; i < n; i++) {
    const v = get(i);
    if (v === null || isError(v) || typeof v !== typeof x) continue;
    const c = compare(v, x);
    if (mode > 0 ? c <= 0 : c >= 0) best = i;
    else break;
  }
  return best;
}

const at = (r: Ref, row: number, col: number) => cellValue(getCell(r.sh, row, col));
const notFound = (fn: string, x: Computed): never =>
  fail("#N/A", `${fn}: ${JSON.stringify(x)} not found`);

function textArgs(args: Node[], cx: Cx, blanks: boolean, out: string[]): void {
  for (const a of args) {
    const v = evaluate(a, cx);
    if (!isRef(v)) out.push(T(v));
    else if (blanks) forArea(v, (x) => void out.push(T(x)));
    else forCells(v, (c) => void out.push(T(cellValue(c))));
  }
}

function hasTag(input: unknown, tag: string): boolean {
  return isTags(input) && input.tags.some((t) => t.toLowerCase() === tag);
}

const datePart = (k: 0 | 1 | 2) =>
  N1((s) =>
    s < 0 || s > MAX_SERIAL ? err("#NUM!", "date serial out of range") : fromSerial(s)[k],
  );

export const FUNCS: Record<string, FnDef> = {
  // Math
  SUM: F(1, Infinity, (a, cx) => {
    let s = 0;
    nums(a, cx, (n) => (s += n));
    return fin(s);
  }),
  AVERAGE: F(1, Infinity, (a, cx) => {
    let s = 0;
    let c = 0;
    nums(a, cx, (n) => {
      s += n;
      c++;
    });
    return c ? fin(s / c) : fail("#DIV/0!", "AVERAGE of no numbers");
  }),
  MIN: F(1, Infinity, (a, cx) => {
    let m = Infinity;
    nums(a, cx, (n) => (m = Math.min(m, n)));
    return m === Infinity ? 0 : m;
  }),
  MAX: F(1, Infinity, (a, cx) => {
    let m = -Infinity;
    nums(a, cx, (n) => (m = Math.max(m, n)));
    return m === -Infinity ? 0 : m;
  }),
  COUNT: F(1, Infinity, (a, cx) => {
    let c = 0;
    for (const n of a) {
      const v = evaluate(n, cx);
      if (isRef(v)) forCells(v, (cell) => void (typeof cellValue(cell) === "number" && c++));
      else if (
        typeof v === "number" ||
        typeof v === "boolean" ||
        (typeof v === "string" && parseNum(v) !== undefined)
      )
        c++;
    }
    return c;
  }),
  COUNTA: F(1, Infinity, (a, cx) => {
    let c = 0;
    for (const n of a) {
      const v = evaluate(n, cx);
      if (isRef(v)) forCells(v, (cell) => void (cellValue(cell) !== null && c++));
      else if (v !== null) c++;
    }
    return c;
  }),
  ROUND: round(Math.round),
  ROUNDUP: round(Math.ceil),
  ROUNDDOWN: round(Math.floor),
  ABS: N1(Math.abs),
  INT: N1(Math.floor),
  MOD: S(2, 2, (v) => {
    const n = N(v[0]!);
    const d = N(v[1]!);
    return d === 0 ? fail("#DIV/0!", "MOD by zero") : fin(n - d * Math.floor(n / d));
  }),
  POWER: S(2, 2, (v) => ok(power(N(v[0]!), N(v[1]!)))),
  SQRT: N1((x) => (x < 0 ? err("#NUM!", "SQRT of a negative number") : Math.sqrt(x))),

  // Conditional
  IF: F(2, 3, (a, cx) =>
    B(val(a[0]!, cx)) ? evaluate(a[1]!, cx) : a[2] ? evaluate(a[2], cx) : false,
  ),
  IFS: F(2, Infinity, (a, cx) => {
    if (a.length % 2) fail("#VALUE!", "IFS needs condition/value pairs");
    for (let i = 0; i < a.length; i += 2) if (B(val(a[i]!, cx))) return evaluate(a[i + 1]!, cx);
    return fail("#N/A", "IFS: no condition is TRUE");
  }),
  AND: F(1, Infinity, (a, cx) => logic(a, cx, true)),
  OR: F(1, Infinity, (a, cx) => logic(a, cx, false)),
  NOT: S(1, 1, (v) => !B(v[0]!)),
  IFERROR: F(2, 2, (a, cx) => {
    const v = scalar(a[0]!, cx);
    return isError(v) ? evaluate(a[1]!, cx) : v;
  }),
  SUMIF: F(2, 3, (a, cx) => ifAgg(a, cx, 0, "SUMIF")),
  COUNTIF: F(2, 2, (a, cx) => ifAgg(a, cx, 1, "COUNTIF")),
  AVERAGEIF: F(2, 3, (a, cx) => ifAgg(a, cx, 2, "AVERAGEIF")),

  // Lookup
  VLOOKUP: F(3, 4, (a, cx) => {
    const x = val(a[0]!, cx);
    const t = clampRef(refArg(a[1]!, cx, "VLOOKUP"));
    const ci = I(val(a[2]!, cx));
    const approx = a[3] ? B(val(a[3], cx)) : true;
    if (ci < 1) fail("#VALUE!", "VLOOKUP column index must be at least 1");
    if (ci > t.c2 - t.c1 + 1) fail("#REF!", "VLOOKUP column index is outside the table");
    const i = find(t.r2 - t.r1 + 1, (i) => at(t, t.r1 + i, t.c1), x, approx ? 1 : 0);
    return i < 0 ? notFound("VLOOKUP", x) : at(t, t.r1 + i, t.c1 + ci - 1);
  }),
  INDEX: F(2, 3, (a, cx) => {
    const v = evaluate(a[0]!, cx);
    if (isError(v)) throw v;
    let ri = I(val(a[1]!, cx));
    let ci = a[2] ? I(val(a[2], cx)) : 1;
    if (!isRef(v))
      return ri <= 1 && ci <= 1 && ri >= 0 && ci >= 0 ? v : fail("#REF!", "INDEX out of range");
    const h = v.r2 - v.r1 + 1;
    const w = v.c2 - v.c1 + 1;
    if (!a[2] && h === 1) [ri, ci] = [1, ri];
    if (ri < 0 || ci < 0 || ri > h || ci > w) fail("#REF!", "INDEX position is outside the range");
    return {
      sh: v.sh,
      r1: ri ? v.r1 + ri - 1 : v.r1,
      r2: ri ? v.r1 + ri - 1 : v.r2,
      c1: ci ? v.c1 + ci - 1 : v.c1,
      c2: ci ? v.c1 + ci - 1 : v.c2,
    };
  }),
  MATCH: F(2, 3, (a, cx) => {
    const x = val(a[0]!, cx);
    const r = clampRef(refArg(a[1]!, cx, "MATCH"));
    const mode = a[2] ? Math.sign(N(val(a[2], cx))) : 1;
    const vertical = r.c1 === r.c2;
    if (!vertical && r.r1 !== r.r2) fail("#N/A", "MATCH needs a single row or column");
    const i = vertical
      ? find(r.r2 - r.r1 + 1, (i) => at(r, r.r1 + i, r.c1), x, mode)
      : find(r.c2 - r.c1 + 1, (i) => at(r, r.r1, r.c1 + i), x, mode);
    return i < 0 ? notFound("MATCH", x) : i + 1;
  }),

  // Text
  CONCAT: F(1, Infinity, (a, cx) => {
    const out: string[] = [];
    textArgs(a, cx, false, out);
    return out.join("");
  }),
  LEFT: S(1, 2, (v) => {
    const n = v.length > 1 ? I(v[1]!) : 1;
    return n < 0 ? fail("#VALUE!", "LEFT count is negative") : T(v[0]!).slice(0, n);
  }),
  RIGHT: S(1, 2, (v) => {
    const s = T(v[0]!);
    const n = v.length > 1 ? I(v[1]!) : 1;
    return n < 0 ? fail("#VALUE!", "RIGHT count is negative") : s.slice(Math.max(0, s.length - n));
  }),
  MID: S(3, 3, (v) => {
    const s = T(v[0]!);
    const start = I(v[1]!);
    const n = I(v[2]!);
    if (start < 1 || n < 0) fail("#VALUE!", "MID start must be >= 1 and count >= 0");
    return s.slice(start - 1, start - 1 + n);
  }),
  LEN: T1((s) => s.length),
  TRIM: T1((s) => s.replace(/^ +| +$/g, "").replace(/ {2,}/g, " ")),
  UPPER: T1((s) => s.toUpperCase()),
  LOWER: T1((s) => s.toLowerCase()),
  TEXTJOIN: F(3, Infinity, (a, cx) => {
    const delim = T(val(a[0]!, cx));
    const skip = B(val(a[1]!, cx));
    const out: string[] = [];
    textArgs(a.slice(2), cx, !skip, out);
    return (skip ? out.filter((s) => s !== "") : out).join(delim);
  }),
  SUBSTITUTE: S(3, 4, (v) => {
    const s = T(v[0]!);
    const old = T(v[1]!);
    const rep = T(v[2]!);
    if (old === "") return s;
    if (v.length < 4) return s.split(old).join(rep);
    const k = I(v[3]!);
    if (k < 1) fail("#VALUE!", "SUBSTITUTE instance must be >= 1");
    let idx = -old.length;
    for (let j = 0; j < k; j++) {
      idx = s.indexOf(old, idx + old.length);
      if (idx < 0) return s;
    }
    return s.slice(0, idx) + rep + s.slice(idx + old.length);
  }),

  // Date
  TODAY: F(0, 0, (_a, cx) => dateToSerial(cx.now(), false), true),
  NOW: F(0, 0, (_a, cx) => dateToSerial(cx.now(), true), true),
  DATE: S(3, 3, (v) => {
    let y = I(v[0]!);
    if (y < 0 || y >= 10000) fail("#NUM!", "DATE year must be 0-9999");
    if (y < 1900) y += 1900;
    const s = toSerial(y, I(v[1]!), I(v[2]!));
    return s < 0 || s > MAX_SERIAL ? fail("#NUM!", "date out of range") : s;
  }),
  YEAR: datePart(0),
  MONTH: datePart(1),
  DAY: datePart(2),

  // Tags
  HASTAG: F(2, 2, (a, cx) => {
    const r = refArg(a[0]!, cx, "HASTAG");
    if (r.r1 !== r.r2 || r.c1 !== r.c2) fail("#VALUE!", "HASTAG expects a single cell");
    return hasTag(getCell(r.sh, r.r1, r.c1)?.input, T(val(a[1]!, cx)).toLowerCase());
  }),
  COUNTTAG: F(2, 2, (a, cx) => {
    const r = refArg(a[0]!, cx, "COUNTTAG");
    const tag = T(val(a[1]!, cx)).toLowerCase();
    let c = 0;
    forCells(r, (cell) => void (hasTag(cell.input, tag) && c++));
    return c;
  }),
};

/** Supported function names, sorted. */
/** AVG: alias of AVERAGE (common outside Excel). */
FUNCS.AVG = FUNCS.AVERAGE!;

export const FUNCTION_NAMES: readonly string[] = Object.keys(FUNCS).sort();
