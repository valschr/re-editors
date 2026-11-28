# re/: philosophy

re/ ("re-slash") is the family: re/sheet (spreadsheets), re/slide (slides)
and re/doc (documents). They are
editors that AI agents can build and change reliably, and that people can edit
like the tools they already know. This file explains how the stack thinks.
Read it before you write a plan.md or any code for a new member.

**Naming.** In prose, headings, logos and READMEs, write the brand as `re/` and
the products as `re/sheet`, `re/slide`, `re/doc`. A slash cannot appear in
package, repo, folder or identifier names, so those drop it: `resheet`,
`reslide`, `redoc`, `@valschr/resheet`, `apps/reslide`, UMD globals
`Resheet`, `Reslide`, `Redoc`, CSS prefixes per product.

resheet is the reference implementation. When this file and resheet disagree,
ask the owner; when this file is silent, do what resheet does.

## 1. Agents first, people equally

An agent is a first-class user, not an integration added later. Every feature
starts with the question "how does an agent do this?", and the answer is
designed before the UI.

- **One write path.** Every change, from an agent or from a person clicking,
  is a JSON operation passed to `apply(ops)`. The UI never mutates the model.
  If the UI can do something, an operation can do it.
- **Atomic batches.** `apply` validates the whole batch, then runs it. One bad
  operation changes nothing. Each batch records its inverse operations, which
  makes it exactly one undo step, whoever sent it.
- **Read-back is part of the contract.** An agent must be able to see what it
  made: a full JSON snapshot, plus a cheaper scoped read (a range, a slide, a
  section) that truncates large results and says that it did.
- **Errors teach.** An error names the operation index, says what was wrong and
  lists what is valid: `ops[2]: unknown tab "Budgte". Tabs: Budget, Q2`. The
  agent should fix its call from the message alone, without a second lookup.
- **Results report consequences.** A successful `apply` returns what changed,
  including problems the agent caused but did not ask about (in resheet,
  formulas that now evaluate to an error).
- **Ship the prompt with the library.** Export `opsSchema` (a JSON Schema hosts
  use as a tool definition) and `AGENT_GUIDE` (under 400 tokens, one example).
  A test keeps the README's copy of the guide current.

## 2. Use what models already know

Models are best at formats with a lot of training data. Never invent a
grammar an agent would have to learn from its prompt.

- **No custom DSL.** JSON operations, the shape models produce for tool calls.
- **Borrow addressing and names.** resheet uses A1 notation, Excel formula
  syntax, and method names from Google Apps Script and ExcelJS. reslide and
  redoc should do the same with the best-known conventions for their domain
  (for example: Google Slides API and python-pptx; Google Docs API, Markdown
  and ProseMirror). Pick them in plan.md and record why.
- **A fluent JS API mirrors the operations one-to-one.** In an artifact the
  agent writes JavaScript anyway; the fluent API only builds operations.
- **Stable identity.** Anything an agent refers to across calls gets a stable
  id that survives renames and reordering (resheet: sheet ids). Positional
  addresses are fine for reading and for one-off edits.

## 3. A headless core, a thin UI

```
src/core/   model, operations, history, snapshot, import/export: no DOM, no UI
src/ui/     Preact components that render state and turn input into operations
```

- `core/` never imports `ui/`, Preact or DOM globals. Oxlint enforces it
  (`no-restricted-imports`, `no-restricted-globals`), so core runs in Node,
  in tests, on a server or inside an agent's tool.
- The model is plain data. The snapshot is versioned JSON that is easy to
  store, diff and hand back to an agent.
- Views are not data. Sorting and filtering in resheet change what is shown,
  never what is stored; addresses always mean stored positions. Apply the same
  rule to zoom, presenter mode, outline folding and similar view state.
- The store notifies subscribers with what changed, so the UI re-renders only
  that.

## 4. Small, self-contained, runs anywhere

The library must work in a Claude HTML artifact, in a Preact or React app,
from a script tag and from `file://`.

- **Zero runtime dependencies.** Preact 11 is an optional peer for the main
  entry; React 18+ is an optional peer for `/react`. Write the zip writer, the
  parser, the icon set yourself. "Small external libs are allowed" means as
  dev dependencies, or ask the owner.
- **The UMD file stands alone.** It bundles Preact, injects its CSS, exposes
  one global (`Resheet`, `Reslide`, `Redoc`) with a `mount(el, props)` helper,
  and fetches nothing at runtime: no fonts, images or stylesheets.
- **A size budget in CI.** Set a gzip limit for the UMD file, fail CI above it,
  and raise it only on purpose with a note (resheet's limit and measured size
  are in `apps/resheet/scripts/size.ts` and its README).
- **Performance targets are measured, not assumed.** Name the scale in plan.md
  (resheet: 50,000 rows by 50 columns, virtualized DOM) and report the
  measured result.
- **Interop through standard files.** Export to the format people already use
  (xlsx, pptx, docx), written in core with no dependencies. Import comes later.

## 5. Familiar look, host-friendly

- Each product looks like the tool its users know, made calmer: resheet is a
  Google Sheets layout with a few Airtable touches. Pick the equivalent for
  slides and documents in plan.md. Modern and serious, no decoration.
- It belongs inside a shadcn/ui app: read the shadcn CSS variables with
  fallbacks, follow the host's dark mode (`.dark` and `prefers-color-scheme`),
  use the host font (`var(--font-sans, …)`), Lucide icons copied inline as SVG
  with the ISC notice. Plain CSS, class names prefixed per product (`ss-` in
  resheet), no Tailwind required.
- Keyboard first, with the shortcuts people expect from the original tool.
  Accessible roles and labels, visible focus.

## 6. One way to build

Every product uses the same toolchain and repository shape, so an agent who
knows one repo knows them all.

- **Toolchain:** Vite+ (`vp`): Vite, Vitest, Oxlint, Oxfmt, tsdown; pnpm;
  TypeScript strict; Preact 11 (explicit `px` units, `class`).
- **Monorepo:** one pnpm workspace. Each product is an app in `apps/<name>/`
  with its own `package.json`, `vite.config.ts`, `tsconfig.json`, `AGENTS.md`
  and `CLAUDE.md` (`@AGENTS.md`), and is published on its own. See the root
  `AGENTS.md` for workspace commands.
- **Package:** `@valschr/<name>` with entries `.`, `/core`, `/react`,
  `/styles.css`, plus the UMD file and type declarations.
- **Repo files:** `plan.md` (goal, scope, settled decisions, milestones),
  `AGENTS.md` (layout, rules, commands), `DESIGN.md` (implementation notes),
  `LATER.md` (ideas outside the current scope), `README.md` with screenshots
  and a short video.
- **Scripts:** `check`, `test`, `build`, `size`, `smoke:umd` (mount the UMD
  file in a DOM and drive it through the handle), `pack:check`, `artifact`
  (a self-contained HTML page), `demo:build`.
- **Demo:** a playground with an agent console, saved to localStorage and
  deployed to GitHub Pages.

## 7. How we work

- **Settled decisions are binding.** plan.md lists them with a reason; do not
  revisit one without asking the owner. Open questions are asked, not assumed.
- **Scope is explicit.** Features outside the agreed list go in LATER.md, not
  in code.
- **Every operation is tested three ways:** a valid case, an invalid case with
  its error message, and its undo. Tests sit next to the code.
- **Report measurements, never targets as results.** Sizes, timings and test
  counts come from a run you did.
- **Verify the real path.** A feature is done when it works in the browser and
  in the artifact or UMD path, not when its unit test passes.

## 8. The family

The three products should feel like one product to agents and people.

- The same `apply` / `snapshot` / `read` / `undo` / `subscribe` surface, the
  same result and error shape, the same `AGENT_GUIDE` and `opsSchema` exports,
  the same component props (`workbook`-style model or initial snapshot,
  `onChange(snapshot, ops)`, `readOnly`, an imperative handle).
- The same tokens, icons, menus, popovers and keyboard conventions.
- Content should be able to move between them: a resheet range as a table in
  redoc or a chart in reslide is the long-term direction.

## Shared code (decided: monorepo)

The owner chose one monorepo for all three products. Code they share lives in
an internal workspace package, `packages/kit` (`@valschr/kit`, `"private":
true`), that is **never published**. Each product's build inlines what it uses,
so every published package still has zero runtime dependencies; list the kit
under `devDependencies` and make sure `pack:check` finds no import of it in
the tarball.

- **Share infrastructure and the look, not domain logic.** Candidates:
  - the batch engine: validate all, execute, record inverses, history,
    subscribe; plus the `ApplyResult` and error shapes and their message helpers
  - the zip writer and CRC-32 (xlsx, pptx and docx are all zip files)
  - theme tokens, base CSS, Lucide icons, menus and popovers
  - the UMD entry, the React wrapper, the lazy handle proxy (`delegate.ts`)
  - the scripts: size, UMD smoke, pack check, artifact page, README guide
- **Stays in each app:** the data model, the operations and their validation,
  rendering (grid, slide canvas, text editor) and the file-format writer.
- **Extract on the second use, not before.** Move code into the kit when a
  second product needs it unchanged. Do not design the kit ahead of time.
- **Moving code out of resheet must not change resheet.** Its tests, size and
  public exports stay the same; check with `vp run -r test` and its size and
  pack checks.
- **The kit follows the core rules.** Parts used by `core/` have no DOM and no
  Preact; UI parts live under a separate entry (`@valschr/kit/ui`).
- **Products may import each other** (for example redoc embedding resheet)
  through the workspace, never through a published version.

## Decided for reslide and redoc

- **No live embedding.** reslide and redoc do not embed a live resheet. A
  table in a slide or a document is that product's own content.
- **Export formats for v1:** docx (redoc) and pptx (reslide), written in core
  with no dependencies, like resheet's xlsx export. PDF, Markdown and HTML
  export go in LATER.md.
- **Repository:** the workspace stays in the `resheet` GitHub repo.

## Open questions for the owner

1. **Addressing:** how an operation names a slide, an element on a slide, or a
   piece of a document. Proposal, not yet decided:
   - reslide: slides and elements have stable ids the agent may choose
     (`"id": "intro"`), as in the Google Slides API; slides also accept a
     1-based index. Slides are built from named layouts with placeholders
     (title, body, image); free placement uses x, y, width and height in px on
     a fixed 1920×1080 canvas.
   - redoc: a document is a list of blocks (heading, paragraph, list item,
     table, image, divider) with stable ids; operations insert, replace, move
     and delete blocks by id. Text is written and read as inline Markdown
     (`**bold**`, `*italic*`, links) and stored as runs with marks. No
     character offsets.
