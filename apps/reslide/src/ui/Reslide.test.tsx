import { cleanup } from "@testing-library/preact";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { paragraphsToMarkdown } from "../core/markdown.ts";
import type { TextBox } from "../core/model.ts";
import { snapMove, resizeBox } from "./Canvas.tsx";
import { CLIP_TYPE } from "./Reslide.tsx";
import { domToParagraphs, paragraphsToHtml } from "./textdom.ts";
import { SAMPLE, setup, tick } from "./testing.tsx";

afterEach(cleanup);

/** Sets up the sample deck showing the "numbers" slide. */
async function onNumbers() {
  const t = setup(SAMPLE);
  t.ref.current!.select("numbers");
  await tick();
  return t;
}
const el = (t: ReturnType<typeof setup>, id: string, slide = "numbers") =>
  t.deck.getSlide(slide)!.elements.find((e) => e.id === id)!;
const selectedIds = (t: ReturnType<typeof setup>) =>
  [...t.root.querySelectorAll<HTMLElement>(".sl-box.sel")].map((b) => b.style.left);
const md = (t: ReturnType<typeof setup>, id: string, slide = "numbers") =>
  paragraphsToMarkdown((el(t, id, slide) as TextBox).paragraphs);

describe("editing table", () => {
  test("click selects; shift+click adds to the selection", async () => {
    const t = await onNumbers();
    t.click(t.elNode("title"), 200, 100);
    await tick();
    expect(selectedIds(t)).toEqual(["120px"]);
    t.click(t.elNode("badge"), 1600, 100, { shift: true });
    await tick();
    expect(selectedIds(t)).toEqual(["120px", "1500px"]);
    // Clicking the empty canvas clears it.
    t.click(t.stage(), 50, 1050);
    await tick();
    expect(selectedIds(t)).toEqual([]);
  });

  test("drag moves; arrow keys move 1 px, Shift+arrow 10 px; one undo step each", async () => {
    const t = await onNumbers();
    t.drag(t.elNode("badge"), 1600, 100, 1500, 300, { alt: true });
    await tick();
    expect(el(t, "badge")).toMatchObject({ x: 1400, y: 280 });
    t.key("ArrowRight");
    t.key("ArrowDown", { shift: true });
    await tick();
    expect(el(t, "badge")).toMatchObject({ x: 1401, y: 290 });
    t.deck.undo(); // both nudges merge into one step
    expect(el(t, "badge")).toMatchObject({ x: 1400, y: 280 });
    t.deck.undo();
    expect(el(t, "badge")).toMatchObject({ x: 1500, y: 80 });
  });

  test("drag snaps to the slide centre and shows a guide", async () => {
    const t = await onNumbers();
    t.pointer(t.elNode("badge"), "pointerdown", 1600, 100);
    // Badge centre is at 1660; moving by -697 puts it at 963, 3 px from the centre line.
    t.pointer(t.stage(), "pointermove", 903, 100);
    await tick();
    expect(t.q(".sl-guide.v")?.style.left).toBe("960px");
    t.pointer(t.stage(), "pointerup", 903, 100);
    await tick();
    expect(el(t, "badge").x + el(t, "badge").w / 2).toBe(960);
  });

  test("snapping helpers", () => {
    const box = { x: 100, y: 100, w: 200, h: 100 };
    expect(snapMove(box, 5, 0, [310], [], 6)).toMatchObject({ dx: 10, gx: 310 });
    expect(snapMove(box, 5, 0, [400], [], 6)).toMatchObject({ dx: 5, gx: undefined });
    expect(resizeBox(box, "se", 100, 0, true, 8)).toEqual({ x: 100, y: 100, w: 300, h: 150 });
    expect(resizeBox(box, "w", 50, 0, false, 8)).toEqual({ x: 150, y: 100, w: 150, h: 100 });
  });

  test("handles resize; Shift keeps the aspect ratio", async () => {
    const t = await onNumbers();
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    const se = t.q('[data-handle="se"]')!;
    t.drag(se, 1820, 176, 1980, 176, { shift: true });
    await tick();
    // 320×96 widened by 160 keeps 10:3.
    expect(el(t, "badge")).toMatchObject({ x: 1500, y: 80, w: 480, h: 144 });
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    t.drag(t.q('[data-handle="s"]')!, 1740, 224, 1740, 324);
    await tick();
    expect(el(t, "badge")).toMatchObject({ w: 480, h: 244 });
  });

  test("double-click and Enter edit text in place; Escape leaves editing", async () => {
    const t = await onNumbers();
    t.dblclick(t.elNode("title"));
    await tick();
    expect(t.editor()).not.toBeNull();
    expect(t.editor()!.textContent).toBe("Highlights");
    t.key("Escape", {}, t.editor()!);
    await tick();
    expect(t.editor()).toBeNull();
    // The element stays selected; Enter edits it again.
    t.key("Enter", {}, t.q(".sl-canvas")!);
    await tick();
    expect(t.editor()?.textContent).toBe("Highlights");
  });

  test("typing commits through setText, one undo step per burst", async () => {
    const t = await onNumbers();
    t.dblclick(t.elNode("title"));
    await tick();
    t.type(" 2026");
    await tick();
    expect(md(t, "title")).toBe("Highlights 2026");
    t.type("!");
    t.key("z", { mod: true }, t.editor()!);
    await tick();
    expect(md(t, "title")).toBe("Highlights");
  });

  test("Markdown shortcuts: '- ' and '1. ' start lists; Tab and Shift+Tab change the level", async () => {
    const t = await onNumbers();
    t.dblclick(t.elNode("title"));
    await tick();
    const ed = t.editor()!;
    // Replace the content with a fresh empty paragraph and type "- ".
    ed.innerHTML = '<div class="sl-p"><br></div>';
    const range = document.createRange();
    range.setStart(ed.firstChild!, 0);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    t.type("- ");
    await tick();
    expect((el(t, "title") as TextBox).paragraphs).toEqual([{ runs: [], list: "bullet" }]);
    t.type("Point");
    t.key("Tab", {}, t.editor()!);
    await tick();
    expect(md(t, "title")).toBe("  - Point");
    t.key("Tab", { shift: true }, t.editor()!);
    await tick();
    expect(md(t, "title")).toBe("- Point");
    // Enter on an item starts the next one; Enter on an empty item ends the list.
    t.key("Enter", {}, t.editor()!);
    t.key("Enter", {}, t.editor()!);
    await tick();
    expect((el(t, "title") as TextBox).paragraphs).toEqual([
      { runs: [{ text: "Point" }], list: "bullet" },
      { runs: [] },
    ]);
    t.type("1. ");
    await tick();
    expect((el(t, "title") as TextBox).paragraphs[1]).toEqual({ runs: [], list: "number" });
  });

  test("Cmd/Ctrl+B and I toggle marks on the selection; Cmd/Ctrl+K links it", async () => {
    const t = await onNumbers();
    t.dblclick(t.elNode("title"));
    await tick();
    const ed = t.editor()!;
    const text = ed.querySelector(".sl-p")!.firstChild!;
    const r = document.createRange();
    r.setStart(text, 0);
    r.setEnd(text, 4);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(r);
    t.key("b", { mod: true }, ed);
    await tick();
    expect(md(t, "title")).toBe("**High**lights");
    t.key("i", { mod: true }, t.editor()!);
    await tick();
    expect(md(t, "title")).toBe("***High***lights");
    t.key("k", { mod: true }, t.editor()!);
    await tick();
    const input = t.q<HTMLInputElement>(".sl-link input")!;
    input.value = "https://example.com";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    t.q(".sl-link")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await tick();
    expect(md(t, "title")).toBe("[***High***](https://example.com)lights");
  });

  test("Delete and Backspace delete selected elements", async () => {
    const t = await onNumbers();
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    t.key("Delete");
    await tick();
    expect(t.deck.getSlide("numbers")!.elements.map((e) => e.id)).toEqual(["title", "body"]);
    t.click(t.elNode("body"), 300, 400);
    await tick();
    t.key("Backspace");
    await tick();
    expect(t.deck.getSlide("numbers")!.elements.map((e) => e.id)).toEqual(["title"]);
  });

  test("Cmd/Ctrl+C, X, V and D on elements", async () => {
    const t = await onNumbers();
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    const canvas = t.q(".sl-canvas")!;
    const data = t.clipboard("copy", canvas);
    expect(data.get("text/plain")).toBe("On track");
    expect(JSON.parse(data.get(CLIP_TYPE)!).kind).toBe("elements");
    t.clipboard("paste", canvas, Object.fromEntries(data));
    await tick();
    const els = t.deck.getSlide("numbers")!.elements;
    expect(els).toHaveLength(4);
    expect(els[3]).toMatchObject({ type: "shape", x: 1520, y: 100 });
    // Cut removes the selection (the pasted copy is selected now).
    t.clipboard("cut", canvas);
    await tick();
    expect(t.deck.getSlide("numbers")!.elements).toHaveLength(3);
    // Duplicate
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    t.key("d", { mod: true });
    await tick();
    expect(t.deck.getSlide("numbers")!.elements).toHaveLength(4);
    // Plain text pastes as a text box, tab-separated text as a table.
    t.clipboard("paste", canvas, { "text/plain": "Hello\nWorld" });
    t.clipboard("paste", canvas, { "text/plain": "a\tb\n1\t2" });
    await tick();
    const last = t.deck.getSlide("numbers")!.elements.slice(-2);
    expect(last.map((e) => e.type)).toEqual(["text", "table"]);
  });

  test("Cmd/Ctrl+C, V and D on slides in the strip", async () => {
    const t = await onNumbers();
    const strip = t.q(".sl-strip")!;
    strip.dispatchEvent(new FocusEvent("focus"));
    strip.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await tick();
    const data = t.clipboard("copy", strip);
    expect(JSON.parse(data.get(CLIP_TYPE)!).kind).toBe("slides");
    t.clipboard("paste", strip, Object.fromEntries(data));
    await tick();
    expect(t.deck.slides.map((s) => s.id)).toEqual(["cover", "numbers", "slide-3"]);
    expect(t.deck.read("slide-3").elements.map((e) => [e.id, e.text])).toEqual([
      ["title", "Highlights"],
      ["body", "- Revenue\n- Costs"],
      [expect.stringMatching(/^e\d+$/), "On track"],
    ]);
    t.key("d", { mod: true }, strip);
    await tick();
    expect(t.deck.slides).toHaveLength(4);
  });

  test("Cmd/Ctrl+Z and Shift+Z undo and redo", async () => {
    const t = await onNumbers();
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    t.key("Delete");
    await tick();
    t.key("z", { mod: true });
    await tick();
    expect(t.deck.getSlide("numbers")!.elements).toHaveLength(3);
    t.key("z", { mod: true, shift: true });
    await tick();
    expect(t.deck.getSlide("numbers")!.elements).toHaveLength(2);
  });

  test("Cmd/Ctrl+Enter presents from the current slide", async () => {
    const t = await onNumbers();
    t.key("Enter", { mod: true });
    await tick();
    const present = document.querySelector<HTMLElement>(".sl-present")!;
    expect(present.textContent).toContain("Highlights");
    expect(present.querySelector("[aria-live]")!.textContent).toBe("Slide 2 of 2");
  });
});

describe("slide strip", () => {
  test("lists slides; click selects; hidden slides are marked", async () => {
    const t = setup(SAMPLE);
    await tick();
    const opts = t.root.querySelectorAll('[role="option"]');
    expect([...opts].map((o) => o.getAttribute("aria-label"))).toEqual([
      "Slide 1: Q3 review",
      "Slide 2: Highlights",
    ]);
    t.deck.apply({ op: "hideSlide", slide: "numbers", hidden: true });
    await tick();
    expect(t.q('[data-slide="numbers"]')!.classList.contains("hidden")).toBe(true);
  });

  test("drag to reorder", async () => {
    const t = setup(SAMPLE);
    await tick();
    const strip = t.q(".sl-strip")!;
    const thumb = t.q('[data-slide="cover"]')!;
    const ev = (type: string, y: number) =>
      (type === "pointerdown" ? thumb : strip).dispatchEvent(
        new PointerEvent(type, { bubbles: true, clientY: y, button: 0, pointerId: 1 }),
      );
    ev("pointerdown", 20);
    ev("pointermove", 120);
    ev("pointermove", 230);
    await tick();
    expect(t.q(".sl-drop")).not.toBeNull();
    ev("pointerup", 230);
    await tick();
    expect(t.deck.slides.map((s) => s.id)).toEqual(["numbers", "cover"]);
  });

  test("context menu: duplicate, hide, delete", async () => {
    const t = setup(SAMPLE);
    await tick();
    const open = () => {
      t.q('[data-slide="cover"]')!.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
      return tick();
    };
    const item = (label: string) =>
      [...t.root.querySelectorAll<HTMLElement>(".sl-context button")].find(
        (b) => b.textContent === label,
      )!;
    await open();
    item("Duplicate slide").click();
    await tick();
    expect(t.deck.slides).toHaveLength(3);
    await open();
    item("Hide slide").click();
    await tick();
    expect(t.deck.getSlide("cover")!.hidden).toBe(true);
    await open();
    item("Delete slide").click();
    await tick();
    expect(t.deck.getSlide("cover")).toBeUndefined();
  });

  test("renders only the thumbnails in view for large decks", async () => {
    const ops = Array.from({ length: 200 }, (_, i) => ({
      op: "addSlide" as const,
      layout: "title-body" as const,
      content: { title: `Slide ${i + 1}` },
    }));
    const t = setup(ops);
    await tick();
    expect(t.root.querySelectorAll(".sl-thumb").length).toBeLessThan(20);
    expect(t.q(".sl-strip-inner")!.style.height).toBe(`${200 * 106 + 8}px`);
  });
});

describe("toolbar", () => {
  const button = (t: ReturnType<typeof setup>, label: string) =>
    t.q(`button[aria-label="${label}"]`)!;
  const menuItem = (t: ReturnType<typeof setup>, text: string) =>
    [...t.root.querySelectorAll<HTMLElement>(".sl-pop button")].find((b) =>
      b.textContent?.includes(text),
    )!;

  test("new slide with a layout goes after the current slide", async () => {
    const t = setup(SAMPLE);
    await tick();
    button(t, "New slide").click();
    await tick();
    menuItem(t, "Two columns").click();
    await tick();
    expect(t.deck.slides.map((s) => s.layout)).toEqual(["title", "two-column", "title-body"]);
    expect(t.q('[aria-selected="true"]')!.getAttribute("aria-label")).toBe("Slide 2");
  });

  test("insert text box, shape and table", async () => {
    const t = await onNumbers();
    button(t, "Text box").click();
    await tick();
    expect(t.editor()).not.toBeNull();
    button(t, "Shape").click();
    await tick();
    menuItem(t, "Ellipse").click();
    button(t, "Table").click();
    await tick();
    const types = t.deck
      .getSlide("numbers")!
      .elements.slice(3)
      .map((e) => e.type + (e.type === "shape" ? `:${e.shape}` : ""));
    expect(types).toEqual(["text", "shape:ellipse", "table"]);
  });

  test("style, fill and order apply to the selection", async () => {
    const t = await onNumbers();
    t.click(t.elNode("badge"), 1600, 100);
    await tick();
    button(t, "Text size").click();
    await tick();
    menuItem(t, "Large").click();
    button(t, "Fill").click();
    await tick();
    t.q<HTMLElement>('.sl-pop button[aria-label="#ef4444"]')!.click();
    button(t, "Arrange").click();
    await tick();
    menuItem(t, "Send to back").click();
    await tick();
    expect(t.deck.getSlide("numbers")!.elements[0]).toMatchObject({
      id: "badge",
      fill: "#ef4444",
      style: { size: "lg" },
    });
    button(t, "Bold").click();
    await tick();
    expect(t.deck.read("numbers").elements[0]!.text).toBe("**On track**");
  });

  test("layout, background and theme", async () => {
    const t = await onNumbers();
    button(t, "Layout").click();
    await tick();
    menuItem(t, "Two columns").click();
    button(t, "Background").click();
    await tick();
    t.q<HTMLElement>('.sl-pop button[aria-label="Theme surface"]')!.click();
    button(t, "Theme").click();
    await tick();
    menuItem(t, "Slate").click();
    await tick();
    expect(t.deck.getSlide("numbers")).toMatchObject({
      layout: "two-column",
      background: "surface",
    });
    expect(t.deck.theme).toBe("slate");
  });

  test("hidden when readOnly; people cannot edit, the handle still can", async () => {
    const t = setup(SAMPLE, { readOnly: true });
    await tick();
    expect(t.q(".sl-toolbar")).toBeNull();
    t.dblclick(t.elNode("title"));
    await tick();
    expect(t.editor()).toBeNull();
    expect(t.ref.current!.apply({ op: "setTitle", title: "x" }).ok).toBe(true);
  });
});

describe("notes and present mode", () => {
  test("notes edit the current slide's notes as Markdown", async () => {
    const t = await onNumbers();
    const ta = t.q<HTMLTextAreaElement>(".sl-notes textarea")!;
    ta.value = "Say **hi**";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    expect(t.deck.read("numbers").notes).toBe("Say **hi**");
    t.deck.apply({ op: "setNotes", slide: "numbers", text: "From an agent" });
    await tick();
    expect(t.q<HTMLTextAreaElement>(".sl-notes textarea")!.value).toBe("From an agent");
  });

  test("present: arrows move, hidden slides are skipped, Escape exits on the last slide shown", async () => {
    const t = setup([
      ...SAMPLE,
      { op: "addSlide", id: "x", layout: "blank", index: 2 },
      { op: "hideSlide", slide: "x", hidden: true },
    ]);
    await tick();
    t.ref.current!.present("cover");
    await tick();
    const p = document.querySelector<HTMLElement>(".sl-present")!;
    const live = () => p.querySelector("[aria-live]")!.textContent;
    expect(live()).toBe("Slide 1 of 2");
    p.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await tick();
    expect(live()).toBe("Slide 2 of 2");
    expect(p.textContent).toContain("Highlights");
    p.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(document.querySelector(".sl-present")).toBeNull();
    expect(t.q('[aria-selected="true"]')!.getAttribute("data-slide")).toBe("numbers");
  });
});

describe("handle", () => {
  test("apply, read, lint, select and flash", async () => {
    const t = setup(SAMPLE);
    const h = t.ref.current!;
    const res = h.apply(
      { op: "setText", slide: "numbers", element: "title", text: "New" },
      { origin: "agent" },
    );
    expect(res.ok).toBe(true);
    expect(h.read("numbers")).toMatchObject({ id: "numbers" });
    expect(h.lint()).toEqual(t.deck.lint());
    h.select("numbers", "badge");
    await tick();
    expect(t.q(".sl-box.sel")).not.toBeNull();
    if (res.ok) h.flash(res.changed);
    await tick();
    expect(t.q('[data-slide="numbers"]')!.classList.contains("flash")).toBe(true);
    expect(t.q(".sl-box.flash")).not.toBeNull();
    expect(() => h.select("nope")).toThrow("no slide");
  });

  test("onChange reports snapshots, ops and the origin", async () => {
    const calls: unknown[] = [];
    const t = setup(SAMPLE, {
      onChange: (snap, ops, info) => calls.push([snap.slides.length, ops?.[0]?.op, info.origin]),
    });
    t.ref.current!.apply({ op: "addSlide", layout: "blank" }, { origin: "agent" });
    t.ref.current!.undo();
    expect(calls).toEqual([
      [3, "addSlide", "agent"],
      [2, undefined, "agent"],
    ]);
  });
});

describe("text DOM", () => {
  test("paragraphs round-trip through the editor DOM", () => {
    const ps = [
      {
        runs: [
          { text: "A " },
          { text: "b", bold: true },
          { text: "c", link: "https://x.dev", italic: true },
        ],
      },
      { runs: [{ text: "item" }], list: "bullet" as const, level: 2 as const },
      { runs: [] },
      { runs: [{ text: "n" }], list: "number" as const },
    ];
    const div = document.createElement("div");
    div.innerHTML = paragraphsToHtml(ps);
    expect(domToParagraphs(div)).toEqual(ps);
  });
  test("pasted HTML structure is cleaned up", () => {
    const div = document.createElement("div");
    div.innerHTML =
      '<p>One <span style="font-weight:700">two</span></p>three<br>four<ul><li>x</li></ul>';
    expect(domToParagraphs(div)).toEqual([
      { runs: [{ text: "One " }, { text: "two", bold: true }] },
      { runs: [{ text: "three" }] },
      { runs: [{ text: "four" }] },
      { runs: [{ text: "x" }], list: "bullet" },
    ]);
  });
});
