// The editing table from plan.md, one test (or more) per row, driven through
// DOM events in happy-dom.

import { cleanup } from "@testing-library/preact";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { setup, tick } from "./testing.tsx";

afterEach(() => cleanup());

describe("rendering", () => {
  test("blocks render with semantic elements", () => {
    const t = setup(
      '# Title\n\nText with **bold** and [a link](https://x.y)\n\n- one\n  - two\n1. first\n2. second\n- [x] done\n\n> quote\n\n```js\ncode\n```\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![alt](https://x.y/i.png "cap")',
    );
    const r = t.root;
    expect(r.querySelector("h1")?.textContent).toBe("Title");
    expect(r.querySelector("p strong")?.textContent).toBe("bold");
    expect(r.querySelector("p a")?.getAttribute("href")).toBe("https://x.y");
    expect(r.querySelectorAll("ul.dc-list > li").length).toBe(3);
    expect([...r.querySelectorAll("ol .dc-marker")].map((m) => m.textContent)).toEqual([
      "1.",
      "2.",
    ]);
    expect(r.querySelector(".dc-check")).toHaveProperty("checked", true);
    expect(r.querySelector("blockquote")?.textContent).toBe("quote");
    expect(r.querySelector("pre")?.textContent).toBe("code");
    expect(r.querySelector("hr")).not.toBeNull();
    expect(r.querySelector("th")?.textContent).toBe("a");
    expect(r.querySelector("img")?.getAttribute("alt")).toBe("alt");
    expect(r.querySelector("figcaption")?.textContent).toBe("cap");
    expect(r.getAttribute("role")).toBe("textbox");
    expect(r.getAttribute("aria-multiline")).toBe("true");
  });

  test("an agent edit re-renders only the changed block", async () => {
    const t = setup("one\n\ntwo");
    const second = t.el("b2");
    t.apply([{ op: "update", block: "b1", markdown: "*ONE*" }]);
    await tick();
    expect(t.el("b1").innerHTML).toBe("<em>ONE</em>");
    expect(t.el("b2")).toBe(second);
  });
});

describe("typing", () => {
  test("typing inserts text through operations and keeps the caret", async () => {
    const t = setup("Hello");
    t.caret("b1", 5);
    t.type(" world");
    expect(t.md()).toBe("Hello world");
    expect(t.domSel()).toEqual({ path: "b1", anchor: 11, focus: 11 });
    expect(t.el("b1").textContent).toBe("Hello world");
  });

  test("typing replaces a selection and inherits marks", () => {
    const t = setup("a **bold** c");
    t.caret("b1", 6);
    t.type("er");
    expect(t.md()).toBe("a **bolder** c");
    t.caret("b1", 0, 1);
    t.type("A");
    expect(t.md()).toBe("A **bolder** c");
  });

  test("typing is one undo step per word", async () => {
    const t = setup("x");
    t.caret("b1", 1);
    t.type(" hello world");
    expect(t.md()).toBe("x hello world");
    t.key("z", { meta: true, ctrl: true });
    expect(t.md()).toBe("x hello");
    t.key("z", { meta: true, ctrl: true });
    expect(t.md()).toBe("x");
    t.key("z", { meta: true, ctrl: true, shift: true });
    await tick();
    expect(t.md()).toBe("x hello");
    // The word group includes its trailing space.
    expect(t.domSel()?.anchor).toBe(8);
  });

  test("Backspace and Delete remove characters; whole emoji at once", () => {
    const t = setup("ab👍c");
    t.caret("b1", 4);
    t.input("deleteContentBackward");
    expect(t.md()).toBe("abc");
    t.caret("b1", 0);
    t.input("deleteContentForward");
    expect(t.md()).toBe("bc");
    t.caret("b1", 2);
    t.input("deleteWordBackward");
    expect(t.md()).toBe("");
  });

  test("Shift+Enter inserts a line break inside the block", () => {
    const t = setup("one");
    t.caret("b1", 3);
    t.input("insertLineBreak");
    t.type("two");
    expect(t.doc.blocks).toHaveLength(1);
    expect(t.md()).toBe("one\\\ntwo");
  });

  test("spell-check replacement uses the target range", () => {
    const t = setup("teh cat");
    t.caret("b1", 7);
    const el = t.el("b1");
    const text = el.firstChild!;
    const e = new InputEvent("beforeinput", {
      inputType: "insertReplacementText",
      data: "the",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(e, "getTargetRanges", {
      value: () => [{ startContainer: text, startOffset: 0, endContainer: text, endOffset: 3 }],
    });
    el.dispatchEvent(e);
    expect(t.md()).toBe("the cat");
  });

  test("IME composition is read back from the DOM at compositionend", () => {
    const t = setup("ab");
    t.caret("b1", 1);
    const el = t.el("b1");
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    // The browser writes the composed text into the DOM itself.
    (el.firstChild as Text).data = "aかb";
    el.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertCompositionText",
        data: "か",
        bubbles: true,
        cancelable: false,
      }),
    );
    el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "か" }));
    expect(t.md()).toBe("aかb");
    expect(t.el("b1").textContent).toBe("aかb");
  });

  test("an agent edit during typing keeps the caret", async () => {
    const t = setup("first\n\nsecond");
    t.caret("b2", 3);
    t.apply([{ op: "insert", before: "b1", markdown: "agent" }]);
    await tick();
    expect(t.domSel()).toEqual({ path: "b2", anchor: 3, focus: 3 });
  });
});

describe("Enter and Backspace", () => {
  test("Enter splits a block; the new block gets a generated id", async () => {
    const t = setup("Hello world");
    t.caret("b1", 5);
    t.input("insertParagraph");
    await tick();
    expect(t.doc.read()).toBe("Hello <!-- b1 -->\n\nworld <!-- b2 -->");
    expect(t.domSel()).toEqual({ path: "b2", anchor: 0, focus: 0 });
  });

  test("Enter in a list continues it; in an empty item ends it", async () => {
    const t = setup("- [x] one");
    t.caret("b1", 3);
    t.input("insertParagraph");
    await tick();
    expect(t.md()).toBe("- [x] one\n- [ ]");
    t.input("insertParagraph");
    await tick();
    expect(t.doc.blocks.map((b) => b.type)).toEqual(["todo", "paragraph"]);
  });

  test("Enter at the end of a heading starts a paragraph; at the start adds a block above", async () => {
    const t = setup("# Title");
    t.caret("b1", 5);
    t.input("insertParagraph");
    await tick();
    expect(t.doc.blocks.map((b) => b.type)).toEqual(["heading", "paragraph"]);
    t.caret("b1", 0);
    t.input("insertParagraph");
    await tick();
    expect(t.doc.blocks.map((b) => b.type)).toEqual(["paragraph", "heading", "paragraph"]);
    expect(t.domSel()?.path).toBe("b1");
  });

  test("Enter in code inserts a newline; on an empty last line leaves the block", async () => {
    const t = setup("```\nx\n```");
    t.caret("b1", 1);
    t.input("insertParagraph");
    expect(t.doc.getBlock("b1")).toMatchObject({ text: "x\n" });
    t.input("insertParagraph");
    await tick();
    expect(t.doc.blocks.map((b) => b.type)).toEqual(["code", "paragraph"]);
    expect(t.doc.getBlock("b1")).toMatchObject({ text: "x" });
  });

  test("Backspace at the start: outdent, then to text, then merge", async () => {
    const t = setup("para\n\n- one\n  - **two**");
    t.caret("b3", 0);
    t.input("deleteContentBackward");
    expect(t.doc.getBlock("b3")).toMatchObject({ type: "bullet", level: 0 });
    t.input("deleteContentBackward");
    expect(t.doc.getBlock("b3")).toMatchObject({ type: "paragraph" });
    await tick();
    t.caret("b3", 0);
    t.input("deleteContentBackward");
    await tick();
    expect(t.md()).toBe("para\n\n- one**two**");
    expect(t.domSel()).toEqual({ path: "b2", anchor: 3, focus: 3 });
  });

  test("Delete at the end merges the next block", () => {
    const t = setup("a\n\nb");
    t.caret("b1", 1);
    t.input("deleteContentForward");
    expect(t.md()).toBe("ab");
  });

  test("Backspace before a divider selects it; again deletes it", async () => {
    const t = setup("a\n\n---\n\nb");
    t.caret("b3", 0);
    t.input("deleteContentBackward");
    await tick();
    expect(t.root.querySelector(".dc-selected")?.getAttribute("data-block-id")).toBe("b2");
    t.key("Backspace");
    expect(t.md()).toBe("a\n\nb");
  });
});

describe("Markdown shortcuts and slash menu", () => {
  test.each([
    ["# ", "heading"],
    ["## ", "heading"],
    ["- ", "bullet"],
    ["* ", "bullet"],
    ["1. ", "number"],
    ["[] ", "todo"],
    ["> ", "quote"],
  ])("%j turns a paragraph into %s, and undo brings the characters back", (typed, type) => {
    const t = setup("text");
    t.caret("b1", 0);
    t.type(typed);
    expect(t.doc.getBlock("b1")?.type).toBe(type);
    expect(t.doc.read()).toContain("text");
    t.key("z", { meta: true, ctrl: true });
    expect(t.doc.getBlock("b1")).toMatchObject({
      type: "paragraph",
      runs: [{ text: typed + "text" }],
    });
  });

  test("``` makes a code block and --- a divider", async () => {
    const t = setup("x");
    t.caret("b1", 1);
    t.input("deleteContentBackward");
    t.type("```");
    expect(t.doc.getBlock("b1")).toMatchObject({ type: "code", text: "" });
    const u = setup("y");
    u.caret("b1", 0, 1);
    u.type("---");
    await tick();
    expect(u.doc.blocks.map((b) => b.type)).toEqual(["divider", "paragraph"]);
  });

  test("/ opens the menu, typing filters, Enter applies", async () => {
    const t = setup("x");
    t.caret("b1", 1);
    t.input("insertParagraph");
    await tick();
    t.type("/hea");
    await tick();
    expect(
      [...t.container.querySelectorAll(".dc-slash .dc-item")].map((i) => i.textContent),
    ).toEqual(["Heading 1#", "Heading 2##", "Heading 3###"]);
    t.key("ArrowDown");
    t.key("Enter");
    await tick();
    expect(t.doc.getBlock("b2")).toEqual({ id: "b2", type: "heading", level: 2, runs: [] });
    expect(t.container.querySelector(".dc-slash")).toBeNull();
  });

  test("slash menu inserts a table and a divider", async () => {
    const t = setup("x");
    t.caret("b1", 1);
    t.type(" /tab");
    t.key("Enter");
    await tick();
    expect(t.doc.blocks.map((b) => b.type)).toEqual(["paragraph", "table"]);
    expect(t.doc.getBlock("b1")).toMatchObject({ runs: [{ text: "x " }] });
    expect(t.domSel()?.path).toBe("b2:c:0:0");
  });

  test("Escape closes the menu and keeps the text", async () => {
    const t = setup("");
    t.apply([{ op: "insert", blocks: [{ id: "p", type: "paragraph", text: "" }] }]);
    await tick();
    t.caret("p", 0);
    t.type("/x");
    await tick();
    expect(t.container.querySelector(".dc-slash")).not.toBeNull();
    t.key("Escape");
    await tick();
    expect(t.container.querySelector(".dc-slash")).toBeNull();
    expect(t.md()).toBe("/x");
  });
});

describe("marks, lists and keys", () => {
  test("Cmd/Ctrl+B, I, Shift+X, E toggle marks on the selection", () => {
    const t = setup("make this bold");
    t.caret("b1", 5, 9);
    t.key("b", { meta: true, ctrl: true });
    expect(t.md()).toBe("make **this** bold");
    t.key("i", { meta: true, ctrl: true });
    t.key("x", { meta: true, ctrl: true, shift: true });
    t.key("e", { meta: true, ctrl: true });
    expect(t.doc.getBlock("b1")).toMatchObject({
      runs: [
        { text: "make " },
        { text: "this", bold: true, italic: true, strike: true, code: true },
        { text: " bold" },
      ],
    });
    t.key("b", { meta: true, ctrl: true });
    expect(t.doc.getBlock("b1")).toMatchObject({
      runs: [
        { text: "make " },
        { text: "this", italic: true, strike: true, code: true },
        { text: " bold" },
      ],
    });
  });

  test("Cmd/Ctrl+B with a caret marks the next typed text", () => {
    const t = setup("a");
    t.caret("b1", 1);
    t.key("b", { meta: true, ctrl: true });
    t.type("bc");
    expect(t.md()).toBe("a**bc**");
  });

  test("Cmd/Ctrl+K opens the link editor; applying sets the link", async () => {
    const t = setup("see docs");
    t.caret("b1", 4, 8);
    t.key("k", { meta: true, ctrl: true });
    await tick();
    const input = t.container.querySelector(".dc-link-edit input") as HTMLInputElement;
    expect(input).not.toBeNull();
    input.value = "example.com/docs";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    (t.container.querySelector(".dc-link-edit") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    expect(t.md()).toBe("see [docs](https://example.com/docs)");
  });

  test("Tab and Shift+Tab change list levels", () => {
    const t = setup("- a\n- b");
    t.caret("b2", 0);
    t.key("Tab");
    expect(t.doc.getBlock("b2")).toMatchObject({ level: 1 });
    t.key("Tab", { shift: true });
    expect(t.doc.getBlock("b2")).toMatchObject({ level: 0 });
  });

  test("Tab moves through table cells and adds a row at the end", async () => {
    const t = setup("| a | b |\n|---|---|\n| 1 | 2 |");
    t.caret({ block: "b1", cell: [1, 1] }, 0);
    t.key("Tab");
    await tick();
    expect(t.doc.getBlock("b1")).toMatchObject({
      rows: [
        [[], []],
        [[], []],
        [[], []],
      ].map(() => expect.anything()),
    });
    expect(t.domSel()?.path).toBe("b1:c:2:0");
    t.type("x");
    expect(t.md()).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |\n| x |  |");
  });

  test("the to-do checkbox toggles through an op", async () => {
    const t = setup("- [ ] task");
    (t.root.querySelector(".dc-check") as HTMLInputElement).click();
    expect(t.md()).toBe("- [x] task");
  });

  test("arrow keys at block edges move to the neighbouring block", () => {
    const t = setup("one\n\ntwo");
    t.caret("b1", 3);
    t.key("ArrowRight");
    expect(t.domSel()).toEqual({ path: "b2", anchor: 0, focus: 0 });
    t.key("ArrowLeft");
    expect(t.domSel()).toEqual({ path: "b1", anchor: 3, focus: 3 });
    t.key("ArrowDown");
    expect(t.domSel()?.path).toBe("b2");
  });
});

describe("block selection", () => {
  test("Escape selects the block; Shift+Arrow extends; Cmd/Ctrl+A twice selects all", async () => {
    const t = setup("a\n\nb\n\nc");
    t.caret("b1", 0);
    t.key("Escape");
    await tick();
    expect(
      [...t.root.querySelectorAll(".dc-selected")].map((e) => e.getAttribute("data-block-id")),
    ).toEqual(["b1"]);
    t.key("ArrowDown", { shift: true });
    await tick();
    expect(
      [...t.root.querySelectorAll(".dc-selected")].map((e) => e.getAttribute("data-block-id")),
    ).toEqual(["b1", "b2"]);
    t.caret("b3", 0, 1);
    t.key("a", { meta: true, ctrl: true });
    await tick();
    expect(t.root.querySelectorAll(".dc-selected")).toHaveLength(3);
  });

  test("Shift+ArrowDown on the last line selects across blocks; Delete removes them", async () => {
    const t = setup("a\n\nb\n\nc");
    t.caret("b1", 1);
    t.key("ArrowDown", { shift: true });
    await tick();
    t.key("Delete");
    await tick();
    expect(t.md()).toBe("c");
  });

  test("copy and cut blocks as Markdown and HTML; paste them back", async () => {
    const t = setup("# T\n\n- **x**");
    t.caret("b1", 0);
    t.key("Escape");
    t.key("ArrowDown", { shift: true });
    await tick();
    const out = t.copy("cut");
    expect(out["text/plain"]).toBe("# T\n\n- **x**");
    expect(out["text/html"]).toContain("<h1>T</h1>");
    await tick();
    expect(t.md()).toBe("");
    t.caret(t.doc.blocks[0]!.id, 0);
    t.paste(out);
    await tick();
    expect(t.md()).toBe("# T\n\n- **x**");
  });

  test("typing over selected blocks replaces them", async () => {
    const t = setup("a\n\nb");
    t.caret("b1", 0);
    t.key("Escape");
    t.key("ArrowDown", { shift: true });
    t.key("Z");
    await tick();
    expect(t.md()).toBe("Z");
  });
});

describe("clipboard", () => {
  test("copy inside a block: plain text when unmarked, Markdown when marked", () => {
    const t = setup("a*b **c**");
    t.caret("b1", 0, 3);
    expect(t.copy()["text/plain"]).toBe("a*b");
    t.caret("b1", 2, 5);
    const out = t.copy();
    expect(out["text/plain"]).toBe("b **c**");
    expect(out["text/html"]).toBe("b <strong>c</strong>");
  });

  test("pasting Markdown text builds blocks and merges the ends", async () => {
    const t = setup("start end");
    t.caret("b1", 6);
    t.paste({ "text/plain": "**mid**\n\n## Head\n\n- item" });
    await tick();
    expect(t.md()).toBe("start **mid**\n\n## Head\n\n- itemend");
    expect(t.domSel()).toEqual({ path: "b3", anchor: 4, focus: 4 });
  });

  test("pasting HTML (Google Docs style) keeps marks", () => {
    const t = setup("x");
    t.caret("b1", 1);
    t.paste({
      "text/html":
        '<b style="font-weight:normal" id="docs-internal-guid-1"><span style="font-weight:700">Bold</span><span> plain</span></b>',
      "text/plain": "Bold plain",
    });
    expect(t.md()).toBe("x**Bold** plain");
  });

  test("pasting plain text lines makes paragraphs; one line stays inline", () => {
    const t = setup("x");
    t.caret("b1", 1);
    t.paste({ "text/plain": " and 2 * 3" });
    expect(t.md()).toBe("x and 2 \\* 3");
    t.caret("b1", 0);
    t.paste({ "text/plain": "line one\nline two\n" });
    expect(t.md()).toBe("line one\n\nline twox and 2 \\* 3");
  });

  test("a heading pasted into an empty paragraph takes its type", async () => {
    const t = setup("");
    t.apply([{ op: "insert", blocks: [{ id: "p", type: "paragraph", text: "" }] }]);
    await tick();
    t.caret("p", 0);
    t.paste({ "text/plain": "## Pasted" });
    expect(t.doc.getBlock("p")).toMatchObject({ type: "heading", level: 2 });
  });

  test("paste into a code block is literal text", () => {
    const t = setup("```\n\n```");
    t.caret("b1", 0);
    t.paste({ "text/plain": "# not a heading\n- x" });
    expect(t.doc.getBlock("b1")).toMatchObject({ type: "code", text: "# not a heading\n- x" });
  });
});

describe("toolbar, title, find", () => {
  test("toolbar block type and list buttons act on the caret's block", async () => {
    const t = setup("text");
    t.caret("b1", 2);
    await tick();
    const select = t.container.querySelector(".dc-type") as HTMLSelectElement;
    select.value = "h2";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(t.doc.getBlock("b1")).toMatchObject({ type: "heading", level: 2 });
    (t.container.querySelector('[aria-label="Numbered list"]') as HTMLButtonElement).click();
    expect(t.doc.getBlock("b1")).toMatchObject({ type: "number" });
    (t.container.querySelector('[aria-label="Numbered list"]') as HTMLButtonElement).click();
    expect(t.doc.getBlock("b1")).toMatchObject({ type: "paragraph" });
    (t.container.querySelector('[aria-label="Divider"]') as HTMLButtonElement).click();
    expect(t.doc.blocks.map((b) => b.type)).toEqual(["paragraph", "divider", "paragraph"]);
  });

  test("the title edits through setTitle and groups typing", () => {
    const t = setup("x");
    const title = t.container.querySelector(".dc-title") as HTMLTextAreaElement;
    for (const v of ["R", "Re", "Rep"]) {
      title.value = v;
      title.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(t.doc.title).toBe("Rep");
    t.doc.undo();
    expect(t.doc.title).toBe("");
  });

  test("find counts matches; replace and replace all go through ops", async () => {
    const t = setup("cat and cat\n\n| cat |\n|---|\n| dog |");
    t.caret("b1", 0);
    t.key("h", { meta: true, ctrl: true });
    await tick();
    const input = t.container.querySelector(
      '.dc-find input[aria-label="Find"]',
    ) as HTMLInputElement;
    input.value = "cat";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    expect(t.container.querySelector(".dc-count")?.textContent).toBe("1 of 3");
    const rep = t.container.querySelector(
      '.dc-find input[aria-label="Replace with"]',
    ) as HTMLInputElement;
    rep.value = "cow";
    rep.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    const buttons = [
      ...t.container.querySelectorAll(".dc-find .dc-text-btn"),
    ] as HTMLButtonElement[];
    buttons
      .find((b) => b.textContent === "Replace" && b.closest(".dc-row") === rep.closest(".dc-row"))!
      .click();
    await tick();
    expect(t.md()).toContain("cow and cat");
    buttons.find((b) => b.textContent === "Replace all")!.click();
    await tick();
    expect(t.md()).toBe("cow and cow\n\n| cow |\n| --- |\n| dog |");
  });
});

describe("handle and props", () => {
  test("handle applies, reads and flashes; onChange reports origin", async () => {
    const onChange = vi.fn();
    const t = setup("x", { onChange });
    const res = t.ref.current!.apply({ op: "insert", markdown: "## Agent" }, { origin: "agent" });
    expect(res.ok).toBe(true);
    expect(t.ref.current!.read()).toBe("x <!-- b1 -->\n\n## Agent <!-- b2 -->");
    expect(t.ref.current!.outline()).toEqual([{ id: "b2", level: 2, text: "Agent" }]);
    expect(onChange.mock.calls[0]![2]).toEqual({ source: "apply", origin: "agent" });
    t.ref.current!.flash(["b2"], { duration: 10 });
    await tick();
    expect(t.root.querySelector(".dc-flash")?.getAttribute("data-block-id")).toBe("b2");
    await new Promise((r) => setTimeout(r, 20));
    expect(t.root.querySelector(".dc-flash")).toBeNull();
  });

  test("readOnly blocks people but not the handle", async () => {
    const t = setup("x", { readOnly: true });
    expect(t.el("b1").getAttribute("contenteditable")).toBe("false");
    expect(t.container.querySelector(".dc-toolbar")).toBeNull();
    t.caret("b1", 1);
    t.type("y");
    expect(t.md()).toBe("x");
    expect(t.ref.current!.apply({ op: "insert", markdown: "z" }).ok).toBe(true);
  });

  test("an empty document offers a place to start", async () => {
    const t = setup();
    const start = t.container.querySelector(".dc-empty-doc") as HTMLElement;
    start.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await tick();
    expect(t.doc.blocks).toHaveLength(1);
    t.type("hi");
    expect(t.md()).toBe("hi");
  });
});
