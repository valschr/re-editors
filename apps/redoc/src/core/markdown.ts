// Markdown <-> blocks and runs. A CommonMark subset plus GFM tables, task
// items, strikethrough and bare URLs. Written for round trips: blocks ->
// Markdown -> blocks gives the same blocks, except for the lossy cases listed
// in DESIGN.md (edge whitespace inside marks, table header off, ...).

import {
  type Block,
  type HeadingLevel,
  isListBlock,
  type ListLevel,
  listNumbers,
  type Marks,
  type Run,
} from "./model.ts";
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

// ------------------------------------------------------------------ blocks: parse

/** A parsed block; `id` is "" unless the Markdown carried an id comment. */
export interface ParsedMarkdown {
  blocks: Block[];
  /** From a `<!-- title: ... -->` line, as written by read(). */
  title?: string;
}

const ID = "[a-z][a-z0-9-]{0,31}";
const TRAILING_ID = new RegExp(`\\s*<!--\\s*(${ID})\\s*-->\\s*$`);
const LINE_ID = new RegExp(`^\\s*<!--\\s*(${ID})(:\\s*empty)?\\s*-->\\s*$`);
/** Matches the id comments read() adds; operations reject Markdown that contains them. */
export const ID_COMMENT = new RegExp(`<!--\\s*${ID}(:\\s*empty)?\\s*-->`);

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^(\s*)([-+*]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const QUOTE = /^ {0,3}>/;
const IMAGE =
  /^\s*!\[((?:[^\]\\]|\\.)*)\]\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\)\s*$/;
const TABLE_DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const SETEXT = /^ {0,3}(=+|-+)\s*$/;

const indentOf = (line: string) => {
  let n = 0;
  for (const c of line) {
    if (c === " ") n++;
    else if (c === "\t") n += 4 - (n % 4);
    else break;
  }
  return n;
};

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cur);
      cur = "";
    } else cur += s[i];
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

/**
 * Cell Markdown to runs. In GFM tables `\|` is a pipe even inside code spans,
 * so it is swapped for a private-use placeholder before inline parsing.
 */
const cellRuns = (src: string): Run[] =>
  parseInline(src.replace(/<br\s*\/?>/gi, "\\\n").replace(/\\\|/g, "\uE000")).map((r) => ({
    ...r,
    text: r.text.replace(/\uE000/g, "|"),
  }));

/** Parses block Markdown. Id comments (as written by read()) set block ids; other blocks get id "". */
export function parseMarkdown(src: string): ParsedMarkdown {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  // Pull trailing id comments off lines outside code fences.
  const lineIds: (string | undefined)[] = [];
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[2]!.startsWith(fence) && !f[3]) fence = undefined;
      continue;
    }
    if (f) {
      fence = f[2]!;
      continue;
    }
    if (LINE_ID.test(line)) continue;
    const m = TRAILING_ID.exec(line);
    if (m) {
      lines[i] = line.slice(0, m.index);
      lineIds[i] = m[1];
    }
  }

  const blocks: Block[] = [];
  let title: string | undefined;
  let pendingId: string | undefined;
  // Open list items: marker indent and content column, one entry per level.
  let listStack: { indent: number; content: number }[] = [];

  const push = (b: Block, from: number, to: number) => {
    let id = pendingId;
    for (let k = from; k < to; k++) if (lineIds[k]) id = lineIds[k];
    blocks.push(id ? { ...b, id } : b);
    pendingId = undefined;
  };

  /** True when `line` starts a block that ends a paragraph. */
  const interrupts = (line: string, next: string | undefined) =>
    HEADING.test(line) ||
    FENCE.test(line) ||
    QUOTE.test(line) ||
    HR.test(line) ||
    LINE_ID.test(line) ||
    (LIST.test(line) && Boolean(LIST.exec(line)![4]?.trim() || /^\s*[-+*]\s*$/.test(line))) ||
    (line.includes("|") && next !== undefined && TABLE_DELIM.test(next) && next.includes("-"));

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const lineId = LINE_ID.exec(line);
    if (lineId) {
      if (lineId[2]) push({ id: lineId[1]!, type: "paragraph", runs: [] }, i, i);
      else pendingId = lineId[1];
      i++;
      continue;
    }
    const titleM = /^\s*<!--\s*title:\s*(.*?)\s*-->\s*$/.exec(line);
    if (titleM) {
      title = titleM[1]!;
      i++;
      continue;
    }
    const ind = indentOf(line);
    const inList = listStack.length > 0 && ind >= (listStack[listStack.length - 1]?.content ?? 0);
    if (!LIST.test(line) && !inList && ind < 4) listStack = [];

    // Fenced code.
    const f = FENCE.exec(line);
    if (f) {
      const marker = f[2]!;
      const strip = f[1]!.length;
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const g = FENCE.exec(lines[j]!);
        if (g && g[2]![0] === marker[0] && g[2]!.length >= marker.length && !g[3]) break;
        body.push(lines[j]!.replace(new RegExp(`^ {0,${strip}}`), ""));
        j++;
      }
      const lang = f[3]?.trim();
      push(
        { id: "", type: "code", ...(lang && { language: lang }), text: body.join("\n") },
        i,
        i + 1,
      );
      i = j + 1;
      continue;
    }

    const h = HEADING.exec(line);
    if (h) {
      const level = Math.min(3, h[1]!.length) as HeadingLevel;
      push({ id: "", type: "heading", level, runs: parseInline(h[2] ?? "") }, i, i + 1);
      i++;
      continue;
    }

    if (HR.test(line)) {
      push({ id: "", type: "divider" }, i, i + 1);
      i++;
      continue;
    }

    // GFM table: a header row followed by a delimiter row.
    const next = lines[i + 1];
    if (line.includes("|") && next !== undefined && TABLE_DELIM.test(next) && next.includes("-")) {
      const head = splitRow(line);
      const cols = head.length;
      const rows: Run[][][] = [head.map(cellRuns)];
      let j = i + 2;
      while (
        j < lines.length &&
        lines[j]!.trim() &&
        lines[j]!.includes("|") &&
        !LINE_ID.test(lines[j]!)
      ) {
        const cells = splitRow(lines[j]!).slice(0, cols);
        while (cells.length < cols) cells.push("");
        rows.push(cells.map(cellRuns));
        j++;
      }
      push({ id: "", type: "table", header: true, rows }, i, j);
      i = j;
      continue;
    }

    // Block quote: its lines, minus the markers, parsed as blocks of their own.
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      let j = i;
      while (j < lines.length) {
        const l = lines[j]!;
        if (QUOTE.test(l)) inner.push(l.replace(/^ {0,3}> ?/, ""));
        else if (
          l.trim() &&
          inner.length &&
          inner[inner.length - 1]!.trim() &&
          !interrupts(l, lines[j + 1])
        )
          inner.push(l); // lazy continuation
        else break;
        j++;
      }
      const parsed = parseMarkdown(inner.join("\n")).blocks;
      const start = blocks.length;
      if (!parsed.length) push({ id: "", type: "quote", runs: [] }, i, j);
      // Text inside a quote becomes quote blocks; code, tables and images stay as they are.
      for (const b of parsed)
        blocks.push("runs" in b ? { id: b.id, type: "quote", runs: b.runs } : b);
      // The quote's own id comment goes to its first block.
      let id = pendingId;
      for (let k = i; k < j; k++) if (lineIds[k]) id = lineIds[k];
      if (id && blocks[start] && !blocks[start]!.id) blocks[start] = { ...blocks[start]!, id };
      pendingId = undefined;
      i = j;
      continue;
    }

    const li = LIST.exec(line);
    if (li && (li[4] !== undefined || /^\s*([-+*]|\d{1,9}[.)])\s*$/.test(line))) {
      const markerIndent = indentOf(li[1]!);
      const marker = li[2]!;
      const spaces = li[3] ? indentOf(li[3]) : 1;
      const content = markerIndent + marker.length + (spaces > 4 ? 1 : spaces);
      while (listStack.length && markerIndent < listStack[listStack.length - 1]!.content) {
        const top = listStack.pop()!;
        if (markerIndent >= top.indent) break;
      }
      const level = Math.min(3, listStack.length) as ListLevel;
      listStack.push({ indent: markerIndent, content });
      let text = (li[4] ?? "").replace(/^\s+/, spaces > 4 ? " ".repeat(spaces - 1) : "");
      // Continuation lines: indented to the content, or lazy paragraph lines.
      let j = i + 1;
      while (j < lines.length) {
        const l = lines[j]!;
        if (!l.trim() || LIST.test(l) || interrupts(l, lines[j + 1]) || lineIds[j - 1]) break;
        text += "\n" + l.trim();
        j++;
      }
      const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(text);
      const ordered = /\d/.test(marker[0]!);
      if (task && !ordered) {
        const runs = parseInline(text.slice(task[0].length));
        push({ id: "", type: "todo", level, checked: task[1] !== " ", runs }, i, j);
      } else
        push({ id: "", type: ordered ? "number" : "bullet", level, runs: parseInline(text) }, i, j);
      i = j;
      continue;
    }

    const img = IMAGE.exec(line);
    if (img) {
      let src = img[2]!;
      if (src.startsWith("<")) src = src.slice(1, -1);
      const alt = img[1]!.replace(/\\(.)/g, "$1");
      const caption = img[3] === undefined ? [] : parseInline(img[3]);
      push(
        {
          id: "",
          type: "image",
          src,
          ...(alt && { alt }),
          ...(caption.length && { caption }),
        },
        i,
        i + 1,
      );
      i++;
      continue;
    }

    // Indented code (outside lists).
    if (ind >= 4 && !inList) {
      const body: string[] = [];
      let j = i;
      while (j < lines.length && (indentOf(lines[j]!) >= 4 || !lines[j]!.trim())) {
        body.push(lines[j]!.replace(/^( {4}|\t)/, ""));
        j++;
      }
      while (body.length && !body[body.length - 1]!.trim()) body.pop();
      push({ id: "", type: "code", text: body.join("\n") }, i, j);
      i = j;
      continue;
    }

    // Paragraph (or a setext heading).
    const para: string[] = [line.trim() === line ? line : line.replace(/^\s+/, "")];
    let j = i + 1;
    let setext: HeadingLevel | undefined;
    while (j < lines.length) {
      const l = lines[j]!;
      if (!l.trim()) break;
      const s = SETEXT.exec(l);
      if (s && !lineIds[j - 1]) {
        setext = s[1]![0] === "=" ? 1 : 2;
        j++;
        break;
      }
      if (interrupts(l, lines[j + 1]) || lineIds[j - 1]) break;
      para.push(l.replace(/^\s+/, ""));
      j++;
    }
    const runs = parseInline(para.join("\n").replace(/\s+$/, ""));
    push(
      setext
        ? { id: "", type: "heading", level: setext, runs }
        : { id: "", type: "paragraph", runs },
      i,
      j,
    );
    i = j;
  }
  return title === undefined ? { blocks } : { blocks, title };
}

// ------------------------------------------------------------------ blocks: write

/** Escapes what would start a block at the beginning of a line of text. */
function escapeLineStarts(md: string): string {
  return md
    .split("\n")
    .map((line) => {
      // Leading whitespace would be dropped or read as code; it is not kept.
      let l = line.replace(/^\s+/, "");
      if (/^#{1,6}(\s|$)/.test(l)) l = "\\" + l;
      else if (/^[-+](\s|$)/.test(l)) l = "\\" + l;
      else if (/^\d{1,9}[.)](\s|$)/.test(l)) l = l.replace(/^(\d+)([.)])/, "$1\\$2");
      else if (l.startsWith(">")) l = "\\" + l;
      else if (/^(=+|-+)\s*$/.test(l)) l = "\\" + l;
      else if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(l)) l = "\\" + l;
      return l;
    })
    .join("\n");
}

const textMd = (runs: readonly Run[]) =>
  escapeLineStarts(inlineToMarkdown(runs)).replace(/\s+$/, "");

export interface ToMarkdownOptions {
  /** Add each block's id as an HTML comment (read() output). */
  ids?: boolean;
}

function blockLines(b: Block, num: number, indent: string, ids: boolean): string {
  const tag = ids ? ` <!-- ${b.id} -->` : "";
  const lineTag = ids ? `<!-- ${b.id} -->\n` : "";
  switch (b.type) {
    case "heading": {
      const t = inlineToMarkdown(b.runs).replace(/\\\n/g, " ").replace(/\n/g, " ").trim();
      return `${"#".repeat(b.level)}${t ? " " + t.replace(/#+$/, (m) => "\\" + m) : ""}${tag}`;
    }
    case "paragraph": {
      const t = textMd(b.runs);
      if (!t) return ids ? `<!-- ${b.id}: empty -->` : "";
      return t + tag;
    }
    case "bullet":
    case "number":
    case "todo": {
      const marker =
        b.type === "number"
          ? `${num}. `
          : b.type === "todo"
            ? `- [${b.checked ? "x" : " "}] `
            : "- ";
      const pad = " ".repeat(b.type === "number" ? marker.length : 2);
      const t = textMd(b.runs).replace(/\n/g, "\n" + indent + pad);
      return `${indent}${marker}${t}`.replace(/\s+$/, "") + tag;
    }
    case "quote": {
      const t = textMd(b.runs);
      return (
        (t
          ? t
              .split("\n")
              .map((l) => `> ${l}`)
              .join("\n")
          : ">") + tag
      );
    }
    case "code": {
      let longest = 2;
      for (const m of b.text.matchAll(/^\s*(`{3,})/gm)) longest = Math.max(longest, m[1]!.length);
      const fence = "`".repeat(longest + 1);
      return `${lineTag}${fence}${b.language ?? ""}\n${b.text}${b.text ? "\n" : ""}${fence}`;
    }
    case "divider":
      return `---${tag}`;
    case "table": {
      const cols = Math.max(1, ...b.rows.map((r) => r.length));
      const cell = (runs: readonly Run[] | undefined) =>
        inlineToMarkdown(runs ?? [])
          .replace(/\\\n/g, "<br>")
          .replace(/\n/g, "<br>")
          .replace(/(?<!\\)\|/g, "\\|");
      const row = (r: readonly Run[][]) =>
        `| ${Array.from({ length: cols }, (_, c) => cell(r[c])).join(" | ")} |`;
      const [head = [], ...rest] = b.rows;
      return [lineTag + row(head), `|${" --- |".repeat(cols)}`, ...rest.map(row)].join("\n");
    }
    case "image": {
      const alt = (b.alt ?? "").replace(/[\\[\]]/g, "\\$&");
      const src = /[\s()<>]/.test(b.src) ? `<${b.src}>` : b.src;
      const caption = b.caption?.length
        ? ` "${inlineToMarkdown(b.caption).replace(/"/g, '\\"').replace(/\\\n/g, " ")}"`
        : "";
      return `![${alt}](${src}${caption})${tag}`;
    }
  }
}

/** Markdown for blocks. List items are joined by single newlines, other blocks by blank lines. */
export function blocksToMarkdown(blocks: readonly Block[], opts: ToMarkdownOptions = {}): string {
  const ids = opts.ids ?? false;
  const nums = listNumbers(blocks);
  const parts: string[] = [];
  // Content column of the open list item at each level (for nesting indents).
  let content: number[] = [];
  blocks.forEach((b, i) => {
    let indent = "";
    if (isListBlock(b)) {
      const level = Math.min(b.level, content.length);
      indent = " ".repeat(level === 0 ? 0 : content[level - 1]!);
      const markerLen = b.type === "number" ? `${nums[i]}. `.length : 2;
      content = content.slice(0, level);
      content[level] = indent.length + markerLen;
    } else content = [];
    const md = blockLines(b, nums[i]!, indent, ids);
    if (!md) return;
    const prev = blocks[i - 1];
    const sep = !parts.length ? "" : prev && isListBlock(prev) && isListBlock(b) ? "\n" : "\n\n";
    parts.push(sep + md);
  });
  return parts.join("");
}
