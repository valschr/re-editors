# AGENTS.md

pnpm workspace with one folder per app under `apps/`. Each app has its own
`AGENTS.md` with its layout, rules and commands; read it before working there.

```
apps/
  resheet/   @valschr/resheet: agent-first spreadsheet component (library, demo, docs)
  redoc/     @valschr/redoc: agent-first document editor (re/doc; library, demo, docs)
  reslide/   @valschr/reslide: agent-first slide editor (re/slide; library, demo, docs)
assets/      README media for resheet (published npm READMEs link to these URLs; keep the paths)
.github/     CI (check, test, build) and the GitHub Pages deploy (pages/index.html at /, demos at /sheet/, /doc/, /slide/)
pages/       the landing page of the GitHub Pages site
vite.config.ts  workspace-wide staged checks, lint and format; per-app overrides use apps/<name>/** globs
```

- Install with `vp install` at the root. `vp check` at the root formats, lints and
  type-checks every app; `vp run -r test` runs every app's tests.
- App build and test config lives in `apps/<name>/vite.config.ts`. Run app
  commands with `vp -C apps/<name> <command>` or from the app folder.
- A new app: `apps/<name>/` with its own `package.json`, `vite.config.ts`,
  `tsconfig.json` and `AGENTS.md` (plus `CLAUDE.md` containing `@AGENTS.md`).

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
