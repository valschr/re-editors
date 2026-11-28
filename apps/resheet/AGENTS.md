# AGENTS.md (apps/resheet)

resheet is an agent-first spreadsheet component: a headless core driven by JSON
operations, and a Preact UI that renders it. `plan.md` is the build plan; its
settled decisions and milestones are binding.

## Layout

```
src/
  core/      headless model, operations, history, filter/sort, CSV, snapshot (no UI, no DOM)
  formula/   tokenizer, parser, evaluator, functions, dependency graph (no UI, no DOM)
  ui/        Preact components, selection/keyboard, icons, styles.css + chrome.css
  react/     `@valschr/resheet/react`: React 18+ wrapper that mounts the Preact UI (no JSX; React types)
  index.ts   package entry (`@valschr/resheet`): core + UI, imports both CSS files
  umd.ts     script-tag entry: bundles Preact, injects CSS, `mount()` returns the handle
  delegate.ts lazy SpreadsheetHandle proxy shared by react/ and umd.ts
  readme.test.ts  README must contain the current AGENT_GUIDE
examples/
  demo/        Vite playground with an agent console (`vp run dev`); saves to localStorage
               and is published to GitHub Pages (`vp run demo:build` -> site/)
  react-demo/  React app using src/react (`vp dev examples/react-demo`); JSX via per-file pragma
  umd.html     single-file page using dist/resheet.umd.js (works from file://)
scripts/
  size.ts           gzip size report; fails when the UMD bundle exceeds the limit
  umd-smoke.ts      loads the UMD bundle in happy-dom, mounts it, applies ops through the handle
  pack-check.ts     `pnpm pack` into a temp dir; checks files, exports targets, peer deps
  artifact-page.ts  writes dist/artifact.html (umd.html with the bundle inlined)
  readme-guide.ts   writes AGENT_GUIDE into README.md between markers
../../assets/  README media at the repo root (screenshots, demo.gif/mp4); README links them by absolute URL
LATER.md     ideas outside v1
```

Package entries (npm name `@valschr/resheet`; `resheet` is taken): `@valschr/resheet` (Preact peer), `@valschr/resheet/core` (headless), `@valschr/resheet/react`
(Preact bundled, React peer), `@valschr/resheet/styles.css` (styles.css + chrome.css), and the UMD
file. Both peers are optional in `peerDependenciesMeta`. JSX in the repo compiles for
Preact; a file that needs React's JSX starts with `/** @jsxImportSource react */`.

## Rules

- `core/` and `formula/` never import from `ui/`, Preact, or use DOM globals.
  Oxlint enforces this (`no-restricted-imports`, `no-restricted-globals` in the root `vite.config.ts`).
- The UI never mutates the model; it builds operations and calls `workbook.apply`.
- `apply(ops)` is atomic: validate all, then execute. Each batch records inverse ops (one undo step).
- No `eval` or `new Function` in library code.
- No runtime dependencies. Peers: `preact` (for `@valschr/resheet`) and `react` (for `@valschr/resheet/react`), both optional. Ask before adding a dev
  dependency that is not a build, test or lint tool.
- Preact 11 does not append `px` to numeric style values; write units explicitly.
- Features outside the v1 list go in `LATER.md`, not in code.
- Report measured sizes and timings, never targets as results.

## Commands

Run from `apps/resheet` unless noted. `vp install` and `vp check` run at the repository root.

| Command               | What it does                                                          |
| --------------------- | --------------------------------------------------------------------- |
| `vp install`          | Install dependencies (pnpm)                                           |
| `vp check`            | Format check, lint and type check (whole workspace; run at the root)  |
| `vp check --fix`      | Same, applying fixes                                                  |
| `vp test`             | Vitest: `core` project in Node, `ui` project (ui, react) in happy-dom |
| `vp run dev`          | Playground at examples/demo                                           |
| `vp run demo:build`   | Static playground in site/ (deployed by .github/workflows/pages.yml)  |
| `vp run build`        | `vp pack`: ESM + types + styles.css, react.js, and the UMD bundle     |
| `vp run smoke:umd`    | Mount the built UMD file in a DOM and drive it through the handle     |
| `vp run size`         | Gzip sizes; fails if the UMD bundle exceeds 62 kB                     |
| `vp run pack:check`   | Pack the tarball and check its contents and `exports`                 |
| `vp run artifact`     | Write dist/artifact.html (self-contained page)                        |
| `vp run readme:guide` | Refresh the AGENT_GUIDE block in README.md                            |

Tests sit next to the code as `*.test.ts(x)`. Import test APIs from `vite-plus/test`.

<!--VITE PLUS START-->
