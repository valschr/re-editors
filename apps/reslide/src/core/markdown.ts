// Inline Markdown <-> runs, and text-box Markdown <-> paragraphs.
//
// The inline part (parseInline, inlineToMarkdown) is copied from redoc
// (apps/redoc/src/core/markdown.ts): a CommonMark subset with **bold**,
// *italic*, ~~strike~~, `code`, [links](url) and bare URLs. Keep the copies in
// sync until the shared kit exists (plan.md, open question 3).
//
// Text boxes are line based: every line is a paragraph; "- " or "* " starts a
// bullet, "1. " a numbered item, and each 2 spaces (or a tab) of indent is one
// level (0-3). Blank lines are dropped.

import type { ListLevel, Marks, Paragraph, Run } from "./model.ts";
import { normalize, run } from "./text.ts";
// ------------------------------------------------------------------ inline: parse

type Node =
  | { t: "text"; s: string }
  | { t: "delim"; ch: string; n: number; open: boolean; close: boolean }
  | { t: "code"; s: string }
  | { t: "wrap"; mark: "bold" | "italic" | "strike"; kids: Node[] }
  | { t: "link"; href: string; kids: Node[] }
  | { t: "bracket"; image: boolean; active: boolean };

const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isPunct = (c: string | undefined) => c !== undefined && PUNCT.test(c);

/** Characters a backslash can escape (ASCII punctuation). */
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const URL_RE = /^(?:https?:\/\/|mailto:)[^\s<>]*[^\s<>.,:;!?"'\]*_~]/i;

/** Parses inline Markdown into runs in normal form. Newlines: `\`+newline or two spaces+newline is a line break; others are spaces. */
export function parseInline(src: string): Run[] {
  const nodes = tokenize(src);
  return normalize(flatten(processEmphasis(nodes), {}));
}

function tokenize(src: string): Node[] {
  const out: Node[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ t: "text", s: text });
    text = "";
  };
  const brackets: number[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\\") {
      const next = src[i + 1];
      if (next === "\n") {
        text += "\n";
        i += 2;
        continue;
      }
      if (next !== undefined && ESCAPABLE.test(next)) {
        text += next;
        i += 2;
        continue;
      }
      text += c;
      i++;
      continue;
    }
    if (c === "\n") {
      // Two trailing spaces make a hard break; otherwise a soft break (space).
      const hard = / {2,}$/.test(text);
      text = text.replace(/ +$/, "") + (hard ? "\n" : " ");
      i++;
      while (src[i] === " ") i++;
      continue;
    }
    if (c === "`") {
      let n = 1;
      while (src[i + n] === "`") n++;
      const fence = "`".repeat(n);
      let j = src.indexOf(fence, i + n);
      while (j >= 0 && (src[j + n] === "`" || src[j - 1] === "`")) {
        let k = j;
        while (src[k] === "`") k++;
        j = src.indexOf(fence, k);
      }
      if (j < 0) {
        text += fence;
        i += n;
        continue;
      }
      let s = src.slice(i + n, j).replace(/\n/g, " ");
      if (s.length > 2 && s.startsWith(" ") && s.endsWith(" ") && s.trim()) s = s.slice(1, -1);
      flush();
      out.push({ t: "code", s });
      i = j + n;
      continue;
    }
    if (c === "*" || c === "_" || c === "~") {
      let n = 1;
      while (src[i + n] === c) n++;
      const before = i > 0 ? src[i - 1] : undefined;
      const after = src[i + n];
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      if (c === "~" && n !== 2) {
        text += src.slice(i, i + n);
        i += n;
        continue;
      }
      const open = c === "_" ? left && (!right || isPunct(before)) : left;
      const close = c === "_" ? right && (!left || isPunct(after)) : right;
      flush();
      out.push({ t: "delim", ch: c, n, open, close });
      i += n;
      continue;
    }
    if (c === "<") {
      const m = /^<((?:https?|mailto):[^\s<>]*)>/i.exec(src.slice(i));
      if (m) {
        flush();
        out.push({ t: "link", href: m[1]!, kids: [{ t: "text", s: m[1]! }] });
        i += m[0].length;
        continue;
      }
    }
    if (
      (c === "h" || c === "H" || c === "m" || c === "M") &&
      !/[\p{L}\p{N}]/u.test(src[i - 1] ?? "")
    ) {
      const m = URL_RE.exec(src.slice(i));
      if (m) {
        let url = m[0];
        // A closing paren only belongs to the URL when it is balanced.
        while (url.endsWith(")") && url.split("(").length < url.split(")").length)
          url = url.slice(0, -1);
        flush();
        out.push({ t: "link", href: url, kids: [{ t: "text", s: url }] });
        i += url.length;
        continue;
      }
    }
    if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      flush();
      const image = c === "!";
      brackets.push(out.length);
      out.push({ t: "bracket", image, active: true });
      i += image ? 2 : 1;
      continue;
    }
    if (c === "]") {
      const at = brackets.pop();
      const opener = at === undefined ? undefined : out[at];
      const dest =
        opener && opener.t === "bracket" && opener.active ? linkDest(src, i + 1) : undefined;
      if (at === undefined || !opener || opener.t !== "bracket" || !dest) {
        text += "]";
        i++;
        continue;
      }
      flush();
      const kids = processEmphasis(out.splice(at + 1));
      out.pop(); // the bracket
      if (opener.image) {
        // Inline images have no place in runs: keep them as a link to the image.
        const alt = flatten(kids, {})
          .map((r) => r.text)
          .join("");
        out.push({ t: "link", href: dest.href, kids: [{ t: "text", s: alt || dest.href }] });
      } else {
        out.push({ t: "link", href: dest.href, kids });
        // No links inside links: earlier openers become text.
        for (const b of brackets) {
          const o = out[b];
          if (o?.t === "bracket" && !o.image) o.active = false;
        }
      }
      i = dest.end;
      continue;
    }
    text += c;
    i++;
  }
  flush();
  return out;
}

/** `(dest "title")` starting at `i`; returns the destination and the index after `)`. */
function linkDest(src: string, i: number): { href: string; end: number } | undefined {
  if (src[i] !== "(") return undefined;
  let j = i + 1;
  while (src[j] === " ") j++;
  let href = "";
  if (src[j] === "<") {
    const k = src.indexOf(">", j);
    if (k < 0 || src.slice(j, k).includes("\n")) return undefined;
    href = src.slice(j + 1, k);
    j = k + 1;
  } else {
    let depth = 0;
    while (j < src.length) {
      const c = src[j]!;
      if (c === "\\" && src[j + 1] !== undefined && ESCAPABLE.test(src[j + 1]!)) {
        href += src[j + 1];
        j += 2;
        continue;
      }
      if (/\s/.test(c)) break;
      if (c === "(") depth++;
      if (c === ")") {
        if (depth === 0) break;
        depth--;
      }
      href += c;
      j++;
    }
  }
  while (src[j] === " ") j++;
  const q = src[j];
  if (q === '"' || q === "'") {
    j++;
    while (j < src.length && src[j] !== q) j += src[j] === "\\" ? 2 : 1;
    if (src[j] !== q) return undefined;
    j++;
    while (src[j] === " ") j++;
  }
  if (src[j] !== ")") return undefined;
  return { href, end: j + 1 };
}

/** CommonMark's delimiter algorithm, simplified: pairs `*`/`_` runs into italic/bold, `~~` into strike. */
function processEmphasis(nodes: Node[]): Node[] {
  for (;;) {
    let c = -1;
    let o = -1;
    for (let i = 0; i < nodes.length && o < 0; i++) {
      const closer = nodes[i]!;
      if (closer.t !== "delim" || !closer.close || closer.n === 0) continue;
      for (let j = i - 1; j >= 0; j--) {
        const opener = nodes[j]!;
        if (opener.t !== "delim" || !opener.open || opener.ch !== closer.ch || opener.n === 0)
          continue;
        if (
          closer.ch !== "~" &&
          (opener.close || closer.open) &&
          (opener.n + closer.n) % 3 === 0 &&
          !(opener.n % 3 === 0 && closer.n % 3 === 0)
        )
          continue;
        c = i;
        o = j;
        break;
      }
      if (o < 0) closer.close = false;
    }
    if (o < 0) break;
    const opener = nodes[o] as Extract<Node, { t: "delim" }>;
    const closer = nodes[c] as Extract<Node, { t: "delim" }>;
    const use = opener.ch === "~" ? 2 : opener.n >= 2 && closer.n >= 2 ? 2 : 1;
    const mark = opener.ch === "~" ? "strike" : use === 2 ? "bold" : "italic";
    opener.n -= use;
    closer.n -= use;
    const kids = nodes.slice(o + 1, c);
    const replace: Node[] = [];
    if (opener.n > 0) replace.push(opener);
    replace.push({ t: "wrap", mark, kids });
    if (closer.n > 0) replace.push(closer);
    nodes.splice(o, c - o + 1, ...replace);
  }
  return nodes;
}

function flatten(nodes: readonly Node[], marks: Marks): Run[] {
  const out: Run[] = [];
  for (const n of nodes) {
    switch (n.t) {
      case "text":
        out.push(run(n.s, marks));
        break;
      case "delim":
        out.push(run(n.ch.repeat(n.n), marks));
        break;
      case "bracket":
        out.push(run(n.image ? "![" : "[", marks));
        break;
      case "code":
        out.push(run(n.s, { ...marks, code: true }));
        break;
      case "wrap":
        out.push(...flatten(n.kids, { ...marks, [n.mark]: true }));
        break;
      case "link":
        out.push(...flatten(n.kids, { ...marks, link: n.href }));
        break;
    }
  }
  return out;
}

// ------------------------------------------------------------------ inline: write

const MARK_DELIM = { bold: "**", italic: "*", strike: "~~" } as const;
type DelimMark = keyof typeof MARK_DELIM;
const DELIM_MARKS: DelimMark[] = ["bold", "italic", "strike"];

/** Backslash-escapes characters that would otherwise be read as Markdown syntax. */
export function escapeInline(s: string): string {
  return s
    .replace(/[\\`*_[\]~<|]/g, "\\$&")
    .replace(/\b(https?|mailto):/gi, "$1\\:")
    .replace(/\n/g, "\\\n");
}

function codeSpan(s: string): string {
  // A code span cannot hold a newline; split around it (as a line break).
  if (s.includes("\n"))
    return s
      .split("\n")
      .map((part) => (part ? codeSpan(part) : ""))
      .join("\\\n");
  let longest = 0;
  for (const m of s.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const fence = "`".repeat(longest + 1);
  const pad =
    s.startsWith("`") || s.endsWith("`") || (s.startsWith(" ") && s.endsWith(" ") && s.trim())
      ? " "
      : "";
  return fence + pad + s + pad + fence;
}

function linkTarget(href: string): string {
  if (/[\s<>]/.test(href)) return `<${href.replace(/[<>]/g, encodeURIComponent)}>`;
  return href.replace(/[\\()]/g, "\\$&");
}

type Tok = { k: "open" | "close"; m: DelimMark } | { k: "text"; s: string; raw: boolean };

/** Inline Markdown for runs. */
export function inlineToMarkdown(runs: readonly Run[]): string {
  let out = "";
  let i = 0;
  while (i < runs.length) {
    const link = runs[i]!.link;
    let j = i;
    while (j < runs.length && runs[j]!.link === link) j++;
    const group = runs.slice(i, j);
    if (link === undefined) out += marksToMarkdown(group);
    else {
      const only = group.length === 1 ? group[0]! : undefined;
      if (
        only &&
        only.text === link &&
        !only.bold &&
        !only.italic &&
        !only.strike &&
        !only.code &&
        /^(https?|mailto):[^\s<>]*$/i.test(link)
      )
        out += `<${link}>`;
      else out += `[${marksToMarkdown(group)}](${linkTarget(link)})`;
    }
    i = j;
  }
  return out;
}

function marksToMarkdown(runs: readonly Run[]): string {
  const toks: Tok[] = [];
  const stack: DelimMark[] = [];
  runs.forEach((r, idx) => {
    const want = DELIM_MARKS.filter((m) => r[m]);
    // Close from the top down to the lowest mark this run does not have.
    const low = stack.findIndex((m) => !want.includes(m));
    if (low >= 0) while (stack.length > low) toks.push({ k: "close", m: stack.pop()! });
    // Open missing marks, the longest-lasting first (fewer reopenings).
    const persists = (m: DelimMark) => {
      let n = 0;
      for (let k = idx; k < runs.length && runs[k]![m]; k++) n += runs[k]!.text.length;
      return n;
    };
    for (const m of want
      .filter((x) => !stack.includes(x))
      .sort((a, b) => persists(b) - persists(a))) {
      stack.push(m);
      toks.push({ k: "open", m });
    }
    toks.push(
      r.code ? { k: "text", s: codeSpan(r.text), raw: true } : { k: "text", s: r.text, raw: false },
    );
  });
  while (stack.length) toks.push({ k: "close", m: stack.pop()! });

  // Delimiters must touch text: move whitespace out across open and close runs.
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.k !== "text" || t.raw) continue;
    const lead = /^\s+/.exec(t.s)?.[0];
    if (lead && toks[i - 1]?.k === "open") {
      let k = i;
      while (toks[k - 1]?.k === "open") k--;
      t.s = t.s.slice(lead.length);
      toks.splice(k, 0, { k: "text", s: lead, raw: false });
      i++;
    }
    const trail = /\s+$/.exec(t.s)?.[0];
    if (trail && t.s.length > 0 && toks[i + 1]?.k === "close") {
      let k = i + 1;
      while (toks[k]?.k === "close") k++;
      t.s = t.s.slice(0, t.s.length - trail.length);
      toks.splice(k, 0, { k: "text", s: trail, raw: false });
    }
  }
  // Drop empty open/close pairs left behind.
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < toks.length - 1; i++) {
      const a = toks[i]!;
      const b = toks[i + 1]!;
      if (a.k === "text" && !a.s) {
        toks.splice(i, 1);
        changed = true;
        break;
      }
      if (a.k === "open" && b.k === "close" && a.m === b.m) {
        toks.splice(i, 2);
        changed = true;
        break;
      }
    }
  }
  return toks
    .map((t) => (t.k === "text" ? (t.raw ? t.s : escapeInline(t.s)) : MARK_DELIM[t.m]))
    .join("");
}

// ------------------------------------------------------------------ paragraphs

const LIST_LINE = /^([ \t]*)(?:([-*+])|(\d{1,9})[.)])[ \t]+(.*)$/;

function indentLevel(ws: string): ListLevel {
  let cols = 0;
  for (const c of ws) cols += c === "\t" ? 2 : 1;
  return Math.min(3, Math.floor(cols / 2)) as ListLevel;
}

/**
 * Text-box Markdown to paragraphs: one paragraph per non-blank line. List
 * markers ("- ", "* ", "1. ") make list paragraphs; indent sets their level.
 */
export function parseParagraphs(src: string): Paragraph[] {
  const out: Paragraph[] = [];
  for (const line of src.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) continue;
    const m = LIST_LINE.exec(line);
    if (m) {
      const p: Paragraph = { runs: parseInline(m[4]!), list: m[2] ? "bullet" : "number" };
      const level = indentLevel(m[1]!);
      if (level) p.level = level;
      out.push(p);
    } else out.push({ runs: parseInline(line.trim()) });
  }
  return out;
}

/** Paragraphs to text-box Markdown (one line each); numbered items count per level. */
export function paragraphsToMarkdown(ps: readonly Paragraph[]): string {
  const counters = [0, 0, 0, 0];
  return ps
    .map((p) => {
      const text = inlineToMarkdown(p.runs);
      if (!p.list) {
        counters.fill(0);
        // A plain line that looks like a list item keeps its marker literal.
        return text
          .replace(/^[-+](?=[ \t])/, "\\$&")
          .replace(/^(\d{1,9})([.)])(?=[ \t])/, "$1\\$2");
      }
      const level = p.level ?? 0;
      for (let l = level + 1; l < 4; l++) counters[l] = 0;
      let marker = "-";
      if (p.list === "number") marker = `${++counters[level]!}.`;
      else counters[level] = 0;
      return `${"  ".repeat(level)}${marker} ${text}`;
    })
    .join("\n");
}

/** Numbers shown for numbered paragraphs (0 for others): counts per level, reset by other paragraphs. */
export function listNumbers(ps: readonly Paragraph[]): number[] {
  const counters = [0, 0, 0, 0];
  return ps.map((p) => {
    if (p.list !== "number") {
      if (!p.list) counters.fill(0);
      else for (let l = p.level ?? 0; l < 4; l++) counters[l] = 0;
      return 0;
    }
    const level = p.level ?? 0;
    for (let l = level + 1; l < 4; l++) counters[l] = 0;
    return ++counters[level]!;
  });
}

/** Plain text as paragraphs (no Markdown parsing). */
export const textParagraphs = (text: string): Paragraph[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => l.length)
    .map((l) => ({ runs: l ? [{ text: l }] : [] }));
