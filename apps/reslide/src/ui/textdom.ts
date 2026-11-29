// Paragraphs <-> the DOM of an in-place text editor (a contenteditable that
// uses the renderer's paragraph structure). While a person types, the browser
// edits this DOM; every input is read back into paragraphs and applied as a
// setText (or cells) operation, so the model stays the only source of truth.

import { listNumbers } from "../core/markdown.ts";
import type { ListLevel, Marks, Paragraph, Run } from "../core/model.ts";
import { normalize } from "../core/text.ts";

const escHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function runHtml(r: Run): string {
  let h = escHtml(r.text);
  if (r.code) h = `<code>${h}</code>`;
  if (r.strike) h = `<s>${h}</s>`;
  if (r.italic) h = `<em>${h}</em>`;
  if (r.bold) h = `<strong>${h}</strong>`;
  if (r.link) h = `<a href="${escHtml(r.link)}">${h}</a>`;
  return h;
}

export function paragraphsToHtml(ps: readonly Paragraph[]): string {
  const list = ps.length ? ps : [{ runs: [] }];
  const numbers = listNumbers(list);
  return list
    .map((p, i) => {
      const attrs = p.list
        ? ` data-list="${p.list}"${p.list === "number" ? ` data-n="${numbers[i]}"` : ""} data-lvl="${p.level ?? 0}" style="--lvl:${p.level ?? 0}"`
        : "";
      return `<div class="sl-p"${attrs}>${p.runs.length ? p.runs.map(runHtml).join("") : "<br>"}</div>`;
    })
    .join("");
}

const BLOCK = /^(DIV|P|LI|H[1-6]|BLOCKQUOTE|PRE|UL|OL|TR|TABLE|TBODY)$/;

function marksOf(el: HTMLElement, m: Marks): Marks {
  const out = { ...m };
  const tag = el.tagName;
  if (tag === "B" || tag === "STRONG") out.bold = true;
  if (tag === "I" || tag === "EM") out.italic = true;
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") out.strike = true;
  if (tag === "CODE") out.code = true;
  if (tag === "A" && el.getAttribute("href")) out.link = el.getAttribute("href")!;
  const st = el.style;
  if (st) {
    const w = st.fontWeight;
    if (w === "bold" || Number(w) >= 600) out.bold = true;
    else if (w === "normal" || (w && Number(w) < 600)) delete out.bold;
    if (st.fontStyle === "italic") out.italic = true;
    if (
      st.textDecoration?.includes("line-through") ||
      st.textDecorationLine?.includes("line-through")
    )
      out.strike = true;
  }
  return out;
}

const clean = (s: string) =>
  s
    .replace(/[​﻿]/g, "")
    .replace(/ /g, " ")
    .replace(/[\r\n\t]+/g, " ");

/**
 * Reads paragraphs back from an editor element. Block children are
 * paragraphs (their data-list and --lvl give the list); <br> splits a
 * paragraph; inline tags and bold/italic styles become marks.
 */
export function domToParagraphs(root: HTMLElement): Paragraph[] {
  const out: Paragraph[] = [];
  let cur: Paragraph | null = null;
  const start = (from?: HTMLElement) => {
    cur = { runs: [] };
    const list = from?.getAttribute("data-list");
    if (list === "bullet" || list === "number") {
      cur.list = list;
      const lvl = Number(from!.getAttribute("data-lvl")) || 0;
      if (lvl) cur.level = Math.max(0, Math.min(3, lvl)) as ListLevel;
    } else if (from?.tagName === "LI")
      cur.list = from.parentElement?.tagName === "OL" ? "number" : "bullet";
    out.push(cur);
  };
  const walk = (node: Node, marks: Marks, block: HTMLElement | undefined) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        const text = clean(child.textContent ?? "");
        if (!text) continue;
        if (!cur) start(block);
        cur!.runs.push({ text, ...marks });
      } else if (child.nodeType === 1) {
        const el = child as HTMLElement;
        if (el.tagName === "BR") {
          // <br> ends the paragraph; a trailing one only keeps an empty paragraph open.
          if (!cur) start(block);
          if (el.nextSibling) cur = null;
          continue;
        }
        if (BLOCK.test(el.tagName)) {
          cur = null;
          if (!/^(UL|OL|TABLE|TBODY|TR)$/.test(el.tagName)) start(el);
          walk(el, {}, el);
          cur = null;
        } else walk(el, marksOf(el, marks), block);
      }
    }
  };
  walk(root, {}, undefined);
  return out.map((p) => {
    const q: Paragraph = { runs: normalize(p.runs) };
    if (p.list) {
      q.list = p.list;
      if (p.level) q.level = p.level;
    }
    return q;
  });
}

/** Refreshes the numbers shown on numbered paragraphs after an edit. */
export function renumber(root: HTMLElement): void {
  const blocks = Array.from(root.children) as HTMLElement[];
  const ps = blocks.map((b): Paragraph => {
    const list = b.getAttribute("data-list");
    return list === "bullet" || list === "number"
      ? { runs: [], list, level: (Number(b.getAttribute("data-lvl")) || 0) as ListLevel }
      : { runs: [] };
  });
  listNumbers(ps).forEach((n, i) => {
    if (n) blocks[i]!.setAttribute("data-n", String(n));
    else blocks[i]!.removeAttribute("data-n");
  });
}

/** Deep equality of paragraph lists (marks compared by value). */
export const sameParagraphs = (a: readonly Paragraph[], b: readonly Paragraph[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------------ selection as text positions

/** A caret position: paragraph index and character offset in it. */
export interface Pos {
  p: number;
  o: number;
}

const cleanLen = (s: string) => s.replace(/[​﻿]/g, "").length;

/** The paragraph element (direct child of root) containing `node`. */
function blockOf(root: HTMLElement, node: Node): HTMLElement | null {
  let n: Node | null = node;
  while (n && n.parentNode !== root) n = n.parentNode;
  return n && n.nodeType === 1 ? (n as HTMLElement) : null;
}

/** Text position of a DOM point inside the editor (clamped to it). */
export function posOf(root: HTMLElement, node: Node, offset: number): Pos {
  if (node === root) {
    const p = Math.min(offset, root.children.length - 1);
    if (offset >= root.children.length && root.lastElementChild)
      return { p: Math.max(0, p), o: cleanLen(root.lastElementChild.textContent ?? "") };
    return { p: Math.max(0, p), o: 0 };
  }
  const block = blockOf(root, node);
  if (!block) return { p: 0, o: 0 };
  const p = Array.prototype.indexOf.call(root.children, block) as number;
  const r = root.ownerDocument.createRange();
  r.setStart(block, 0);
  r.setEnd(node, offset);
  return { p, o: cleanLen(r.toString()) };
}

/** The editor's selection as [start, end] text positions (start <= end), or null. */
export function getSelectionPos(root: HTMLElement): [Pos, Pos] | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
  return [posOf(root, r.startContainer, r.startOffset), posOf(root, r.endContainer, r.endOffset)];
}

/** The DOM point for a text position. */
function pointOf(root: HTMLElement, pos: Pos): [Node, number] {
  const block = root.children[Math.min(pos.p, root.children.length - 1)];
  if (!block) return [root, 0];
  let left = pos.o;
  const walker = block.ownerDocument.createTreeWalker(block, 4);
  let last: Node | null = null;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const len = (t.textContent ?? "").length;
    if (left <= len) return [t, left];
    left -= len;
    last = t;
  }
  return last ? [last, (last.textContent ?? "").length] : [block, 0];
}

export function setSelectionPos(root: HTMLElement, start: Pos, end: Pos = start): void {
  const sel = root.ownerDocument.getSelection();
  if (!sel) return;
  const range = root.ownerDocument.createRange();
  const [sn, so] = pointOf(root, start);
  const [en, eo] = pointOf(root, end);
  range.setStart(sn, so);
  range.setEnd(en, eo);
  sel.removeAllRanges();
  sel.addRange(range);
}
