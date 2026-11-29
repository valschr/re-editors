# AGENTS.md (apps/redoc)

re/doc (`@valschr/redoc`) is an agent-first document editor: a headless core
driven by JSON operations, and a Preact UI that renders it. `plan.md` is the
build plan; its settled decisions are binding. `DESIGN.md` records how the plan
was implemented and where it was silent. Read `STACK.md` at the repo root first.

## Layout

```
src/
  core/      headless document (no UI, no DOM)
    model.ts      Doc, Block, Run types; list numbering; text paths
    text.ts       run editing (the only core code that uses character offsets)
    markdown.ts   Markdown <-> blocks and runs; read() id comments
    html.ts       HTML -> blocks (paste), blocks -> HTML (copy); string based
    ops.ts        op types, shape validation, executor
    history.ts    primitive mutations with inverses; undo/redo stacks
    document.ts   createDoc(): apply, undo/redo, subscribe, read, outline, snapshot
    fluent.ts     fluent JS API (builds the same ops)
    snapshot.ts   versioned JSON snapshot and its validation
    docx.ts, zip.ts  docx writer (zip copied from resheet; see DESIGN.md)
    schema.ts, guide.ts  opsSchema / opsToolSchema and AGENT_GUIDE
    suggest.ts    "did you mean" helpers for errors
  ui/        Preact components
    Redoc.tsx     root component, handle, block list (lists grouped into ul/ol)
    Block.tsx     one block; text containers rendered by dom.ts, not Preact
    editor.ts     the editing engine: input -> ops, selection, clipboard, keys, find
    dom.ts        runs -> DOM, DOM selection <-> model offsets
    Toolbar.tsx, menus.tsx (slash menu, floating toolbar, link, image, find, table bar)
    icons.tsx     Lucide icons (ISC notice inside)
    styles.css    dc- prefixed styles on shadcn tokens
    testing.tsx   test helpers that drive the editor with DOM events
  react/     `@valschr/redoc/react`: React 18+ wrapper that mounts the Preact UI
  index.ts   package entry: core + UI, imports styles.css
  umd.ts     script-tag entry: bundles Preact, injects CSS, `mount()` returns the handle
  delegate.ts  lazy RedocHandle proxy shared by react/ and umd.ts
  readme.test.ts  README must contain the current AGENT_GUIDE
examples/
  demo/      Vite playground with an agent console (`vp run dev`); saves to localStorage
  umd.html   single-file page using dist/redoc.umd.js (works from file://)
scripts/     size, umd-smoke, pack-check, artifact-page, readme-guide, docx-sample
LATER.md     ideas outside v1
```

## Rules

- `core/` never imports `ui/` or Preact and uses no DOM globals; Oxlint enforces
  it (root `vite.config.ts`).
- The UI never mutates the model; every keystroke becomes an op through
  `Editor.apply` (origin "user"). Text container DOM is rendered from runs by
  `dom.ts`; the browser may only write into it during IME composition.
- `apply(ops)` is atomic and is one undo step. The UI groups typing with
  `mergeKey` (one step per word or a pause of 1 s).
- Character offsets never appear in the agent interface. The UI writes text
  with `update`/`setCell` carrying `runs`; agents use `markdown` or `text`.
- No runtime dependencies; no `eval`. Preact 11 needs explicit `px` units.
- Every op is tested three ways (valid, invalid with message, undo) in
  `core/ops.test.ts`.
- Features outside the plan's v1 list go in `LATER.md`.
- Report measured sizes and timings, never targets as results.

## Commands

Run from `apps/redoc` unless noted. `vp install` and `vp check` run at the repo root.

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
| `vpx scripts/docx-sample.ts` | Write dist/sample.docx with every block type (manual check)           |

Tests sit next to the code as `*.test.ts(x)`. Import test APIs from `vite-plus/test`.
