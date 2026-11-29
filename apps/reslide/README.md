<h1 align="center">re/slide</h1>

<p align="center">
  <strong>An agent-first slide editor.</strong><br>
  AI agents build decks with JSON operations; people edit them like Google Slides or Keynote.<br>
  Preact, React, a plain <code>&lt;script&gt;</code> tag or an HTML artifact. Zero runtime dependencies.
</p>

<p align="center">
  <a href="https://valschr.github.io/re-editors/slide/"><strong>Live demo</strong></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#operations">Operations</a> ·
  <a href="#reading-back-and-warnings">Reading back</a> ·
  <a href="#agent-guide">Agent guide</a>
</p>

> Part of the re/ family with [re/sheet](../resheet) and [re/doc](../redoc). Package:
> `@valschr/reslide` (not yet published). Screenshots and a short video come with the first release.

## Why re/slide

Slide tools give agents a canvas of absolutely positioned boxes and no way to
tell whether the result looks broken. re/slide starts from the agent: slides
use named layouts whose placeholders are addressed by role (`title`, `body`),
free placement is px on a fixed 1920×1080 canvas, text goes in and out as
Markdown, and every successful batch comes back with layout warnings (text
that overflows its box, elements off the canvas, overlapping text, empty
placeholders, too many words) computed without rendering.

```json
[
  { "op": "setTheme", "theme": "slate" },
  {
    "op": "addSlide",
    "id": "cover",
    "layout": "title",
    "content": { "title": "Q3 review", "subtitle": "Finance · Oct 2026" }
  },
  {
    "op": "addSlide",
    "id": "numbers",
    "layout": "title-body",
    "content": {
      "title": "Highlights",
      "body": "- Revenue **+12%**\n- Costs flat\n  - Hiring paused"
    }
  },
  {
    "op": "addElement",
    "slide": "numbers",
    "type": "shape",
    "id": "badge",
    "shape": "rounded",
    "x": 1500,
    "y": 80,
    "w": 320,
    "h": 96,
    "fill": "accent",
    "text": "On track"
  },
  { "op": "setNotes", "slide": "numbers", "text": "Mention the hiring pause." }
]
```

## Features

**For agents**

- Slides and elements with stable ids, chosen by the agent or generated (`s3`, `e12`, never reused); slides also accept a 1-based position
- Seven layouts (title, title + body, two columns, section, image + text, quote, blank) whose placeholders are written by role: `{"title": "Q3", "body": "- Up 12%"}`
- Text as Markdown in and out: bold, italic, strikethrough, code, links, bullet and numbered lists with four levels
- Named text sizes (`xs` … `title`) and theme colours (`text`, `muted`, `accent`, `background`, `surface`) so slides stay consistent
- Atomic batches (one bad op changes nothing, one undo step per batch) and errors that name the fix: `ops[0]: unknown element "titel" on slide "numbers" (did you mean "title"?). Elements: title, body, badge`
- Layout warnings in every result, so an agent sees a broken slide without rendering it
- `AGENT_GUIDE` (under 400 tokens) and `opsSchema` / `opsToolSchema` for tool definitions
- A headless core (`@valschr/reslide/core`) that runs in Node with no DOM, with pptx export

**For people**

- A Google Slides layout, calmer: slide strip on the left, the slide in the middle, speaker notes below
- Select, move with snapping guides, resize (Shift keeps the aspect ratio), nudge with the arrow keys
- Edit text in place with Markdown shortcuts (`- `, `1. `), Tab levels, Cmd/Ctrl+B, I, K
- Text boxes, rectangles, rounded rectangles, ellipses, lines, images (pick, drop or paste) and tables
- Copy, cut, paste and duplicate elements and slides; tab-separated text (a re/sheet range) pastes as a table
- Reorder slides by dragging; hide, duplicate and delete them from the right-click menu
- Four deck themes (light, dark, slate, warm) with system fonts, per-slide backgrounds
- Present mode: full screen, arrow keys or clicks, hidden slides skipped
- Editor chrome follows shadcn/ui CSS variables and dark mode; slide content always uses the deck theme
- pptx export with a real slide master, one layout per re/slide layout, placeholders, lists, tables, images and notes

## Quick start

```sh
npm install @valschr/reslide preact
```

```tsx
import { createDeck, Reslide } from "@valschr/reslide";
import "@valschr/reslide/styles.css";

const deck = createDeck();
deck.apply({ op: "addSlide", layout: "title", content: { title: "Hello" } });

export function App() {
  return <Reslide deck={deck} height={640} onChange={(snapshot) => save(snapshot)} />;
}
```

React: `import { Reslide } from "@valschr/reslide/react"` (Preact is bundled in).
Script tag or artifact: load `dist/reslide.umd.js`, then
`const editor = Reslide.mount(el, { height: 640 })`; `editor.apply(...)`.

Headless, in Node or an agent's tool:

```ts
import { createDeck } from "@valschr/reslide/core";
const deck = createDeck();
const res = deck.apply([
  {
    op: "addSlide",
    id: "plan",
    layout: "title-body",
    content: { title: "Plan", body: "1. Draft\n2. Review" },
  },
]);
// res = { ok: true, changed: { slides: [{ id: "plan", index: 1 }], elements: [...], deck: false }, inserted: ["plan"], deleted: [], warnings: [] }
deck.read("plan"); // { id, index, layout, elements: [{ id: "title", text: "Plan", ... }, ...], warnings }
const bytes = await deck.toPPTX();
```

## Operations

| `op`             | Fields                                                                                                                                 | Effect                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `addSlide`       | `layout`, `id?`, `index?`, `content?`                                                                                                  | `content` maps placeholder roles to Markdown (`image`: a URL)                        |
| `deleteSlide`    | `slide`                                                                                                                                |                                                                                      |
| `moveSlide`      | `slide`, `index`                                                                                                                       | 1-based target position                                                              |
| `duplicateSlide` | `slide`, `id?`, `index?`                                                                                                               | Right after the slide by default; new ids for its non-placeholder elements           |
| `setLayout`      | `slide`, `layout`                                                                                                                      | Placeholders move to the new boxes and keep their text; lost roles become text boxes |
| `setText`        | `slide`, `element`, `text`                                                                                                             | Replaces a text box's, placeholder's or shape's text with Markdown                   |
| `addElement`     | `slide`, `type`, `id?`, `x`, `y`, `w`, `h`, plus `text`, `style` / `src`, `alt`, `fit` / `shape`, `fill`, `stroke` / `cells`, `header` | `text`, `image`, `shape`, `table`                                                    |
| `updateElement`  | `slide`, `element`, any of `x`, `y`, `w`, `h`, `style`, `src`, `alt`, `fit`, `fill`, `stroke`, `cells`, `header`, `z`                  | `z`: `front`, `back`, `forward`, `backward`; `null` resets a colour or style field   |
| `deleteElement`  | `slide`, `element`                                                                                                                     | Placeholders too                                                                     |
| `setNotes`       | `slide`, `text`                                                                                                                        | Markdown                                                                             |
| `setBackground`  | `slide`, `color`                                                                                                                       | `null`: the theme background                                                         |
| `setTheme`       | `theme`, `overrides?`                                                                                                                  | `light`, `dark`, `slate`, `warm`; overrides replace theme colours                    |
| `setTitle`       | `title`                                                                                                                                | Deck title                                                                           |
| `hideSlide`      | `slide`, `hidden`                                                                                                                      | Hidden slides are skipped in present mode                                            |

`slide` is an id (`"intro"`) or a 1-based position (`3`). Inside one batch, a
position refers to the deck after the earlier ops of that batch; ids are safer.
Fields that do not apply to an element's type are rejected with a message.

## Reading back and warnings

```ts
deck.read(); // outline: { title, theme, slideCount, slides: [{ index, id, layout, title, warnings }] }, 200 at a time
deck.read("numbers"); // one slide: elements with Markdown text, notes, warnings (long data: URLs shortened)
deck.lint(); // every warning in the deck
deck.snapshot(); // versioned JSON
```

Warnings: `overflow` (text does not fit its box, estimated from font metrics
without a DOM), `offCanvas`, `overlap` (two text elements), `emptyPlaceholder`,
`tooMuchText` (more than 60 words on a slide). The editor measures overflow
exactly and outlines the element in red.

Fluent API (builds the same operations):
`deck.addSlide("title-body", { id: "numbers" }).setTitle("Highlights").setBody("- Revenue +12%")`,
`deck.slide("numbers").element("badge").move(1500, 80).setFill("accent")`,
`deck.slide(2).delete()`.

## Agent guide

Put this in the system prompt (exported as `AGENT_GUIDE`):

<!-- AGENT_GUIDE:START (generated by `vp run readme:guide`) -->

```text
Ops: JSON array, one atomic batch (all or nothing, one undo step).
Slides: 1920x1080 px canvas; refer to one by id (prefer ids) or 1-based position.
Layouts: title, title-body, two-column, section, image-text, quote, blank. Placeholders use their role as element id: title subtitle body left right image.
Text is Markdown, a paragraph per line: **bold** *italic* [link](url); "- " bullet, "1. " number, 2 spaces indent a level.
addSlide layout id? index? content{role:text} | deleteSlide | moveSlide index | duplicateSlide | setLayout layout | hideSlide hidden
setText element text | setNotes text | setBackground color | setTheme theme(light|dark|slate|warm) | setTitle title
addElement type(text|image|shape|table) id? x y w h + text, src, shape(rect|rounded|ellipse|line) fill, cells
updateElement element x y w h style fill src cells z(front|back) | deleteElement element
style: size(xs sm md lg xl 2xl title) align valign color; colors: text muted accent background surface #rrggbb.
read() lists slides; read(slide) gives elements. Result has warnings: fix them.
Example:
[{"op":"addSlide","id":"plan","layout":"title-body","content":{"title":"Plan","body":"- Hire **two**\n  - Q1"}},{"op":"addElement","slide":"plan","type":"shape","shape":"rect","x":120,"y":230,"w":200,"h":8,"fill":"accent"}]
```

<!-- AGENT_GUIDE:END -->

## Component

```tsx
<Reslide
  deck={deck} // or initialSnapshot={...}
  onChange={(snapshot, ops, { source, origin }) => {}}
  readOnly={false}
  height={560}
  toolbar
  notes
/>
```

The `ref` gives a handle: `apply`, `snapshot`, `read`, `lint`,
`present(slide?)`, `undo`, `redo`, `select(slide, element?)`,
`flash(result.changed)` (highlight what an agent changed), `focus`.

## Keyboard

| Keys                        | Action                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| Click, Shift+click          | Select an element, add to the selection                                                    |
| Drag, arrow keys            | Move (Shift+arrow: 10 px); snaps to the slide centre and other elements (Alt: no snapping) |
| Handles                     | Resize; Shift keeps the aspect ratio                                                       |
| Double-click, Enter         | Edit text in place (a table cell, or replace an image); Escape leaves editing              |
| `- `, `1. `, Tab, Shift+Tab | Start a list, change its level                                                             |
| Cmd/Ctrl+B, I, K            | Bold, italic, link                                                                         |
| Delete, Backspace           | Delete the selected elements (or the slide, in the strip)                                  |
| Cmd/Ctrl+C, X, V, D         | Copy, cut, paste, duplicate (elements or slides, by focus)                                 |
| Cmd/Ctrl+Z, Shift+Z         | Undo, redo                                                                                 |
| Cmd/Ctrl+Enter              | Present from the current slide                                                             |

## License

MIT
