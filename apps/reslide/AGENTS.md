# AGENTS.md (apps/reslide)

re/slide (`@valschr/reslide`) is an agent-first slide editor: a headless core
driven by JSON operations, and a Preact UI that renders it. `plan.md` is the
build plan; its settled decisions are binding. `DESIGN.md` records how the plan
was implemented and where it was silent. Read `STACK.md` at the repo root first.

## Layout

```
src/
  core/      headless deck (no UI, no DOM)
    model.ts      Deck, Slide, Element, Paragraph, Run types; 1920×1080 canvas
    layouts.ts    layouts: placeholder roles, boxes, default styles
    themes.ts     four preset themes; colour keys; system font stacks
    style.ts      resolved look of an element (shared by renderer and pptx)
    markdown.ts   inline Markdown <-> runs (copied from redoc); text-box lines <-> paragraphs
    text.ts       run editing helpers (copied from redoc)
    ops.ts        op types, shape validation, executor
    history.ts    primitive mutations with inverses; undo/redo stacks
    lint.ts       layout warnings and the DOM-free text height estimate
    deck.ts       createDeck(): apply, undo/redo, subscribe, read, lint, snapshot, toPPTX
    fluent.ts     fluent JS API (builds the same ops)
    snapshot.ts   versioned JSON snapshot and its validation
    pptx.ts, zip.ts  pptx writer (zip copied from redoc/resheet)
    schema.ts, guide.ts, suggest.ts  opsSchema / opsToolSchema, AGENT_GUIDE, "did you mean"
  ui/        Preact components
    Reslide.tsx   root: state, keyboard, clipboard, handle
    Canvas.tsx    scaled stage, selection, move with snapping, resize, overflow marks
    TextEditor.tsx in-place editing (contenteditable read back into paragraphs)
    textdom.ts, textedit.ts  paragraphs <-> editor DOM; model-level text edits
    render.tsx    element renderers shared by canvas, strip and present mode
    SlideStrip.tsx, Toolbar.tsx, Notes.tsx, Present.tsx, menus.tsx, actions.ts
    icons.tsx     Lucide icons (ISC notice inside)
    styles.css    sl- prefixed styles on shadcn tokens
    testing.tsx   test helpers that drive the editor with DOM events
  react/     `@valschr/reslide/react`: React 18+ wrapper that mounts the Preact UI
  index.ts   package entry: core + UI, imports styles.css
  umd.ts     script-tag entry: bundles Preact, injects CSS, `mount()` returns the handle
  delegate.ts  lazy ReslideHandle proxy shared by react/ and umd.ts
examples/
  demo/      Vite playground with an agent console (`vp run dev`); saves to localStorage
  umd.html   single-file page using dist/reslide.umd.js (works from file://)
scripts/     size, umd-smoke, pack-check, artifact-page, readme-guide, pptx-sample
LATER.md     ideas outside v1
```

## Rules

- `core/` never imports `ui/` or Preact and uses no DOM globals; Oxlint enforces
  it (root `vite.config.ts`).
- The UI never mutates the model; every change is an op through `apply` with
  origin "user". Typing is grouped with `mergeKey` (one undo step per burst).
- Canvas, thumbnails and present mode render through `render.tsx` only, and
  element defaults come from `core/style.ts`, which pptx export also uses.
- Text layout constants (padding, line height, list indent) live in
  `core/lint.ts` `TEXT_LAYOUT`; CSS, the estimate and pptx must agree with them.
- No runtime dependencies; no `eval`. Preact 11 needs explicit `px` units.
- Every op is tested three ways (valid, invalid with message, undo) in
  `core/ops.test.ts`; every row of the plan's editing table in `ui/Reslide.test.tsx`.
- Features outside the plan's v1 list go in `LATER.md`.
- Report measured sizes and timings, never targets as results.

## Commands

Run from `apps/reslide` unless noted. `vp install` and `vp check` run at the repo root.

| Command                      | What it does                                                          |
| ---------------------------- | --------------------------------------------------------------------- |
| `vp test`                    | Vitest: `core` project in Node, `ui` project (ui, react) in happy-dom |
| `vp run dev`                 | Playground at examples/demo                                           |
| `vp run demo:build`          | Static playground in site/                                            |
| `vp run build`               | `vp pack`: ESM + types + styles.css, react.js, and the UMD bundle     |
| `vp run smoke:umd`           | Mount the built UMD file in a DOM and drive it through the handle     |
| `vp run size`                | Gzip sizes; fails if the UMD bundle exceeds the limit in size.ts      |
| `vp run pack:check`          | Pack the tarball and check its contents and `exports`                 |
| `vp run artifact`            | Write dist/artifact.html (self-contained page)                        |
| `vp run readme:guide`        | Refresh the AGENT_GUIDE block in README.md                            |
| `vpx scripts/pptx-sample.ts` | Write dist/sample.pptx with every layout and element (manual check)   |

Tests sit next to the code as `*.test.ts(x)`. Import test APIs from `vite-plus/test`.
