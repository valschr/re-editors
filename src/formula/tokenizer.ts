// Formula tokenizer. Tokens keep their exact source text (whitespace included),
// so joining every token's text gives the input back. Reference rewriting
// relies on this to edit references only and leave the rest as typed.

import { colToIndex, MAX_COLS, MAX_ROWS } from "../core/address.ts";
import { ERROR_CODES } from "../core/model.ts";

export type TokenType =
  | "ws"
  | "num"
  | "str"
  | "bool"
  | "err"
  | "ref"
  | "func"
  | "name"
  | "op"
  | "("
  | ")"
  | ","
  | "bad";

export interface Token {
  type: TokenType;
  /** Exact source text. */
  text: string;
  /** Offset in the tokenized string. */
  pos: number;
}

/** One end of a reference. row/col are 0-based; -1 means "whole" (A:A has no row, 2:2 no column). */
export interface RefEnd {
  row: number;
  col: number;
  rowAbs: boolean;
  colAbs: boolean;
}

export interface RefInfo {
  /** Sheet prefix exactly as written, including "!" ("" when absent). */
  prefix: string;
  /** Unquoted sheet name, when present. */
  sheet: string | undefined;
  a: RefEnd;
  /** Second end of a range; undefined for a single cell. */
  b: RefEnd | undefined;
}

const SHEET = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_À-￿][\w.À-￿]*)!`;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d+`;
const COL = String.raw`\$?[A-Za-z]{1,3}`;
const ROW = String.raw`\$?\d+`;
const REF_RE = new RegExp(
  `(${SHEET})?(?:${CELL}(?::${CELL})?|${COL}:${COL}|${ROW}:${ROW})(?![\\w.(!$:\\u00C0-\\uFFFF])`,
  "y",
);
const NUM_RE = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const IDENT_RE = /[A-Za-z_À-￿][\w.À-￿]*/y;
const WS_RE = /\s+/y;
const END_RE = /^(?:(\$?)([A-Za-z]{1,3}))?(?:(\$?)(\d{1,7}))?$/;

function parseEnd(text: string): RefEnd | null {
  const m = END_RE.exec(text);
  if (!m || (!m[2] && !m[4])) return null;
  const col = m[2] ? colToIndex(m[2]) : -1;
  const row = m[4] ? Number(m[4]) - 1 : -1;
  if ((m[2] && col < 0) || (m[4] && (row < 0 || row >= MAX_ROWS))) return null;
  return { row, col, rowAbs: m[3] === "$", colAbs: m[1] === "$" };
}

/** Parses the text of a reference token. Returns null when invalid or out of bounds. */
export function parseRef(text: string): RefInfo | null {
  let prefix = "";
  let sheet: string | undefined;
  if (text.startsWith("'")) {
    let i = 1;
    while (i < text.length && !(text[i] === "'" && text[i + 1] !== "'"))
      i += text[i] === "'" ? 2 : 1;
    if (text[i + 1] !== "!") return null;
    prefix = text.slice(0, i + 2);
    sheet = text.slice(1, i).replaceAll("''", "'");
  } else {
    const bang = text.indexOf("!");
    if (bang >= 0) {
      prefix = text.slice(0, bang + 1);
      sheet = text.slice(0, bang);
    }
  }
  const parts = text.slice(prefix.length).split(":");
  if (parts.length > 2) return null;
  const a = parseEnd(parts[0]!);
  const b = parts[1] === undefined ? undefined : parseEnd(parts[1]);
  if (!a || b === null) return null;
  if (!b) return a.row >= 0 && a.col >= 0 ? { prefix, sheet, a, b } : null;
  if (a.row < 0 !== b.row < 0 || a.col < 0 !== b.col < 0) return null;
  return { prefix, sheet, a, b };
}

/** Formats a reference end ("$A$1", "B", "$3"). */
export function formatEnd(e: RefEnd): string {
  let s = "";
  if (e.col >= 0) {
    let n = e.col + 1;
    let letters = "";
    while (n > 0) {
      letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
      n = Math.floor((n - 1) / 26);
    }
    s += (e.colAbs ? "$" : "") + letters;
  }
  if (e.row >= 0) s += (e.rowAbs ? "$" : "") + (e.row + 1);
  return s;
}

export function formatRef(r: RefInfo): string {
  return r.prefix + formatEnd(r.a) + (r.b ? ":" + formatEnd(r.b) : "");
}

export function inBounds(e: RefEnd): boolean {
  return e.row < MAX_ROWS && e.col < MAX_COLS && e.row >= -1 && e.col >= -1;
}

/** Splits formula text (without the leading "=") into tokens. Never throws. */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const push = (type: TokenType, end: number) => {
    out.push({ type, text: src.slice(i, end), pos: i });
    i = end;
  };
  const sticky = (re: RegExp): number => {
    re.lastIndex = i;
    const m = re.exec(src);
    return m ? i + m[0].length : -1;
  };
  while (i < src.length) {
    const ch = src[i]!;
    let end = sticky(WS_RE);
    if (end > 0) {
      push("ws", end);
      continue;
    }
    end = sticky(REF_RE);
    if (end > 0 && parseRef(src.slice(i, end))) {
      push("ref", end);
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= src.length) break;
        if (src[j] === '"') {
          if (src[j + 1] === '"') j += 2;
          else break;
        } else j++;
      }
      if (j >= src.length) push("bad", src.length);
      else push("str", j + 1);
      continue;
    }
    if (ch === "#") {
      const upper = src.slice(i, i + 8).toUpperCase();
      const code = ERROR_CODES.find((c) => upper.startsWith(c));
      push(code ? "err" : "bad", i + (code ? code.length : 1));
      continue;
    }
    end = sticky(NUM_RE);
    if (end > 0) {
      push("num", end);
      continue;
    }
    end = sticky(IDENT_RE);
    if (end > 0) {
      const word = src.slice(i, end).toUpperCase();
      push(src[end] === "(" ? "func" : word === "TRUE" || word === "FALSE" ? "bool" : "name", end);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") push("op", i + 2);
    else if ("+-*/^&=<>%".includes(ch)) push("op", i + 1);
    else if (ch === "(" || ch === ")" || ch === ",") push(ch, i + 1);
    else push("bad", i + 1);
  }
  return out;
}
