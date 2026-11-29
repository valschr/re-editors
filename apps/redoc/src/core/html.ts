// HTML <-> blocks for the clipboard. String based (core/ has no DOM): a small
// tolerant tokenizer builds a loose element tree, and a walker maps it to
// blocks by content, so wrappers like Google Docs' `<b id="docs-internal-guid">`
// around whole paragraphs do not matter.

import {
  type Block,
  type HeadingLevel,
  type ListLevel,
  type Marks,
  type Run,
  isListBlock,
  listNumbers,
} from "./model.ts";
import { normalize } from "./text.ts";

// ---------------------------------------------------------------------------
// Entities

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  sbquo: "‚",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  laquo: "«",
  raquo: "»",
  lsaquo: "‹",
  rsaquo: "›",
  copy: "©",
  reg: "®",
  trade: "™",
  bull: "•",
  middot: "·",
  deg: "°",
  times: "×",
  divide: "÷",
  plusmn: "±",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  sect: "§",
  para: "¶",
  dagger: "†",
  Dagger: "‡",
  prime: "′",
  Prime: "″",
  larr: "←",
  rarr: "→",
  uarr: "↑",
  darr: "↓",
  harr: "↔",
  le: "≤",
  ge: "≥",
  ne: "≠",
  asymp: "≈",
  minus: "−",
  infin: "∞",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  shy: "­",
  zwj: "‍",
  zwnj: "‌",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  iexcl: "¡",
  iquest: "¿",
};

// Browsers also accept these without the trailing semicolon (legacy HTML).
const LEGACY = new Set(["amp", "lt", "gt", "quot", "nbsp", "copy", "reg"]);

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(
    /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*)(;?)/g,
    (m, body: string, semi: string) => {
      if (body.startsWith("#")) {
        const hex = body[1] === "x" || body[1] === "X";
        const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
        const bad = !code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
        return bad ? "�" : String.fromCodePoint(code);
      }
      const v = ENTITIES[body];
      return v !== undefined && (semi || LEGACY.has(body)) ? v : m;
    },
  );
}

// ---------------------------------------------------------------------------
// Tokenizer and tree

interface El {
  name: string;
  attrs: Record<string, string>;
  children: HNode[];
}
type HNode = El | string;

type Token =
  | { kind: "text"; text: string }
  | { kind: "open"; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { kind: "close"; name: string };

/** Elements whose content is raw text up to the matching end tag. */
const RAW = new Set([
  "script",
  "style",
  "title",
  "textarea",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "noscript",
]);
const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const isSpace = (c: string | undefined) =>
  c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

function tokenize(html: string): Token[] {
  const out: Token[] = [];
  const n = html.length;
  let i = 0;
  const text = (s: string) => {
    if (s) out.push({ kind: "text", text: decodeEntities(s) });
  };
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      text(html.slice(i));
      break;
    }
    if (lt > i) text(html.slice(i, lt));
    i = lt;
    const next = html[lt + 1];
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
    } else if (next === "!" || next === "?") {
      // Doctype, CDATA, Word's conditional markers. Word's list bullets live
      // between `<![if !supportLists]>` and `<![endif]>`: drop them too.
      const end = html.indexOf(">", lt);
      const tag = html.slice(lt, end < 0 ? n : end + 1);
      if (/^<!\[if\s+!supportLists\]>$/i.test(tag)) {
        const stop = html.indexOf("<![endif]>", lt);
        i = stop < 0 ? n : stop + "<![endif]>".length;
      } else i = end < 0 ? n : end + 1;
    } else if (next === "/") {
      const m = /^<\/([a-zA-Z][^\s/>]*)[^>]*>?/.exec(html.slice(lt, lt + 256));
      if (m) {
        out.push({ kind: "close", name: m[1]!.toLowerCase() });
        i = lt + m[0].length;
      } else {
        const end = html.indexOf(">", lt);
        i = end < 0 ? n : end + 1;
      }
    } else if (next !== undefined && /[a-zA-Z]/.test(next)) {
      i = readTag(html, lt, out);
    } else {
      text("<");
      i = lt + 1;
    }
  }
  return out;
}

/** Reads a start tag at `lt` (plus raw text content for RAW elements); returns the next index. */
function readTag(html: string, lt: number, out: Token[]): number {
  const n = html.length;
  let i = lt + 1;
  while (i < n && !isSpace(html[i]) && html[i] !== "/" && html[i] !== ">") i++;
  const name = html.slice(lt + 1, i).toLowerCase();
  const attrs: Record<string, string> = {};
  let selfClosing = false;
  while (i < n) {
    while (i < n && isSpace(html[i])) i++;
    const c = html[i];
    if (c === ">") {
      i++;
      break;
    }
    if (c === "/") {
      selfClosing = true;
      i++;
      continue;
    }
    selfClosing = false;
    const start = i;
    while (i < n && !isSpace(html[i]) && html[i] !== "=" && html[i] !== ">" && html[i] !== "/") i++;
    // A lone "=" or similar junk: always make progress.
    if (i === start) i++;
    const attr = html.slice(start, i).toLowerCase();
    let value = "";
    let j = i;
    while (j < n && isSpace(html[j])) j++;
    if (html[j] === "=") {
      j++;
      while (j < n && isSpace(html[j])) j++;
      const q = html[j];
      if (q === '"' || q === "'") {
        const end = html.indexOf(q, j + 1);
        value = html.slice(j + 1, end < 0 ? n : end);
        i = end < 0 ? n : end + 1;
      } else {
        const s = j;
        while (j < n && !isSpace(html[j]) && html[j] !== ">") j++;
        value = html.slice(s, j);
        i = j;
      }
    }
    if (attr && !(attr in attrs)) attrs[attr] = decodeEntities(value);
  }
  out.push({ kind: "open", name, attrs, selfClosing });
  if (RAW.has(name) && !selfClosing) {
    const lower = html.toLowerCase();
    const end = lower.indexOf(`</${name}`, i);
    const body = html.slice(i, end < 0 ? n : end);
    // Only these hold text that may matter; the rest is skipped by the walker anyway.
    if (body) out.push({ kind: "text", text: name === "textarea" ? decodeEntities(body) : body });
    out.push({ kind: "close", name });
    if (end < 0) return n;
    const gt = html.indexOf(">", end);
    return gt < 0 ? n : gt + 1;
  }
  return i;
}

/** Elements an open <p> may not contain: opening one closes the paragraph. */
const CLOSES_P = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "div",
  "dl",
  "fieldset",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

function buildTree(tokens: readonly Token[]): El {
  const root: El = { name: "#root", attrs: {}, children: [] };
  const stack: El[] = [root];
  /** Closes up to and including the nearest open element in `targets`, unless a boundary comes first. */
  const closeTo = (targets: readonly string[], boundaries: readonly string[]) => {
    for (let k = stack.length - 1; k > 0; k--) {
      const name = stack[k]!.name;
      if (targets.includes(name)) {
        stack.length = k;
        return;
      }
      if (boundaries.includes(name)) return;
    }
  };
  for (const t of tokens) {
    const top = stack[stack.length - 1]!;
    if (t.kind === "text") top.children.push(t.text);
    else if (t.kind === "close") {
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k]!.name === t.name) {
          stack.length = k;
          break;
        }
    } else {
      const name = t.name;
      // Implied end tags, so sloppy HTML (`<li>a<li>b`, `<p>a<p>b`) nests sensibly.
      if (name === "li") closeTo(["li"], ["ul", "ol", "menu", "table"]);
      else if (name === "td" || name === "th") closeTo(["td", "th"], ["tr", "table"]);
      else if (name === "tr") closeTo(["tr"], ["table", "thead", "tbody", "tfoot"]);
      else if (name === "thead" || name === "tbody" || name === "tfoot")
        closeTo(["thead", "tbody", "tfoot"], ["table"]);
      else if (name === "dt" || name === "dd") closeTo(["dt", "dd"], ["dl"]);
      if (CLOSES_P.has(name))
        closeTo(["p"], ["td", "th", "li", "table", "caption", "button", "dd", "dt"]);
      const el: El = { name, attrs: t.attrs, children: [] };
      stack[stack.length - 1]!.children.push(el);
      if (!t.selfClosing && !VOID.has(name)) stack.push(el);
    }
  }
  return root;
}

// ---------------------------------------------------------------------------
// Walker: element tree -> blocks

/** Elements whose content is never document text. */
const SKIP = new Set([
  "script",
  "style",
  "head",
  "title",
  "template",
  "noscript",
  "iframe",
  "svg",
  "math",
  "object",
  "canvas",
  "video",
  "audio",
  "select",
  "button",
  "textarea",
]);

/** Block-level elements: a block boundary before and after them. */
const BLOCK = new Set([
  ...CLOSES_P,
  "html",
  "body",
  "center",
  "dd",
  "dt",
  "figcaption",
  "hgroup",
  "legend",
  "li",
  "summary",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "caption",
]);

type Tpl = (runs: Run[]) => Block;
interface Ctx {
  marks: Marks;
  /** Block made from text found here. */
  tpl: Tpl;
  /** Inside a list item: nested paragraphs join with "\n" instead of making blocks. */
  flat: boolean;
  /** Number of enclosing ul/ol. */
  depth: number;
  list: "ul" | "ol";
}

const paragraphTpl: Tpl = (runs) => ({ id: "", type: "paragraph", runs });
const quoteTpl: Tpl = (runs) => ({ id: "", type: "quote", runs });

const clampLevel = (n: number): ListLevel => Math.max(0, Math.min(3, n)) as ListLevel;
const classes = (el: El): string[] => (el.attrs.class ?? "").split(/\s+/).filter(Boolean);

function parseStyle(style: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!style) return out;
  for (const decl of style.split(";")) {
    const c = decl.indexOf(":");
    if (c > 0)
      out.set(
        decl.slice(0, c).trim().toLowerCase(),
        decl
          .slice(c + 1)
          .trim()
          .toLowerCase(),
      );
  }
  return out;
}

/** href kept as a link: http(s), mailto, tel, anchors and relative URLs. */
export function safeHref(href: string | undefined): string | undefined {
  const clean = href?.trim();
  if (!clean) return undefined;
  // Browsers ignore control characters and whitespace inside a scheme ("java\tscript:").
  const probe = Array.from(clean)
    .filter((c) => c.charCodeAt(0) > 0x20)
    .join("");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(probe)?.[1]?.toLowerCase();
  if (scheme && !["http", "https", "mailto", "tel"].includes(scheme)) return undefined;
  return clean;
}

function safeImageSrc(src: string | undefined): string | undefined {
  const clean = src?.trim();
  return clean && /^(https?:|data:image\/)/i.test(clean) ? clean : undefined;
}

function marksFor(el: El, base: Marks): Marks {
  const m: Marks = { ...base };
  switch (el.name) {
    case "b":
    case "strong":
      m.bold = true;
      break;
    case "i":
    case "em":
      m.italic = true;
      break;
    case "s":
    case "strike":
    case "del":
      m.strike = true;
      break;
    case "code":
    case "kbd":
    case "samp":
    case "tt":
      m.code = true;
      break;
    case "a": {
      const href = safeHref(el.attrs.href);
      if (href) m.link = href;
      break;
    }
  }
  // Inline styles win over the tag: Google Docs wraps everything in
  // <b style="font-weight:normal">, and marks text with styled spans.
  const style = parseStyle(el.attrs.style);
  const weight = style.get("font-weight");
  if (weight) {
    if (/^(bold|bolder|[6-9]00)$/.test(weight)) m.bold = true;
    else if (/^(normal|lighter|[1-5]00)$/.test(weight)) delete m.bold;
  }
  const fontStyle = style.get("font-style");
  if (fontStyle) {
    if (/italic|oblique/.test(fontStyle)) m.italic = true;
    else if (fontStyle === "normal") delete m.italic;
  }
  const deco = style.get("text-decoration-line") ?? style.get("text-decoration");
  if (deco) {
    if (deco.includes("line-through")) m.strike = true;
    else if (deco.includes("none")) delete m.strike;
  }
  const family = style.get("font-family");
  if (family && /monospace|courier|consolas|menlo|monaco/.test(family)) m.code = true;
  return m;
}

function imageOf(el: El): BlockOfImage | undefined {
  const src = safeImageSrc(el.attrs.src);
  if (!src) return undefined;
  const img: BlockOfImage = { id: "", type: "image", src };
  const alt = el.attrs.alt?.trim();
  if (alt) img.alt = alt;
  return img;
}
type BlockOfImage = Extract<Block, { type: "image" }>;

function findEl(el: El, pred: (e: El) => boolean, skip?: (e: El) => boolean): El | undefined {
  for (const c of el.children) {
    if (typeof c === "string") continue;
    if (pred(c)) return c;
    if (skip?.(c)) continue;
    const found = findEl(c, pred, skip);
    if (found) return found;
  }
  return undefined;
}

const isList = (e: El) => e.name === "ul" || e.name === "ol";

/** Checkbox state of a task-list item (GitHub, Notion, Google Docs), or undefined. */
function todoState(li: El): { checked: boolean } | undefined {
  if (li.attrs.role === "checkbox" || "aria-checked" in li.attrs)
    return { checked: li.attrs["aria-checked"] === "true" };
  const box = findEl(
    li,
    (e) =>
      (e.name === "input" && e.attrs.type?.toLowerCase() === "checkbox") ||
      classes(e).some((c) => c === "checkbox-on" || c === "checkbox-off"),
    isList,
  );
  if (box)
    return {
      checked: box.name === "input" ? "checked" in box.attrs : classes(box).includes("checkbox-on"),
    };
  if (classes(li).includes("task-list-item")) return { checked: false };
  return undefined;
}

function itemTpl(li: El, ctx: Ctx): Tpl {
  const aria = parseInt(li.attrs["aria-level"] ?? "", 10);
  const level = clampLevel(aria > 0 ? aria - 1 : ctx.depth - 1);
  const todo = todoState(li);
  if (todo) return (runs) => ({ id: "", type: "todo", level, checked: todo.checked, runs });
  const listStyle = parseStyle(li.attrs.style).get("list-style-type");
  let type: "bullet" | "number" = ctx.list === "ol" ? "number" : "bullet";
  if (listStyle && /^(disc|circle|square)$/.test(listStyle)) type = "bullet";
  else if (listStyle && /decimal|alpha|roman|latin|greek/.test(listStyle)) type = "number";
  return (runs) => ({ id: "", type, level, runs });
}

function langOf(el: El): string | undefined {
  const m = /(?:^|\s)(?:language|lang)-(\S+)/.exec(el.attrs.class ?? "");
  return m?.[1] ?? el.attrs["data-language"] ?? el.attrs["data-lang"] ?? undefined;
}

/** Text of a subtree with whitespace kept; <br> and line-like blocks give newlines. */
function rawText(node: HNode): string {
  if (typeof node === "string") return node;
  if (SKIP.has(node.name)) return "";
  if (node.name === "br") return "\n";
  const inner = node.children.map(rawText).join("");
  // Editors like VS Code copy one <div> per line.
  if ((node.name === "div" || node.name === "p") && !inner.endsWith("\n")) return inner + "\n";
  return inner;
}

function codeOf(el: El): Block {
  const code = el.children.find((c): c is El => typeof c !== "string" && c.name === "code");
  const language = langOf(el) ?? (code && langOf(code));
  let text = el.children.map(rawText).join("").replace(/\r\n?/g, "\n").replace(/ /g, " ");
  // The HTML parser drops a newline right after <pre>.
  const first = el.children[0];
  if (typeof first === "string" && first.startsWith("\n")) text = text.slice(1);
  if (text.endsWith("\n")) text = text.slice(0, -1);
  return language ? { id: "", type: "code", language, text } : { id: "", type: "code", text };
}

/** A container rendering monospace with preserved whitespace (VS Code's clipboard HTML). */
function isCodeContainer(el: El): boolean {
  if (el.name !== "div") return false;
  const style = parseStyle(el.attrs.style);
  return (
    (style.get("white-space") ?? "").startsWith("pre") &&
    /monospace|courier|consolas|menlo|monaco/.test(style.get("font-family") ?? "")
  );
}

class Walker {
  blocks: Block[] = [];
  private buf: Run[] = [];
  private bufTpl: Tpl | undefined;

  /** `cell`: collect one run list (table cells, captions); blocks join with a space. */
  constructor(private readonly cell = false) {}

  private endsWithSpace(): boolean {
    const last = this.buf[this.buf.length - 1];
    return !last || /[ \n]$/.test(last.text);
  }

  text(raw: string, ctx: Ctx): void {
    let t = raw.replace(/[ \t\n\r\f]+/g, " ");
    if (this.endsWithSpace()) t = t.replace(/^ /, "");
    t = t.replace(/ /g, " ");
    if (!t) return;
    this.bufTpl ??= ctx.tpl;
    this.buf.push({ text: t, ...ctx.marks });
  }

  private lineBreak(ctx: Ctx): void {
    // Spaces before a line break are invisible in HTML.
    this.trimEnd(/ +$/);
    this.bufTpl ??= ctx.tpl;
    this.buf.push({ text: "\n", ...ctx.marks });
  }

  private trimEnd(re: RegExp): void {
    while (this.buf.length) {
      const last = this.buf[this.buf.length - 1]!;
      const text = last.text.replace(re, "");
      if (text) {
        this.buf[this.buf.length - 1] = { ...last, text };
        return;
      }
      this.buf.pop();
    }
  }

  /** A soft block boundary: separates text without ending the block. */
  private join(sep: string): void {
    this.trimEnd(/ +$/);
    if (this.buf.length && !this.endsWithSpace()) this.buf.push({ text: sep });
  }

  flush(): void {
    const tpl = this.bufTpl;
    this.bufTpl = undefined;
    const runs = this.takeRuns();
    if (tpl && runs.length) this.blocks.push(tpl(runs));
  }

  /** The buffered runs, trimmed and normalized; empties the buffer. */
  takeRuns(): Run[] {
    this.trimEnd(/[ \n]+$/);
    const runs = this.buf;
    this.buf = [];
    while (runs.length) {
      const text = runs[0]!.text.replace(/^[ \n]+/, "");
      if (text) {
        runs[0] = { ...runs[0]!, text };
        break;
      }
      runs.shift();
    }
    return normalize(runs);
  }

  private children(el: El, ctx: Ctx): void {
    for (const c of el.children) this.walk(c, ctx);
  }

  walk(node: HNode, ctx: Ctx): void {
    if (typeof node === "string") return this.text(node, ctx);
    const name = node.name;
    if (SKIP.has(name)) return;
    const inner: Ctx = { ...ctx, marks: marksFor(node, ctx.marks) };
    if (name === "br") return this.lineBreak(inner);

    if (this.cell) {
      if (BLOCK.has(name) || name === "img") {
        this.join(" ");
        this.children(node, inner);
        this.join(" ");
      } else this.children(node, inner);
      return;
    }

    switch (name) {
      case "hr":
        this.flush();
        this.blocks.push({ id: "", type: "divider" });
        return;
      case "img": {
        const img = imageOf(node);
        if (img) {
          this.flush();
          this.blocks.push(img);
        }
        return;
      }
      case "pre":
        this.flush();
        this.blocks.push(codeOf(node));
        return;
      case "table": {
        this.flush();
        const table = tableOf(node, inner.marks);
        if (table) this.blocks.push(table);
        return;
      }
      case "figure": {
        const imgEl = findEl(node, (e) => e.name === "img");
        const img = imgEl && imageOf(imgEl);
        if (!img) break;
        this.flush();
        const cap = findEl(node, (e) => e.name === "figcaption");
        const caption = cap ? runsOf(cap, inner.marks) : [];
        if (caption.length) img.caption = caption;
        this.blocks.push(img);
        return;
      }
      case "ul":
      case "ol":
        this.flush();
        this.children(node, { ...inner, flat: false, depth: ctx.depth + 1, list: name });
        this.flush();
        return;
      case "li":
        this.flush();
        this.children(node, { ...inner, flat: true, tpl: itemTpl(node, ctx) });
        this.flush();
        return;
      case "blockquote":
        if (ctx.flat) break;
        this.flush();
        this.children(node, { ...inner, tpl: quoteTpl });
        this.flush();
        return;
      case "div":
        if (!isCodeContainer(node)) break;
        this.flush();
        this.blocks.push(codeOf({ ...node, name: "pre" }));
        return;
      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        if (ctx.flat) break;
        const level = Math.min(3, Number(name[1])) as HeadingLevel;
        this.flush();
        this.children(node, {
          ...inner,
          tpl: (runs) => ({ id: "", type: "heading", level, runs }),
        });
        this.flush();
        return;
      }
    }

    if (BLOCK.has(name)) {
      if (ctx.flat) {
        this.join("\n");
        this.children(node, inner);
        this.join("\n");
      } else {
        this.flush();
        this.children(node, inner);
        this.flush();
      }
      return;
    }
    this.children(node, inner);
  }
}

const rootCtx = (marks: Marks = {}): Ctx => ({
  marks,
  tpl: paragraphTpl,
  flat: false,
  depth: 0,
  list: "ul",
});

/** Inline content of an element as one run list (block children join with a space). */
function runsOf(el: El, marks: Marks): Run[] {
  const w = new Walker(true);
  const ctx = rootCtx(marks);
  for (const c of el.children) w.walk(c, ctx);
  return w.takeRuns();
}

function tableOf(table: El, marks: Marks): Block | undefined {
  const rows: { cells: El[]; head: boolean }[] = [];
  const isCell = (c: HNode): c is El =>
    typeof c !== "string" && (c.name === "td" || c.name === "th");
  const collect = (node: El, head: boolean) => {
    // Cells outside any <tr> form an implied row.
    let loose: El[] = [];
    const flushLoose = () => {
      if (loose.length) rows.push({ cells: loose, head });
      loose = [];
    };
    for (const c of node.children) {
      if (typeof c === "string") continue;
      if (c.name === "tr") {
        flushLoose();
        rows.push({ cells: c.children.filter(isCell), head });
      } else if (c.name === "thead") {
        flushLoose();
        collect(c, true);
      } else if (c.name === "tbody" || c.name === "tfoot") {
        flushLoose();
        collect(c, head);
      } else if (isCell(c)) loose.push(c);
    }
    flushLoose();
  };
  collect(table, false);
  if (!rows.length) return undefined;
  const grid: Run[][][] = rows.map(({ cells }) =>
    cells.flatMap((cell) => {
      const span = Math.min(50, Math.max(1, parseInt(cell.attrs.colspan ?? "1", 10) || 1));
      return [runsOf(cell, marks), ...Array.from({ length: span - 1 }, () => [] as Run[])];
    }),
  );
  const width = Math.max(...grid.map((r) => r.length));
  if (!width) return undefined;
  for (const row of grid) while (row.length < width) row.push([]);
  const first = rows[0]!;
  const header =
    first.head || (first.cells.length > 0 && first.cells.every((c) => c.name === "th"));
  return { id: "", type: "table", header, rows: grid };
}

/**
 * Parses clipboard HTML into blocks (ids empty; the document assigns them).
 * Tolerant of broken markup; unknown elements count by their content.
 */
export function htmlToBlocks(html: string): Block[] {
  const root = buildTree(tokenize(html));
  const w = new Walker();
  w.walk(root, rootCtx());
  w.flush();
  return w.blocks;
}

// ---------------------------------------------------------------------------
// Blocks -> HTML

const escText = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string): string => escText(s).replace(/"/g, "&quot;");

/** Text in a run: newlines as <br>, runs of spaces kept with &nbsp; (HTML collapses them). */
const inlineText = (s: string): string =>
  escText(s)
    .replace(/ {2,}/g, (m) => Array.from(m, (_, k) => (k % 2 ? "&nbsp;" : " ")).join(""))
    .replace(/\n/g, "<br>");

function markedHtml(r: Run): string {
  let s = inlineText(r.text);
  if (r.code) s = `<code>${s}</code>`;
  if (r.strike) s = `<s>${s}</s>`;
  if (r.italic) s = `<em>${s}</em>`;
  if (r.bold) s = `<strong>${s}</strong>`;
  return s;
}

/** Inline HTML for runs: strong, em, s, code and a; adjacent runs with one link share one <a>. */
export function runsToHtml(runs: readonly Run[]): string {
  let out = "";
  for (let i = 0; i < runs.length;) {
    const link = runs[i]!.link;
    if (!link) {
      out += markedHtml(runs[i++]!);
      continue;
    }
    let inner = "";
    while (i < runs.length && runs[i]!.link === link) inner += markedHtml(runs[i++]!);
    out += `<a href="${escAttr(link)}">${inner}</a>`;
  }
  return out;
}

export interface BlocksToHtmlOptions {
  /** Write each numbered item's number as `<li value="n">`, for targets that renumber lists. */
  listNumbers?: boolean;
}

/**
 * Semantic HTML for copy. List levels become properly nested lists, so
 * Google Docs and Word keep the indentation on paste.
 */
export function blocksToHtml(blocks: readonly Block[], opts: BlocksToHtmlOptions = {}): string {
  const out: string[] = [];
  const nums = opts.listNumbers ? listNumbers(blocks) : undefined;
  const lists: { tag: "ul" | "ol"; level: number; li: boolean }[] = [];
  let inQuote = false;

  /** Closes lists deeper than `level` (-1 closes all). */
  const closeLists = (level: number) => {
    for (let l = lists[lists.length - 1]; l && l.level > level; l = lists[lists.length - 1]) {
      lists.pop();
      if (l.li) out.push("</li>");
      out.push(`</${l.tag}>`);
    }
  };

  blocks.forEach((b, i) => {
    if (inQuote && b.type !== "quote") {
      out.push("</blockquote>");
      inQuote = false;
    }
    if (!isListBlock(b)) closeLists(-1);
    switch (b.type) {
      case "bullet":
      case "number":
      case "todo": {
        const tag = b.type === "number" ? "ol" : "ul";
        closeLists(b.level);
        let top = lists[lists.length - 1];
        if (top && top.level === b.level && top.tag !== tag) {
          closeLists(b.level - 1);
          top = lists[lists.length - 1];
        }
        // Open lists down to this level; skipped levels get an empty item to nest in.
        while (!top || top.level < b.level) {
          if (top && !top.li) {
            out.push("<li>");
            top.li = true;
          }
          top = { tag, level: top ? top.level + 1 : 0, li: false };
          lists.push(top);
          out.push(`<${tag}>`);
        }
        if (top.li) out.push("</li>");
        top.li = true;
        const value = nums && b.type === "number" ? ` value="${nums[i]}"` : "";
        const box =
          b.type === "todo"
            ? `<input type="checkbox" disabled${b.checked ? " checked" : ""}> `
            : "";
        out.push(`<li${value}>${box}${runsToHtml(b.runs)}`);
        return;
      }
      case "heading":
        out.push(`<h${b.level}>${runsToHtml(b.runs)}</h${b.level}>`);
        return;
      case "paragraph":
        out.push(`<p>${runsToHtml(b.runs)}</p>`);
        return;
      case "quote":
        if (!inQuote) out.push("<blockquote>");
        inQuote = true;
        out.push(`<p>${runsToHtml(b.runs)}</p>`);
        return;
      case "code": {
        const cls = b.language ? ` class="language-${escAttr(b.language)}"` : "";
        // A trailing newline in <pre> is not shown and is dropped on paste: double it to keep it.
        const text = b.text.endsWith("\n") ? b.text + "\n" : b.text;
        out.push(`<pre><code${cls}>${escText(text)}</code></pre>`);
        return;
      }
      case "divider":
        out.push("<hr>");
        return;
      case "table": {
        const row = (cells: readonly Run[][], tag: "td" | "th") =>
          `<tr>${cells.map((c) => `<${tag}>${runsToHtml(c)}</${tag}>`).join("")}</tr>`;
        const [first, ...rest] = b.rows;
        const head = b.header && first ? `<thead>${row(first, "th")}</thead>` : "";
        const body = (b.header ? rest : b.rows).map((r) => row(r, "td")).join("");
        out.push(`<table>${head}${body ? `<tbody>${body}</tbody>` : ""}</table>`);
        return;
      }
      case "image": {
        const alt = b.alt ? ` alt="${escAttr(b.alt)}"` : "";
        const img = `<img src="${escAttr(b.src)}"${alt}>`;
        out.push(
          b.caption?.length
            ? `<figure>${img}<figcaption>${runsToHtml(b.caption)}</figcaption></figure>`
            : img,
        );
        return;
      }
    }
  });
  closeLists(-1);
  if (inQuote) out.push("</blockquote>");
  return out.join("");
}
