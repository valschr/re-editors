// Test helpers: mount the editor in happy-dom and drive it like a browser
// would (pointer events, keys, clipboard, typing into the in-place editor).

import { render } from "@testing-library/preact";
import type { ComponentType, Ref } from "preact";
import { createDeck, type Deck } from "../core/deck.ts";
import type { Op } from "../core/ops.ts";
import { Reslide } from "./Reslide.tsx";
import type { ReslideHandle, ReslideProps } from "./types.ts";

const R = Reslide as unknown as ComponentType<ReslideProps & { ref?: Ref<ReslideHandle> }>;

export const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** The scale the canvas uses when it cannot measure (happy-dom has no layout). */
export const SCALE = 0.4;

export function setup(ops: Op[] = [], props: Partial<ReslideProps> = {}) {
  const deck: Deck = createDeck();
  if (ops.length) {
    const res = deck.apply(ops);
    if (!res.ok) throw new Error(JSON.stringify(res.errors));
  }
  const ref: { current: ReslideHandle | null } = { current: null };
  const utils = render(<R deck={deck} ref={ref} {...props} />);
  const root = utils.container.querySelector(".sl-root") as HTMLElement;
  const q = <T extends Element = HTMLElement>(sel: string) =>
    root.querySelector<T & HTMLElement>(sel);
  const stage = () => q(".sl-stage")!;
  const elNode = (id: string) => q(`.sl-stage .sl-slide [data-id="${id}"]`)!;

  const pointer = (
    target: Element,
    type: string,
    x: number,
    y: number,
    mods: { shift?: boolean; alt?: boolean; button?: number } = {},
  ) => {
    const e = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x * SCALE,
      clientY: y * SCALE,
      button: mods.button ?? 0,
      shiftKey: mods.shift ?? false,
      altKey: mods.alt ?? false,
      pointerId: 1,
    });
    target.dispatchEvent(e);
    return e;
  };
  /** Presses and releases on a canvas point (canvas px) over `target`. */
  const click = (target: Element, x: number, y: number, mods: { shift?: boolean } = {}) => {
    pointer(target, "pointerdown", x, y, mods);
    pointer(stage(), "pointerup", x, y, mods);
  };
  /** Drags from (x0, y0) to (x1, y1) in canvas px, starting on `target`. */
  const drag = (
    target: Element,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    mods: { shift?: boolean; alt?: boolean } = {},
  ) => {
    pointer(target, "pointerdown", x0, y0, mods);
    pointer(stage(), "pointermove", (x0 + x1) / 2, (y0 + y1) / 2, mods);
    pointer(stage(), "pointermove", x1, y1, mods);
    pointer(stage(), "pointerup", x1, y1, mods);
  };
  const dblclick = (target: Element) =>
    target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  const key = (
    k: string,
    mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {},
    target?: Element,
  ) => {
    const t =
      target ??
      (document.activeElement && root.contains(document.activeElement)
        ? document.activeElement
        : root);
    const mac = /Mac|iP(hone|ad)/.test(navigator.platform);
    const e = new KeyboardEvent("keydown", {
      key: k,
      bubbles: true,
      cancelable: true,
      metaKey: (mods.mod ?? false) && mac,
      ctrlKey: (mods.mod ?? false) && !mac,
      shiftKey: mods.shift ?? false,
      altKey: mods.alt ?? false,
    });
    t.dispatchEvent(e);
    return e;
  };
  /** The in-place editor's editable element, if editing. */
  const editor = () => q(".sl-editor .sl-flow");
  /** Types text at the editor's caret like the browser would, then fires input. */
  const type = (text: string) => {
    const ed = editor()!;
    const sel = document.getSelection()!;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const node = document.createTextNode(text);
    r.insertNode(node);
    // Merge with neighbouring text so offsets stay simple.
    node.parentNode?.normalize();
    const range = document.createRange();
    // Put the caret after the inserted text.
    const walker = document.createTreeWalker(ed, 4);
    let last: Node | null = null;
    let found: [Node, number] | null = null;
    let count = 0;
    const want = text;
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      last = t;
      const i = (t.textContent ?? "").indexOf(want);
      if (i >= 0 && !found) found = [t, i + want.length];
      count++;
    }
    if (found) range.setStart(found[0], found[1]);
    else if (last) range.setStart(last, (last.textContent ?? "").length);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    ed.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }),
    );
    void count;
  };
  const clipboard = (
    type: "copy" | "cut" | "paste",
    target: Element,
    data: Record<string, string> = {},
  ) => {
    const store = new Map<string, string>(Object.entries(data));
    const e = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", {
      value: {
        getData: (t: string) => store.get(t) ?? "",
        setData: (t: string, v: string) => void store.set(t, v),
        files: [],
        types: [...store.keys()],
      },
    });
    target.dispatchEvent(e);
    return store;
  };
  return {
    deck,
    ref,
    root,
    q,
    stage,
    elNode,
    pointer,
    click,
    drag,
    dblclick,
    key,
    editor,
    type,
    clipboard,
    ...utils,
  };
}

/** A two-slide deck: "cover" (title layout) and "numbers" (title-body with a badge shape). */
export const SAMPLE: Op[] = [
  {
    op: "addSlide",
    id: "cover",
    layout: "title",
    content: { title: "Q3 review", subtitle: "Finance" },
  },
  {
    op: "addSlide",
    id: "numbers",
    layout: "title-body",
    content: { title: "Highlights", body: "- Revenue\n- Costs" },
  },
  {
    op: "addElement",
    slide: "numbers",
    type: "shape",
    id: "badge",
    shape: "rounded",
    x: 1500,
    y: 80,
    w: 320,
    h: 96,
    fill: "accent",
    text: "On track",
  },
];
