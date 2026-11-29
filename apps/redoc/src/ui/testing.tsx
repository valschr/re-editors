// Test helpers: mount the editor in happy-dom and drive it like a browser
// would (beforeinput events, keys, clipboard, selection).

import { render } from "@testing-library/preact";
import type { ComponentType, Ref } from "preact";
import { createDoc, type Doc } from "../core/document.ts";
import type { Op } from "../core/ops.ts";
import { findContainer, offsetOf, selectIn } from "./dom.ts";
import { Redoc } from "./Redoc.tsx";
import type { RedocHandle, RedocProps } from "./types.ts";
import type { TextPath } from "../core/model.ts";

const R = Redoc as unknown as ComponentType<RedocProps & { ref?: Ref<RedocHandle> }>;

export async function tick(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

export function setup(markdown?: string, props: Partial<RedocProps> = {}) {
  const doc: Doc = createDoc();
  if (markdown) {
    const res = doc.apply({ op: "insert", markdown });
    if (!res.ok) throw new Error(JSON.stringify(res.errors));
  }
  const ref: { current: RedocHandle | null } = { current: null };
  const utils = render(<R doc={doc} ref={ref} {...props} />);
  const root = utils.container.querySelector(".dc-doc") as HTMLElement;
  const el = (path: TextPath | string) => {
    const p = typeof path === "string" ? { block: path } : path;
    const e = findContainer(root, p);
    if (!e) throw new Error(`no container for ${JSON.stringify(p)}`);
    return e;
  };
  /** Puts the caret (or a selection) into a container and lets the editor read it. */
  const caret = (path: TextPath | string, anchor: number, focus = anchor) => {
    selectIn(el(path), anchor, focus);
    document.dispatchEvent(new Event("selectionchange"));
  };
  const target = () => {
    const s = document.getSelection();
    const n = s?.anchorNode;
    return (n && (n.nodeType === 1 ? (n as Element) : n.parentElement)) ?? root;
  };
  const input = (inputType: string, data: string | null = null) => {
    const e = new InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true });
    target().dispatchEvent(e);
    document.dispatchEvent(new Event("selectionchange"));
    return e;
  };
  const type = (text: string) => {
    for (const ch of text) input("insertText", ch);
  };
  const key = (
    k: string,
    mods: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {},
  ) => {
    const t =
      document.activeElement && root.contains(document.activeElement)
        ? document.activeElement
        : target();
    const e = new KeyboardEvent("keydown", {
      key: k,
      bubbles: true,
      cancelable: true,
      metaKey: mods.meta ?? false,
      ctrlKey: mods.ctrl ?? false,
      shiftKey: mods.shift ?? false,
      altKey: mods.alt ?? false,
    });
    t.dispatchEvent(e);
    document.dispatchEvent(new Event("selectionchange"));
    return e;
  };
  /** The model offsets of the DOM selection. */
  const domSel = () => {
    const s = document.getSelection()!;
    const c = (
      s.anchorNode &&
      (s.anchorNode.nodeType === 1 ? (s.anchorNode as Element) : s.anchorNode.parentElement)
    )?.closest("[data-dc-path]");
    if (!c) return null;
    return {
      path: c.getAttribute("data-dc-path"),
      anchor: offsetOf(c, s.anchorNode!, s.anchorOffset),
      focus: offsetOf(c, s.focusNode!, s.focusOffset),
    };
  };
  const paste = (data: Record<string, string>) => {
    const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => data[t] ?? "" } });
    target().dispatchEvent(e);
  };
  const copy = (kind: "copy" | "cut" = "copy") => {
    const out: Record<string, string> = {};
    const e = new Event(kind, { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", {
      value: {
        setData: (t: string, v: string) => (out[t] = v),
        getData: (t: string) => out[t] ?? "",
      },
    });
    (document.activeElement && root.contains(document.activeElement)
      ? document.activeElement
      : root
    ).dispatchEvent(e);
    return out;
  };
  const md = () => doc.toMarkdown();
  const apply = (ops: Op[]) => doc.apply(ops);
  return { ...utils, doc, ref, root, el, caret, input, type, key, domSel, paste, copy, md, apply };
}
