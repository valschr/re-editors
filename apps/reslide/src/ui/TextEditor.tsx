// oxlint-disable react/immutability, react/refs -- the editable DOM and its selection are owned by this component, not by Preact
// In-place text editing for one element (or one table cell). The browser
// edits a contenteditable that uses the renderer's paragraph structure; every
// input is read back into paragraphs and committed as an operation. Structure
// changes (Enter, lists, levels, marks, paste) are made on the paragraphs and
// written back, so the DOM never drifts from the model.

import type { CSSProperties } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Paragraph } from "../core/model.ts";
import {
  domToParagraphs,
  getSelectionPos,
  paragraphsToHtml,
  type Pos,
  renumber,
  sameParagraphs,
  setSelectionPos,
} from "./textdom.ts";
import {
  allOf,
  insertText,
  markdownShortcut,
  order,
  setLinkRange,
  shiftLevel,
  splitAt,
  toggleList,
  toggleMarkRange,
} from "./textedit.ts";

export interface TextEditorApi {
  /** Toggles a mark on the selection (or all text when nothing is selected). */
  mark: (mark: "bold" | "italic" | "strike" | "code") => void;
  list: (kind: "bullet" | "number") => void;
  /** Sets or removes a link on the selection; returns false when nothing is selected. */
  link: (href: string | null) => boolean;
  /** The current selection (kept while a toolbar popover has focus). */
  selection(): [Pos, Pos] | null;
}

interface Props {
  paragraphs: readonly Paragraph[];
  style: CSSProperties;
  class?: string;
  label: string;
  onCommit: (ps: Paragraph[]) => void;
  onExit: () => void;
  /** Tab / Shift+Tab outside lists (table cells move to the next cell). */
  onTab?: (back: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  /** Cmd/Ctrl+K: the host asks for a URL and calls api.link(). */
  onLinkRequest?: () => void;
  /** Where the person clicked to start editing (the caret goes there). */
  point?: { x: number; y: number } | undefined;
  apiRef?: { current: TextEditorApi | null };
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

export function TextEditor(props: Props) {
  const ref = useRef<HTMLDivElement>(null);
  /** What the DOM shows (and was last committed). */
  const shown = useRef<Paragraph[]>(props.paragraphs.slice());
  const composing = useRef(false);
  const saved = useRef<[Pos, Pos] | null>(null);
  const p = useRef(props);
  p.current = props;

  const root = () => ref.current!;
  const commit = (ps: Paragraph[]) => {
    shown.current = ps;
    p.current.onCommit(ps);
  };
  /** Writes paragraphs to the DOM, puts the selection back and commits. */
  const write = (ps: Paragraph[], a: Pos, b: Pos = a) => {
    root().innerHTML = paragraphsToHtml(ps);
    setSelectionPos(root(), a, b);
    commit(ps);
  };
  const sel = (): [Pos, Pos] => {
    // While a toolbar popover has focus, use the selection saved when the editor lost it.
    const focused = root().ownerDocument.activeElement === root();
    const s =
      (focused ? getSelectionPos(root()) : null) ?? saved.current ?? getSelectionPos(root());
    if (s) return order(s[0], s[1]);
    return allOf(shown.current);
  };

  // Mount: render, focus, caret at the click point or at the end.
  useLayoutEffect(() => {
    const el = root();
    el.innerHTML = paragraphsToHtml(shown.current);
    el.focus({ preventScroll: true });
    const doc = el.ownerDocument as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    const pt = p.current.point;
    const r = pt && doc.caretRangeFromPoint ? doc.caretRangeFromPoint(pt.x, pt.y) : null;
    if (r && el.contains(r.startContainer)) {
      const s = doc.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    } else setSelectionPos(el, allOf(shown.current)[1]);
  }, []);

  // A change from elsewhere (undo, an agent): show it, keeping the caret where possible.
  useLayoutEffect(() => {
    if (sameParagraphs(props.paragraphs, shown.current)) return;
    const s = getSelectionPos(root());
    shown.current = props.paragraphs.slice();
    root().innerHTML = paragraphsToHtml(shown.current);
    const end = allOf(shown.current)[1];
    const clamp = (x: Pos) => (x.p > end.p ? end : x);
    if (s) setSelectionPos(root(), clamp(s[0]), clamp(s[1]));
  }, [props.paragraphs]);

  const api: TextEditorApi = {
    mark(mark) {
      const [a, b] = sel();
      const [x, y] = a.p === b.p && a.o === b.o ? allOf(shown.current) : [a, b];
      write(toggleMarkRange(shown.current, x, y, mark), a, b);
    },
    list(kind) {
      const [a, b] = sel();
      write(toggleList(shown.current, a.p, b.p, kind), a, b);
    },
    link(href) {
      const [a, b] = sel();
      if (a.p === b.p && a.o === b.o) return false;
      root().focus({ preventScroll: true });
      write(setLinkRange(shown.current, a, b, href), a, b);
      return true;
    },
    selection: () => getSelectionPos(root()) ?? saved.current,
  };
  if (props.apiRef) props.apiRef.current = api;

  const onInput = () => {
    if (composing.current) return;
    const ps = domToParagraphs(root());
    const s = getSelectionPos(root());
    const short = s && s[0].p === s[1].p && s[0].o === s[1].o ? markdownShortcut(ps, s[0]) : null;
    if (short) return write(short.ps, short.caret);
    renumber(root());
    commit(ps);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (composing.current || e.isComposing) return;
    e.stopPropagation(); // the editor owns its keys; the canvas shortcuts stay out
    if (e.key === "Escape") {
      e.preventDefault();
      p.current.onExit();
      return;
    }
    if (mod && (k === "z" || k === "y")) {
      e.preventDefault();
      if (k === "y" || e.shiftKey) p.current.onRedo();
      else p.current.onUndo();
      return;
    }
    if (mod && (k === "b" || k === "i")) {
      e.preventDefault();
      api.mark(k === "b" ? "bold" : "italic");
      return;
    }
    if (mod && k === "k") {
      e.preventDefault();
      saved.current = getSelectionPos(root());
      p.current.onLinkRequest?.();
      return;
    }
    const ps = domToParagraphs(root());
    const s = getSelectionPos(root());
    if (!s) return;
    const [a, b] = order(s[0], s[1]);
    if (e.key === "Enter" && !mod) {
      e.preventDefault();
      const r = splitAt(ps, a, b);
      write(r.ps, r.caret);
      return;
    }
    if (e.key === "Tab") {
      const para = ps[a.p];
      if (para?.list || ps.slice(a.p, b.p + 1).some((x) => x.list)) {
        e.preventDefault();
        write(shiftLevel(ps, a.p, b.p, e.shiftKey ? -1 : 1), a, b);
      } else if (p.current.onTab) {
        e.preventDefault();
        p.current.onTab(e.shiftKey);
      } else e.preventDefault();
      return;
    }
    if (e.key === "Backspace" && a.o === 0 && b.o === 0 && a.p === b.p && ps[a.p]?.list) {
      // Backspace at the start of a list item: outdent, then end the list.
      e.preventDefault();
      const para = ps[a.p]!;
      const next = para.level ? shiftLevel(ps, a.p, a.p, -1) : toggleList(ps, a.p, a.p, para.list!);
      write(next, a);
    }
  };

  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    const [a, b] = sel();
    const r = insertText(domToParagraphs(root()), a, b, text);
    write(r.ps, r.caret);
  };

  return (
    <div class={`sl-text sl-editor ${props.class ?? ""}`} style={props.style}>
      <div
        ref={ref}
        class="sl-flow"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label={props.label}
        spellcheck
        onInput={onInput}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => {
          composing.current = false;
          onInput();
        }}
        onBlur={() => (saved.current = getSelectionPos(root()))}
        onPointerDown={(e) => e.stopPropagation()}
        onCopy={(e) => e.stopPropagation()}
        onCut={(e) => e.stopPropagation()}
      />
    </div>
  );
}
