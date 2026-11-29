// The editable DOM of one text container (a block's text, a table cell, an
// image caption). The model is the source of truth: content is rendered from
// runs imperatively (not by Preact), and DOM positions map to character
// offsets in the container's plain text.

import type { Run, TextPath } from "../core/model.ts";

export const PATH_ATTR = "data-dc-path";

export function pathKey(path: TextPath): string {
  if ("cell" in path) return `${path.block}:c:${path.cell[0]}:${path.cell[1]}`;
  if ("caption" in path) return `${path.block}:cap`;
  return path.block;
}

export function parsePathKey(key: string): TextPath {
  const parts = key.split(":");
  const block = parts[0]!;
  if (parts[1] === "c") return { block, cell: [Number(parts[2]), Number(parts[3])] };
  if (parts[1] === "cap") return { block, caption: true };
  return { block };
}

/** Runs last rendered into an element, so unchanged content is not rebuilt. */
const rendered = new WeakMap<Element, readonly Run[] | string>();

/** Marks a filler <br> that gives an empty line height (not part of the text). */
const FILLER = "data-dc-filler";

/** Renders runs (or plain code text) into `el`, replacing its children. Skips when unchanged unless `force`. */
export function renderRuns(el: HTMLElement, content: readonly Run[] | string, force = false): void {
  if (!force && rendered.get(el) === content) return;
  rendered.set(el, content);
  const doc = el.ownerDocument;
  const frag = doc.createDocumentFragment();
  let text = "";
  if (typeof content === "string") {
    text = content;
    if (content) frag.append(doc.createTextNode(content));
  } else
    for (const r of content) {
      text += r.text;
      let node: Node = doc.createTextNode(r.text);
      const wrap = (tag: string) => {
        const e = doc.createElement(tag);
        e.append(node);
        node = e;
        return e;
      };
      if (r.code) wrap("code");
      if (r.strike) wrap("s");
      if (r.italic) wrap("em");
      if (r.bold) wrap("strong");
      if (r.link) {
        const a = wrap("a") as HTMLAnchorElement;
        a.href = r.link;
        a.rel = "noopener noreferrer";
        a.target = "_blank";
      }
      frag.append(node);
    }
  // An empty container, or one ending in a newline, needs a <br> to show its last line.
  if (!text || text.endsWith("\n")) {
    const br = doc.createElement("br");
    br.setAttribute(FILLER, "");
    frag.append(br);
  }
  el.replaceChildren(frag);
  el.classList.toggle("dc-empty", !text);
}

/** Forgets what was rendered, so the next renderRuns rebuilds (after the browser edited the DOM). */
export function invalidate(el: Element): void {
  rendered.delete(el);
}

const isFiller = (n: Node) => n.nodeType === 1 && (n as Element).hasAttribute(FILLER);

/** Length of the text a node contributes (filler <br> counts 0, other <br> 1). */
function nodeLength(n: Node): number {
  if (n.nodeType === 3) return (n as Text).data.length;
  if (n.nodeName === "BR") return isFiller(n) ? 0 : 1;
  let len = 0;
  for (let c = n.firstChild; c; c = c.nextSibling) len += nodeLength(c);
  return len;
}

/** Character offset in `container`'s text for a DOM point inside it. */
export function offsetOf(container: Node, node: Node, offset: number): number {
  if (!container.contains(node)) return 0;
  let total = 0;
  // Count everything before `node` in document order within the container.
  const walk = (n: Node): boolean => {
    if (n === node) {
      if (n.nodeType === 3) total += Math.min(offset, (n as Text).data.length);
      else
        for (let i = 0, c = n.firstChild; c && i < offset; i++, c = c.nextSibling)
          total += nodeLength(c);
      return true;
    }
    if (n.nodeType === 3) {
      total += (n as Text).data.length;
      return false;
    }
    if (n.nodeName === "BR") {
      total += isFiller(n) ? 0 : 1;
      return false;
    }
    for (let c = n.firstChild; c; c = c.nextSibling) if (walk(c)) return true;
    return false;
  };
  for (let c = container.firstChild; c; c = c.nextSibling) if (walk(c)) return total;
  return total;
}

/** DOM point for a character offset (at a boundary, the end of the earlier text node). */
export function pointAt(container: Node, offset: number): { node: Node; offset: number } {
  let remaining = offset;
  let last: Text | undefined;
  const doc = container.ownerDocument!;
  const walker = doc.createTreeWalker(container, 4 /* SHOW_TEXT */);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (remaining <= n.data.length) return { node: n, offset: remaining };
    remaining -= n.data.length;
    last = n;
  }
  if (last) return { node: last, offset: last.data.length };
  return { node: container, offset: 0 };
}

/** The container's text as the browser left it (for IME composition): <br> and inserted blocks become newlines. */
export function readText(container: Node): string {
  let out = "";
  const walk = (n: Node, top: boolean) => {
    if (n.nodeType === 3) out += (n as Text).data;
    else if (n.nodeName === "BR") {
      if (!isFiller(n)) out += "\n";
    } else {
      const block = !top && /^(DIV|P)$/.test(n.nodeName);
      if (block && out && !out.endsWith("\n")) out += "\n";
      for (let c = n.firstChild; c; c = c.nextSibling) walk(c, false);
    }
  };
  for (let c = container.firstChild; c; c = c.nextSibling) walk(c, false);
  return out;
}

/** The text container element holding a node, if any. */
export function containerOf(node: Node | null, root: Element): HTMLElement | null {
  let n: Node | null = node;
  while (n && n !== root) {
    if (n.nodeType === 1 && (n as Element).hasAttribute(PATH_ATTR)) return n as HTMLElement;
    n = n.parentNode;
  }
  return null;
}

export function findContainer(root: Element, path: TextPath): HTMLElement | null {
  return root.querySelector(`[${PATH_ATTR}="${pathKey(path)}"]`);
}

/** Every text container in document order. */
export function allContainers(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[${PATH_ATTR}]`)];
}

/** Sets the DOM selection to [anchor, focus] offsets in a container. */
export function selectIn(container: HTMLElement, anchor: number, focus: number): void {
  const sel = container.ownerDocument.getSelection();
  if (!sel) return;
  const a = pointAt(container, anchor);
  const f = pointAt(container, focus);
  if (container.ownerDocument.activeElement !== container) container.focus({ preventScroll: true });
  try {
    sel.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
  } catch {
    const r = container.ownerDocument.createRange();
    r.setStart(a.node, a.offset);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }
}

/** A DOM Range for [start, end) in a container (for highlights and measuring). */
export function rangeIn(container: HTMLElement, start: number, end: number): Range {
  const r = container.ownerDocument.createRange();
  const a = pointAt(container, start);
  const b = pointAt(container, end);
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

/** The previous grapheme boundary before `offset` (emoji and combining marks delete as one). */
export function prevBoundary(text: string, offset: number): number {
  if (offset <= 0) return 0;
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) {
    let prev = 0;
    for (const s of new Seg(undefined, { granularity: "grapheme" }).segment(text.slice(0, offset)))
      prev = s.index;
    return prev;
  }
  const c = text.charCodeAt(offset - 1);
  return c >= 0xdc00 && c <= 0xdfff && offset >= 2 ? offset - 2 : offset - 1;
}

export function nextBoundary(text: string, offset: number): number {
  if (offset >= text.length) return text.length;
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) {
    for (const s of new Seg(undefined, { granularity: "grapheme" }).segment(text.slice(offset)))
      return offset + s.segment.length;
  }
  const c = text.charCodeAt(offset);
  return c >= 0xd800 && c <= 0xdbff ? offset + 2 : offset + 1;
}

const WORD = /[\p{L}\p{N}_]/u;

/** Start of the word before `offset` (skips whitespace first), for Alt/Ctrl+Backspace. */
export function prevWord(text: string, offset: number): number {
  let i = offset;
  while (i > 0 && /\s/.test(text[i - 1]!)) i--;
  if (i > 0 && WORD.test(text[i - 1]!)) while (i > 0 && WORD.test(text[i - 1]!)) i--;
  else while (i > 0 && !WORD.test(text[i - 1]!) && !/\s/.test(text[i - 1]!)) i--;
  return i;
}

export function nextWord(text: string, offset: number): number {
  let i = offset;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  if (i < text.length && WORD.test(text[i]!)) while (i < text.length && WORD.test(text[i]!)) i++;
  else while (i < text.length && !WORD.test(text[i]!) && !/\s/.test(text[i]!)) i++;
  return i;
}
