// Precedence-climbing parser: tokens -> AST. Excel precedence, lowest first:
// comparison, &, + -, * /, ^, postfix %, unary minus. Unary minus binds
// tighter than ^, so =-2^2 is 4. Syntax errors become a #VALUE! node with a
// message; unknown functions and names become #NAME? nodes (as in Excel,
// IFERROR can catch them). Operator chains are parsed in a loop (left-deep
// trees, which the evaluator walks iteratively); the remaining recursion is
// bounded by MAX_DEPTH, and text by MAX_FORMULA_LENGTH, as in Excel.

import { MAX_COLS, MAX_ROWS } from "../core/address.ts";
import type { ErrorCode, ErrorValue } from "../core/model.ts";
import type { Cx, V } from "./evaluator.ts";
import { FUNCS } from "./functions.ts";
import { parseRef, type Token, tokenize } from "./tokenizer.ts";

export interface FnDef {
  min: number;
  max: number;
  volatile?: boolean;
  call: (args: Node[], cx: Cx) => V;
}

export type Node =
  | { k: "n"; v: number }
  | { k: "s"; v: string }
  | { k: "b"; v: boolean }
  | { k: "e"; v: ErrorValue }
  /** Omitted function argument, as in IF(A1,,2). */
  | { k: "m" }
  /** Reference; bounds are 0-based, normalized and inclusive. */
  | { k: "r"; sheet: string | undefined; r1: number; c1: number; r2: number; c2: number }
  /** Unary "-", "+" or postfix "%". */
  | { k: "u"; op: string; a: Node }
  | { k: "o"; op: string; a: Node; b: Node }
  | { k: "f"; name: string; fn: FnDef; args: Node[] };

const PREC: Record<string, number> = {
  "=": 1,
  "<>": 1,
  "<": 1,
  "<=": 1,
  ">": 1,
  ">=": 1,
  "&": 2,
  "+": 3,
  "-": 3,
  "*": 4,
  "/": 4,
  "^": 5,
};

/** Excel's limits: formula text length (with the "=") and nesting levels. */
export const MAX_FORMULA_LENGTH = 8192;
export const MAX_DEPTH = 64;

class SyntaxErr extends Error {}
class DepthErr extends Error {}

const errNode = (error: ErrorCode, message: string): Node => ({ k: "e", v: { error, message } });

function show(t: Token | undefined): string {
  return t ? `"${t.text}"` : "end of formula";
}

/** Parses formula text without the leading "=". Never throws. */
export function parse(src: string): Node {
  const toks = tokenize(src).filter((t) => t.type !== "ws");
  let i = 0;
  const fail = (msg: string): never => {
    throw new SyntaxErr(msg);
  };
  const isOp = (t: Token | undefined, op: string) => t?.type === "op" && t.text === op;
  // Nesting of parentheses, calls, unary and % operators (the AST depth that
  // operator chains do not add to).
  let depth = 0;
  const nest = () => {
    if (++depth > MAX_DEPTH) throw new DepthErr();
  };

  function expr(min: number): Node {
    let left = unary();
    for (;;) {
      const t = toks[i];
      const p = t?.type === "op" ? PREC[t.text] : undefined;
      if (p === undefined || p < min) return left;
      i++;
      left = { k: "o", op: t!.text, a: left, b: expr(p + 1) };
    }
  }

  function unary(): Node {
    const t = toks[i];
    if (isOp(t, "-") || isOp(t, "+")) {
      i++;
      nest();
      const n: Node = { k: "u", op: t!.text, a: unary() };
      depth--;
      return n;
    }
    let n = primary();
    let pct = 0;
    while (isOp(toks[i], "%")) {
      i++;
      nest();
      pct++;
      n = { k: "u", op: "%", a: n };
    }
    depth -= pct;
    return n;
  }

  function primary(): Node {
    const t = toks[i++];
    switch (t?.type) {
      case "num":
        return { k: "n", v: Number(t.text) };
      case "str":
        return { k: "s", v: t.text.slice(1, -1).replaceAll('""', '"') };
      case "bool":
        return { k: "b", v: t.text.toUpperCase() === "TRUE" };
      case "err":
        return { k: "e", v: { error: t.text.toUpperCase() as ErrorCode } };
      case "ref":
        return refNode(t.text);
      case "name":
        return errNode("#NAME?", `unknown name ${t.text}`);
      case "(": {
        nest();
        const n = expr(0);
        if (toks[i]?.type !== ")") fail(`expected ")" but found ${show(toks[i])}`);
        i++;
        depth--;
        return n;
      }
      case "func":
        return call(t.text);
    }
    return fail(`unexpected ${show(t)}`);
  }

  function call(rawName: string): Node {
    i++; // "("
    nest();
    const args: Node[] = [];
    if (toks[i]?.type === ")") i++;
    else {
      for (;;) {
        const t = toks[i];
        args.push(t?.type === "," || t?.type === ")" ? { k: "m" } : expr(0));
        const sep = toks[i++];
        if (sep?.type === ")") break;
        if (sep?.type !== ",") fail(`expected "," or ")" but found ${show(sep)}`);
      }
    }
    depth--;
    const name = rawName.toUpperCase();
    const fn = FUNCS[name];
    if (!fn) return errNode("#NAME?", `unknown function ${rawName}`);
    if (args.length < fn.min || args.length > fn.max) {
      const want =
        fn.min === fn.max
          ? `${fn.min}`
          : fn.max === Infinity
            ? `at least ${fn.min}`
            : `${fn.min} to ${fn.max}`;
      return errNode("#VALUE!", `${name} takes ${want} argument(s), got ${args.length}`);
    }
    return { k: "f", name, fn, args };
  }

  try {
    if (toks.length === 0) fail("empty formula");
    const n = expr(0);
    if (i < toks.length) fail(`unexpected ${show(toks[i])}`);
    return n;
  } catch (e) {
    if (e instanceof SyntaxErr) return errNode("#VALUE!", `syntax error: ${e.message}`);
    if (e instanceof DepthErr)
      return errNode("#VALUE!", `formula is nested too deeply (max ${MAX_DEPTH} levels)`);
    throw e;
  }
}

function refNode(text: string): Node {
  const r = parseRef(text)!; // tokenizer only emits valid refs
  const b = r.b ?? r.a;
  const [r1, r2] =
    r.a.row < 0 ? [0, MAX_ROWS - 1] : [Math.min(r.a.row, b.row), Math.max(r.a.row, b.row)];
  const [c1, c2] =
    r.a.col < 0 ? [0, MAX_COLS - 1] : [Math.min(r.a.col, b.col), Math.max(r.a.col, b.col)];
  return { k: "r", sheet: r.sheet, r1, c1, r2, c2 };
}

const cache = new Map<string, Node>();

/** Parses a formula ("=..."; the "=" is optional). Results are cached by text. */
export function parseFormula(formula: string): Node {
  let n = cache.get(formula);
  if (!n) {
    if (cache.size >= 10_000) cache.clear();
    n =
      formula.length > MAX_FORMULA_LENGTH
        ? errNode("#VALUE!", `formula is too long (max ${MAX_FORMULA_LENGTH} characters)`)
        : parse(formula.startsWith("=") ? formula.slice(1) : formula);
    cache.set(formula, n);
  }
  return n;
}
