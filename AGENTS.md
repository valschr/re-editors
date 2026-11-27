# AGENTS.md

resheet is an agent-first spreadsheet component: a headless core driven by JSON
operations, and a Preact UI that renders it. `plan.md` is the build plan; its
settled decisions and milestones are binding.

## Layout

```
src/
  core/      headless model, operations, history, filter/sort, CSV   (no UI, no DOM)
  formula/   tokenizer, parser, evaluator, functions, dependency graph (no UI, no DOM)
  ui/        Preact components, selection/keyboard, icons, styles.css
  index.ts   package entry (`resheet`): core + UI
  umd.ts     script-tag entry: bundles Preact, injects CSS, adds `mount()`
examples/
  demo/      Vite dev playground (`vp run dev`)
  umd.html   single-file page using dist/resheet.umd.js
scripts/
  size.ts       gzip size report; fails above the limit
  umd-smoke.ts  loads the UMD bundle in happy-dom and mounts it
```

## Rules

- `core/` and `formula/` never import from `ui/`, Preact, or use DOM globals.
  Oxlint enforces this (`no-restricted-imports`, `no-restricted-globals` in `vite.config.ts`).
- The UI never mutates the model; it builds operations and calls `workbook.apply`.
- `apply(ops)` is atomic: validate all, then execute. Each batch records inverse ops (one undo step).
- No `eval` or `new Function` in library code.
- No runtime dependencies. `preact` is the only peer dependency. Ask before adding a dev
  dependency that is not a build, test or lint tool.
- Preact 11 does not append `px` to numeric style values; write units explicitly.
- Features outside the v1 list go in `LATER.md`, not in code.
- Report measured sizes and timings, never targets as results.

## Commands

| Command            | What it does                                              |
| ------------------ | --------------------------------------------------------- |
| `vp install`       | Install dependencies (pnpm)                               |
| `vp check`         | Format check, lint and type check                         |
| `vp check --fix`   | Same, applying fixes                                      |
| `vp test`          | Vitest: `core` project in Node, `ui` project in happy-dom |
| `vp run dev`       | Demo app at examples/demo                                 |
| `vp run build`     | `vp pack`: ESM + types + styles.css, and the UMD bundle   |
| `vp run smoke:umd` | Mount the built UMD file in a DOM                         |
| `vp run size`      | Gzip sizes; fails if the UMD bundle exceeds 40 kB         |

Tests sit next to the code as `*.test.ts(x)`. Import test APIs from `vite-plus/test`.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
