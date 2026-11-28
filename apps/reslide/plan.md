# re/slide: build plan

Nov 28, 2026 · @Valentin

## Goal and scope

Build an open-source Preact slide editor that AI agents can create and edit
reliably, and that people can edit like Google Slides or Keynote. It must run
inside a Claude artifact as well as in a Preact or React app.

Read `STACK.md` at the repository root first; its rules apply here. resheet
(`apps/resheet`) is the reference implementation: copy its patterns, and move
code into `packages/kit` when re/slide needs it unchanged (see STACK.md,
Shared code).

Sections marked as decisions are settled. Anything under Open questions needs
the owner's answer before you rely on it.

**In v1**

- A deck of 16:9 slides on a fixed 1920×1080 canvas, scaled to fit
- Layouts with placeholders: title, title + body, two columns, section,
  image + text, quote, blank
- Elements: text box, image, shape (rectangle, rounded rectangle, ellipse,
  line), simple table (text cells)
- Text: inline Markdown (bold, italic, strikethrough, code, links), bullet and
  numbered lists with indent levels, alignment, a size scale
- Deck themes: a small set of presets (fonts, background, text and accent
  colours), plus per-slide background colour
- Speaker notes per slide
- Present mode: full screen, arrow keys, click to advance, Escape to exit
- Human editing: slide strip (add, duplicate, delete, reorder by drag),
  select, move, resize, edit text in place, copy and paste, undo and redo
- pptx export
- Agent interface: JSON operations, a mirrored JS API, read-back of state,
  layout warnings

**Not in v1** (put in LATER.md)

- Charts, embedded spreadsheets, video, audio
- Animations and transitions
- Rotation, grouping, gradients, shadows, custom fonts
- Aspect ratios other than 16:9
- pptx import, PDF export, Markdown export
- Comments, real-time collaboration

**Targets**

- 200 slides with up to 50 elements each: smooth slide switching and dragging
- Zero runtime dependencies; Preact 11 and React 18+ as optional peers
- Bundle size goal for the UMD file (Preact included): measure at milestone 1,
  then set the CI limit with the owner. Report the real number.

## Settled decisions

| Topic | Decision | Reason |
| --- | --- | --- |
| Agent edit format | JSON operations, validated against a schema | Same as resheet; models produce this shape for tool calls |
| Slide addressing | Stable ids, chosen by the agent or generated; a 1-based index is also accepted | Ids survive inserts and moves in the same batch; the Google Slides API lets callers choose object ids, so models know the pattern |
| Element addressing | Stable ids, unique per deck; placeholders use their role as id on that slide (`title`, `body`, `left`, `right`, `image`, `subtitle`) | An agent can write to `title` without reading the slide first |
| Placement | Layouts first; free placement in px on a 1920×1080 canvas | Layouts make good slides by default; px on a fixed canvas is what models know from HTML and CSS |
| Text format | Inline Markdown in and out, stored as runs with marks | Models write Markdown fluently; pptx needs runs |
| Embedding | No live resheet; tables are re/slide's own | Owner, Nov 28 2026 |
| Export | pptx in v1 | Owner, Nov 28 2026 |
| Monorepo | `apps/reslide`, package `@valschr/reslide`, UMD global `Reslide`, CSS prefix `sl-` | STACK.md |
| Look | Google Slides layout, calmer: slide strip left, canvas centre, notes below | Familiar to most users |
| Tooling | Vite+, pnpm, TypeScript strict, Preact 11 | STACK.md |

## Architecture

```
apps/reslide/src/
  core/
    model.ts       deck, slide, element, run types
    ids.ts         id generation and validation
    layouts.ts     layout definitions: placeholder roles and boxes
    themes.ts      preset themes, colour and font tokens
    markdown.ts    inline Markdown <-> runs, list lines <-> paragraphs
    ops.ts         operation types, validation, executor, inverse ops
    lint.ts        layout warnings (overflow, off-canvas, overlap, empty placeholder)
    snapshot.ts    versioned JSON snapshot
    pptx.ts        pptx writer (zip from the kit)
    deck.ts        public headless API
  ui/
    Reslide.tsx    top-level component
    SlideStrip.tsx thumbnails, drag to reorder
    Canvas.tsx     scaled 1920×1080 stage, selection, move and resize handles
    TextEditor.tsx in-place text editing for one element
    Toolbar.tsx, Notes.tsx, Present.tsx, ThemeMenu.tsx, LayoutMenu.tsx
    render.tsx     element renderers shared by canvas, strip and present mode
    styles.css
  index.ts, umd.ts, react/
```

**Rules** (from STACK.md, restated because they matter most)

- `core/` has no DOM and no Preact; Oxlint enforces it.
- The UI never mutates the model; it builds operations and calls `deck.apply`.
- `apply(ops)` is atomic and records inverse operations: one undo step per batch.
- Thumbnails, canvas and present mode share one renderer, so they never
  disagree.

## Data model

```ts
interface Deck {
  id: string;
  title: string;
  theme: ThemeName;                 // preset key
  themeOverrides?: Partial<ThemeTokens>;
  slides: Slide[];                  // order is presentation order
}

interface Slide {
  id: string;                       // stable
  layout: LayoutName;               // "title" | "title-body" | "two-column" | "section" | "image-text" | "quote" | "blank"
  elements: Element[];              // order is z-order, back to front
  background?: string;              // theme colour key or #rrggbb
  notes?: Paragraph[];
  hidden?: boolean;
}

type Element = TextBox | Image | Shape | Table;

interface Box { x: number; y: number; w: number; h: number } // px on 1920×1080

interface ElementBase extends Box {
  id: string;                       // unique in the deck; placeholders use their role
  placeholder?: PlaceholderRole;    // set when it came from the layout
}

interface TextBox extends ElementBase {
  type: "text";
  paragraphs: Paragraph[];
  style: { size?: TextSize; align?: "left" | "center" | "right"; valign?: "top" | "middle" | "bottom"; color?: string };
}

interface Paragraph { runs: Run[]; list?: "bullet" | "number"; level?: 0 | 1 | 2 | 3 }
interface Run { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; link?: string }

interface Image extends ElementBase { type: "image"; src: string; alt?: string; fit: "cover" | "contain" }
interface Shape extends ElementBase { type: "shape"; shape: "rect" | "rounded" | "ellipse" | "line"; fill?: string; stroke?: string; text?: Paragraph[] }
interface Table extends ElementBase { type: "table"; cells: Paragraph[][][]; header?: boolean }
```

**Notes**

- `TextSize` is a named scale (`xs`, `sm`, `md`, `lg`, `xl`, `2xl`, `title`)
  that themes map to px. Agents pick a step, not a number, so slides stay
  consistent.
- Colours are theme keys (`text`, `muted`, `accent`, `background`, `surface`)
  or `#rrggbb`. Theme keys follow a theme change; hex values do not.
- Placeholder boxes come from the layout. Moving one by hand keeps its role.
  Changing a slide's layout moves placeholders to the new layout's boxes and
  keeps their content; content of a role the new layout lacks becomes a plain
  text box.
- Image `src` is a `data:` URL or an http(s) URL. The library never fetches
  images itself at runtime except through the browser's `<img>`.

## Agent interface

**Operations**

| `op` | Fields | Effect |
| --- | --- | --- |
| `addSlide` | `id?`, `layout`, `index?`, `content?` | New slide; `content` maps placeholder roles to Markdown, for example `{"title": "Q3", "body": "- Revenue up\n- Costs down"}` |
| `deleteSlide` | `slide` |  |
| `moveSlide` | `slide`, `index` | 1-based target position |
| `duplicateSlide` | `slide`, `id?`, `index?` | New ids for the copy's non-placeholder elements |
| `setLayout` | `slide`, `layout` | See Data model notes |
| `setText` | `slide`, `element`, `text` | Replaces an element's text with Markdown |
| `addElement` | `slide`, `type`, `id?`, `x`, `y`, `w`, `h`, plus type fields | `text`, `image`, `shape`, `table` |
| `updateElement` | `slide`, `element`, any of box, style, `src`, `fill`, `stroke`, `cells`, `z` (`"front"`, `"back"`, `"forward"`, `"backward"`) |  |
| `deleteElement` | `slide`, `element` |  |
| `setNotes` | `slide`, `text` | Markdown |
| `setBackground` | `slide`, `color` |  |
| `setTheme` | `theme`, `overrides?` | Deck-wide |
| `setTitle` | `title` | Deck title |
| `hideSlide` | `slide`, `hidden` | Hidden slides are skipped in present mode |

`slide` is an id (`"intro"`) or a 1-based index (`3`). Inside one batch, an
index refers to positions after the earlier operations of that batch ran;
ids are the safe choice and the guide says so.

**Example**

```json
[
  {"op": "setTheme", "theme": "slate"},
  {"op": "addSlide", "id": "cover", "layout": "title", "content": {
    "title": "Q3 review", "subtitle": "Finance · Oct 2026"}},
  {"op": "addSlide", "id": "numbers", "layout": "title-body", "content": {
    "title": "Highlights",
    "body": "- Revenue **+12%**\n- Costs flat\n  - Hiring paused"}},
  {"op": "addElement", "slide": "numbers", "type": "shape", "id": "badge",
   "shape": "rounded", "x": 1500, "y": 80, "w": 320, "h": 96,
   "fill": "accent", "text": "On track"},
  {"op": "setNotes", "slide": "numbers", "text": "Mention the hiring pause."}
]
```

**Headless API**

```ts
const deck = createDeck(snapshot?);
deck.apply(ops): ApplyResult;
deck.snapshot(): DeckSnapshot;
deck.read(slide?): SlideView | DeckOutline;  // one slide with Markdown text, or every slide's id, layout and title
deck.lint(slide?): Warning[];
deck.undo(); deck.redo();
deck.subscribe(listener): () => void;
deck.toPPTX(opts?): Promise<Uint8Array>;    // opts.loadImage(url) for http(s) images
```

**Fluent JS API** (builds the same operations)

```ts
deck.addSlide("title-body", { id: "numbers" }).setTitle("Highlights").setBody("- Revenue +12%");
deck.slide("numbers").element("badge").move(1500, 80).setFill("accent");
deck.slide(2).delete();
```

**Results, errors and warnings**

- `apply` returns `{ ok: true, changed, warnings }` or `{ ok: false, errors }`,
  with the same error shape as resheet.
- Errors name what is valid: `ops[1]: unknown element "titel" on slide
  "numbers". Elements: title, body, badge`.
- `warnings` lists layout problems on the slides the batch touched, so an
  agent sees a broken slide without rendering it: `overflow` (text does not
  fit its box), `offCanvas`, `overlap` (two text elements overlap),
  `emptyPlaceholder`, `tooMuchText` (more than about 60 words on a slide).
- Overflow is estimated in core from font metrics tables for the theme fonts
  (average advance per character class, line height), with no DOM. The UI
  measures exactly and shows the same warning on the element. Report how
  often the estimate disagrees with the measurement in the milestone note.
- `opsSchema` and `AGENT_GUIDE` (under 400 tokens, one example) are exported;
  a test keeps the README copy current.

**Component**

```tsx
<Reslide
  deck={deck}               // or initialSnapshot={...}
  onChange={(snapshot, ops) => {}}
  readOnly={false}
  height={560}
/>
```

An imperative handle exposes `apply`, `snapshot`, `read`, `lint` and
`present(slide?)`.

## UI and design

**Layout**

1. Toolbar: undo, redo, new slide (layout picker), text, shape, image, table,
   bold, italic, list, alignment, text size, theme, present.
2. Slide strip on the left: numbered thumbnails, drag to reorder, right-click
   menu (duplicate, delete, hide, change layout).
3. Canvas: the slide scaled to fit, centred on a muted background.
4. Notes under the canvas, resizable, collapsible.

**Editing behaviour**

| Input | Behaviour |
| --- | --- |
| Click | Select an element; Shift+click adds to the selection |
| Drag, arrow keys | Move; Shift+arrow moves 10 px; snap to slide centre and other elements' edges with guides |
| Handles | Resize; Shift keeps the aspect ratio |
| Double-click, Enter | Edit text in place; Escape leaves editing |
| Typing in text | Markdown shortcuts: `- ` and `1. ` start lists, Tab and Shift+Tab change level; Cmd/Ctrl+B, I, K |
| Delete, Backspace | Delete selected elements |
| Cmd/Ctrl+C, X, V, D | Copy, cut, paste, duplicate (elements or slides, by focus) |
| Cmd/Ctrl+Z, Shift+Z | Undo, redo |
| Cmd/Ctrl+Enter | Present from the current slide |

**Visual rules**: shadcn tokens for the editor chrome. Slide content uses the
deck theme, not the host theme, so a deck looks the same everywhere. Themes
use system font stacks only (no font files).

**Accessibility**: the strip is a listbox, the canvas elements are focusable
with labels, present mode announces the slide number.

## pptx export

- Writes a valid pptx with one slide master, one layout per re/slide layout,
  and the theme colours and fonts.
- Text boxes keep runs, lists and levels; shapes, tables and images map to
  their DrawingML equivalents; notes go into notes slides.
- px convert to EMU (1920 px = 12,192,000 EMU, the 13.333 in width of a
  16:9 deck).
- Images from `data:` URLs are embedded; http(s) images need `opts.loadImage`
  (the UI passes a `fetch`-based loader), otherwise export fails with a clear
  error naming the slide and element.
- Done when the file opens without repair prompts in PowerPoint, Keynote and
  Google Slides; check by hand and record it.

## Packaging

Same as resheet (STACK.md, One way to build): ESM entries `.`, `/core`,
`/react`, `/styles.css`; UMD with Preact bundled and CSS injected, global
`Reslide` with `mount(el, props)`; type declarations; scripts `size`,
`smoke:umd`, `pack:check`, `artifact`, `demo:build`. Demo at
`apps/reslide/examples/demo` with an agent console, saved to localStorage.

## Milestones

Each milestone ends with passing tests and a short note on what was built,
measured numbers, and deviations from this plan.

1. **Setup**: `apps/reslide` in the workspace, build to ESM and UMD, CI and
   the size check. Done when an empty component builds and CI is green.
2. **Core model and operations**: model, ids, layouts, themes, Markdown runs,
   ops, history, snapshot. Done when every operation has a valid case, an
   invalid case and its undo, and a batch with one bad operation changes
   nothing.
3. **Lint**: warnings with the core font-metric estimate. Done when each
   warning kind has tests.
4. **Rendering**: shared renderer, canvas scaling, slide strip, themes, light
   and dark editor chrome. Done when 200 slides render and switch without long
   frames (report the profile).
5. **Editing**: selection, move, resize, snapping, in-place text editing,
   clipboard, undo. Done when every row of the editing table has a component
   test.
6. **Toolbar, notes, present mode**: everything an agent can do with
   operations can be done by hand.
7. **pptx export**: done as defined above.
8. **Agent surface**: `opsSchema`, `AGENT_GUIDE`, fluent API, handle, error
   and warning messages reviewed against real agent runs.
9. **Docs and demo**: README with screenshots and a short video, demo on
   GitHub Pages, artifact page verified.

## Open questions

1. Which preset themes, and how many? Proposal: four (light, dark, slate,
   warm), each with system fonts.
2. Should `addSlide` without `id` return the generated id in `changed`?
   Proposal: yes, as `slides: [{ id, index }]`.
3. Shared kit: the batch engine and history should move to `packages/kit`
   during milestone 2 if they fit unchanged. Confirm before changing resheet.
