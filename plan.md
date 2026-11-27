# Agent-first Preact spreadsheet library: build plan

Nov 27, 2026 · @Valentin

## Goal and scope

Build an open-source Preact spreadsheet component that AI agents can create and edit reliably, and that people can edit like a normal spreadsheet. It must run inside a Claude artifact as well as in a normal Preact app.

This plan is written for a coding agent. Sections marked as decisions are settled. Anything under Open questions needs the owner's answer before you rely on it.

**In v1**

- Cell values: text, number, boolean, formula, tags (coloured chips in a cell)
- Cell formatting: bold, italic, strikethrough
- Rows and columns: insert, delete, resize columns
- Formulas: about 40 core functions, cross-tab references
- Tabs: add, rename, delete, reorder
- Filter: per column, by value, text match, number comparison, or tag
- Sort by column
- Human editing: keyboard navigation, in-cell and formula-bar editing, range selection, copy and paste, undo and redo
- CSV import and export
- Agent interface: JSON operations, a mirrored JS API, read-back of state

**Not in v1**

- Merged cells, charts, images, comments
- xlsx import or export
- Fill handle, freeze panes, row resize
- Number formats beyond plain numbers (currency, dates as a type, percentages)
- Conditional formatting, data validation
- Real-time collaboration

**Targets**

- Smooth scrolling and editing at 50,000 rows by 50 columns
- Zero runtime dependencies; Preact 11 as the only peer dependency
- Bundle size goal: under 40 kB gzipped for core plus UI. Treat this as a goal to measure against, and report the real number. **Measured (Nov 27, 2026):** core plus UI 38.3 kB of minified JS with Preact external, plus 3.2 kB CSS; the self-contained UMD with Preact is 58.4 kB (after number formats, find and replace, freeze panes, fill handle and tag manager). CI budget for the UMD file: 62 kB.

## Settled decisions

These were decided with the owner. Do not revisit them without asking.

| Topic | Decision | Reason |
| --- | --- | --- |
| Agent edit format | JSON operations, validated against a schema | Models already produce this shape for tool calls; no `eval` needed |
| Custom text DSL | Rejected | No training data; every agent would need the grammar in its prompt |
| Addressing | A1 notation (`B2`, `A1:C10`, `Budget!B4`) | Best-known spreadsheet addressing for models and people |
| Formula syntax | Excel-style, English function names, comma separators | Largest body of training data |
| JS API | Mirrors the operations one-to-one; method names follow Google Apps Script and ExcelJS | In an artifact the agent writes JavaScript anyway |
| File format | A JSON snapshot of the workbook (assumed, see Open questions) | Simple to store, diff and hand back to an agent |
| Tags | A cell value type, rendered as chips | Owner's choice; not row tags, not named ranges |
| Scale | About 50,000 rows, virtualized DOM | No canvas rendering in v1 |
| Formula scope | About 40 core functions, no plugin registry in v1 | Keeps the engine small |
| Human editing | Keyboard navigation, copy and paste, undo | No fill handle or freeze panes in v1 |
| Look | Google Sheets layout with a few Airtable touches | Modern but serious |
| Icons and fonts | shadcn conventions: Lucide icons, host sans font | See UI and design for how this stays dependency-free |
| UI runtime | Preact 11, replacing React (owner, Nov 27 2026) | Smaller bundle; the UMD build bundles Preact, so an artifact page needs no other script |
| Tooling | Vite+ (`vp`): Vite, Vitest, Oxlint, Oxfmt, tsdown; pnpm | Owner's choice; one config file (`vite.config.ts`) |

## Architecture

The library has a headless core with no UI code in it, and a Preact layer that only renders and forwards input. Every change, from an agent or a person, goes through the same operation executor.

```
src/
  core/
    model.ts        workbook, sheet and cell types; sparse storage
    address.ts      A1 parsing and formatting, range helpers
    ops.ts          operation types, validation, executor, inverse ops
    history.ts      undo and redo stacks built from inverse ops
    filter.ts       filter and sort; produces the visible row index
    csv.ts          CSV and TSV parse and serialize
    workbook.ts     public headless API (apply, snapshot, read, subscribe)
  formula/
    tokenizer.ts
    parser.ts       produces an AST
    evaluator.ts
    functions.ts    the built-in function table
    graph.ts        dependency graph, dirty marking, cycle detection
  ui/
    Spreadsheet.tsx top-level component
    Grid.tsx        virtualized rows and columns
    Cell.tsx, CellEditor.tsx
    FormulaBar.tsx, Toolbar.tsx, TabBar.tsx, FilterMenu.tsx
    useWorkbook.ts  subscribes to the store with preact/hooks
    selection.ts    selection and keyboard handling
    icons.tsx       inlined SVG icons
    styles.css
  index.ts          exports
```

**Rules**

- `core/` and `formula/` must not import from `ui/` or use the DOM. They must run in Node for tests.
- The UI layer never mutates the model directly. It builds operations and calls `workbook.apply`.
- `workbook.apply(ops)` is atomic: validate all operations first, then execute. If one is invalid, none is applied.
- Each applied batch records its inverse operations, which gives one undo step per batch.
- The store notifies subscribers after each batch with the set of changed cells, so the grid re-renders only what changed.
- Row operations (insert, delete) must rewrite formula references that point across the affected rows, as Excel does.

## Data model

A workbook is an ordered list of sheets; each sheet stores only the cells that have content.

```ts
type CellInput =
  | string            // text, or a formula when it starts with "="
  | number
  | boolean
  | null              // clears the cell
  | { tags: string[] };

interface CellStyle { bold?: boolean; italic?: boolean; strike?: boolean }

interface Cell {
  input: CellInput;   // what was entered
  value?: Computed;   // cached result for formulas
  style?: CellStyle;
}

type Computed = string | number | boolean | null | { error: ErrorCode };
type ErrorCode = "#DIV/0!" | "#VALUE!" | "#REF!" | "#NAME?" | "#N/A" | "#CYCLE!";

interface Sheet {
  id: string;                       // stable, survives rename
  name: string;                     // unique, shown on the tab
  rows: Map<number, Map<number, Cell>>;
  rowCount: number;
  colCount: number;
  colWidths: Record<number, number>;
  filters: Filter[];
  sort?: { col: number; dir: "asc" | "desc" };
  tagColors: Record<string, string>; // tag name to palette key
}

interface Workbook { sheets: Sheet[]; activeSheetId: string }
```

**Notes**

- A leading apostrophe forces text: `'=not a formula` and `'007` are stored as text without the apostrophe.
- Strings are never auto-converted to numbers in JSON operations; `"12"` stays text and `12` is a number. Typed input in the UI is converted when it parses fully as a number.
- Tags get a colour from a fixed palette of about 8 colours, assigned by hash of the tag name unless `tagColors` sets one.
- Filtering and sorting change the view only. They produce a visible row index and never move stored rows. A1 addresses always refer to stored positions.
- The snapshot format is the same structure with the maps written as plain objects keyed by A1 address, plus a `version` field.

## Agent interface

Agents change a workbook by sending an array of JSON operations, and read it back as a snapshot or a range view. This is the most important contract in the library; keep it small and strict.

**Operations**

| `op` | Fields | Effect |
| --- | --- | --- |
| `set` | `range`, `values` (2D array of CellInput) | Writes a block starting at the top-left of `range` |
| `clear` | `range` | Removes values and styles |
| `format` | `range`, `bold?`, `italic?`, `strike?` | Sets the given style flags; `false` removes one |
| `insertRows` | `at`, `count?` | Inserts before row `at` (1-based) |
| `deleteRows` | `at`, `count?` |  |
| `insertCols` | `at` (letter), `count?` |  |
| `deleteCols` | `at` (letter), `count?` |  |
| `setColWidth` | `col`, `width` | Width in pixels |
| `addTab` | `name`, `index?` | New sheet; becomes the default target |
| `renameTab` | `tab`, `name` | Rewrites formula references to the old name |
| `deleteTab` | `tab` | References to it become `#REF!` |
| `moveTab` | `tab`, `index` |  |
| `filter` | `column`, plus one of `equals`, `contains`, `gt`, `lt`, `hasTag`, `in` | Adds or replaces the filter on that column |
| `clearFilter` | `column?` | One column, or all when omitted |
| `sort` | `column`, `dir` | View-only sort |
| `setTagColor` | `tag`, `color` | Palette key |

Every operation accepts an optional `tab` (sheet name). Without it, the operation targets the active sheet. A range may also carry the tab: `"Budget!A1:C3"`.

**Example**

```json
[
  {"op": "addTab", "name": "Budget"},
  {"op": "set", "range": "A1", "values": [
    ["Item", "Cost", "Status"],
    ["Rent", 1200, {"tags": ["paid"]}],
    ["Food", 450, {"tags": ["open", "urgent"]}]
  ]},
  {"op": "set", "range": "B4", "values": [["=SUM(B2:B3)"]]},
  {"op": "format", "range": "A1:C1", "bold": true},
  {"op": "filter", "column": "C", "hasTag": "open"}
]
```

**Headless API**

```ts
const wb = createWorkbook(snapshot?);
wb.apply(ops): ApplyResult;          // atomic batch
wb.snapshot(): WorkbookSnapshot;      // full state as JSON
wb.read(range, opts?): ReadResult;    // inputs, computed values, styles
wb.undo(); wb.redo();
wb.subscribe(listener): () => void;
wb.toCSV(tab?); wb.fromCSV(text, tab?);
```

**Fluent JS API** (thin wrapper that builds the same operations)

```ts
wb.sheet("Budget").range("A1:C1").setValues([[...]]).setBold(true);
wb.sheet("Budget").range("B4").setFormula("=SUM(B2:B3)");
wb.sheet("Budget").range("A1:C4").getValues();
wb.addSheet("Q2"); wb.sheet("Q2").insertRows(3, 2);
```

**Results and errors**

- `apply` returns `{ ok: true, changed: [...addresses] }` or `{ ok: false, errors: [{ index, op, code, message }] }`.
- Error messages must say what was wrong and what is valid, for example: `ops[2]: unknown tab "Budgte". Tabs: Budget, Q2`.
- After a successful `set` that contains formulas, `changed` includes any cells whose computed value is an error, with the error code, so an agent sees formula mistakes without a second call.
- `read` on a large range truncates by default (200 rows) and says so in the result.

**Schema and prompt**

- Export a JSON Schema for the operations array (`opsSchema`) so hosts can use it as a tool definition.
- Export a short `AGENT_GUIDE` string (under 400 tokens) that describes the operations with one example. Hosts paste it into a system prompt.

**Component**

```tsx
<Spreadsheet
  workbook={wb}            // or initialSnapshot={...}
  onChange={(snapshot, ops) => {}}
  readOnly={false}
  height={480}
/>
```

An imperative ref exposes `apply`, `snapshot` and `read`, so an agent in an artifact can drive a mounted sheet.

## Formula engine

Write the engine from scratch: a tokenizer, a precedence-climbing parser that produces an AST, an evaluator, and a dependency graph for incremental recalculation. Do not use `eval` or `new Function`.

**Syntax**

- Operators: `+ - * / ^ &`, comparisons `= <> < <= > >=`, unary minus, percent literal (`5%`), parentheses
- References: `A1`, `$A$1` (absolute markers are parsed and kept; they matter for copy and paste), `A1:B10`, whole columns `A:A`, cross-tab `Sheet2!A1` and `'My Sheet'!A1`
- Literals: numbers, double-quoted strings, `TRUE`, `FALSE`
- Function names are case-insensitive; arguments are separated by commas

**Functions (v1)**

| Group | Functions |
| --- | --- |
| Math | SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, ROUND, ROUNDUP, ROUNDDOWN, ABS, INT, MOD, POWER, SQRT |
| Conditional | IF, IFS, AND, OR, NOT, IFERROR, SUMIF, COUNTIF, AVERAGEIF |
| Lookup | VLOOKUP, INDEX, MATCH |
| Text | CONCAT, LEFT, RIGHT, MID, LEN, TRIM, UPPER, LOWER, TEXTJOIN, SUBSTITUTE |
| Date | TODAY, NOW, DATE, YEAR, MONTH, DAY |
| Tags | HASTAG(cell, tag), COUNTTAG(range, tag) |

Follow Excel semantics where a function exists in Excel. The two tag functions are the only non-Excel additions. Dates are serial numbers as in Excel; v1 has no date display format, so date results show as numbers (see Open questions).

**Recalculation**

- Each formula cell registers its precedent cells and ranges in the graph when it is parsed.
- A change marks dependents dirty, then recalculates them in topological order.
- Ranges are stored as range nodes, not expanded cell by cell, so `SUM(A1:A50000)` does not create 50,000 edges.
- A cycle sets `#CYCLE!` on every cell in it. It must not hang or throw.
- `TODAY` and `NOW` are volatile: recalculated on load and on any batch.

**Errors**

- Errors are values and propagate through operators and most functions, as in Excel. `IFERROR` catches them.
- A parse failure stores the input as typed and shows `#NAME?` or `#VALUE!` with a message available through `read`.

**Tests**

- A table-driven test file with at least 3 cases per function, including one error case.
- Parser tests for precedence, nested calls, quoted sheet names and malformed input.
- A recalculation test that edits one cell in a 10,000-formula chain and checks only dependents are recomputed.

## UI and design

The look is a dense Google Sheets layout with a few Airtable touches: modern, serious, no decoration. It should look at home inside a shadcn/ui app.

**Layout, top to bottom**

1. Toolbar: undo, redo, bold, italic, strikethrough, filter, sort. Slim, with rounded icon buttons.
2. Formula bar: cell address on the left, the cell's input on the right, editable.
3. Filter chips row: one removable chip per active filter. Hidden when there are none.
4. Grid: column letter headers, row number gutter, cells. Row height 28px, default column width 120px, 1px grid lines.
5. Tab bar at the bottom: one tab per sheet, an add button, double-click to rename, a context menu for delete.

**Visual rules**

- Neutral grey palette with one accent colour for the selection border, the active tab and focus rings.
- The selected range has an accent border and a faint accent fill. Headers of the selected row and column are tinted.
- Tags render as small rounded pills with a soft background from the tag palette. Several tags sit in one row and clip with the cell.
- Numbers align right, text aligns left, booleans centre. Number cells use `font-variant-numeric: tabular-nums`.
- Error values show in the destructive colour.
- Font size 13px in cells, 12px in headers.
- Light and dark mode both work.

**Theming**

- Read the shadcn CSS variables with built-in fallbacks: `--background`, `--foreground`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--ring`, `--destructive`, `--radius`.
- Follow the host's dark mode: support both a `.dark` ancestor class and `prefers-color-scheme`.
- All class names are prefixed (for example `ss-`). Ship plain CSS; do not require Tailwind.

**Icons and fonts**

- Icons are Lucide, the set shadcn uses. Do not import `lucide-preact`. Copy the needed icons (about 20) into `icons.tsx` as inline SVG components and keep the ISC licence notice.
- Do not bundle font files. Use `font-family: var(--font-sans, "Geist", "Inter", system-ui, sans-serif)` so the grid takes the host's font.

**Editing behaviour**

| Input | Behaviour |
| --- | --- |
| Arrow keys, Tab, Enter | Move the selection; Shift extends it; Shift+Tab and Shift+Enter move backwards |
| Typing | Starts editing and replaces the content |
| F2 or double-click | Edits the existing content |
| Escape | Cancels the edit |
| Delete, Backspace | Clears the selected range |
| Ctrl/Cmd + C, X, V | Copy, cut and paste as TSV on the clipboard, so it works with Excel and Sheets. Internal paste also keeps styles and shifts relative references. |
| Ctrl/Cmd + Z, Shift+Z or Y | Undo and redo |
| Ctrl/Cmd + B, I | Bold and italic |
| Ctrl/Cmd + A | Select all |
| Click and drag, Shift+click | Range selection; click a header to select a row or column |
| Drag a column border | Resize the column |

While editing a formula, clicking a cell inserts its reference.

Tag cells edit as comma-separated text in v1 (`paid, urgent`), with the column's existing tags offered as suggestions.

**Virtualization**

- Render only visible rows and columns plus a small overscan. Use one scroll container with a spacer sized to the full grid.
- Headers stay fixed with `position: sticky`.
- Filtered and sorted views virtualize over the visible row index.

**Accessibility**

- Use `role="grid"` with `aria-rowindex` and `aria-colindex`, and keep focus on the grid with `aria-activedescendant`.
- All toolbar buttons have labels. Focus is always visible.

## Packaging

Ship one npm package with three builds, so the library works in a bundler, in Node and from a script tag.

| Output | Purpose |
| --- | --- |
| ESM, with separate entry points `resheet`, `resheet/core`, `resheet/styles.css` | Apps with a bundler; `resheet/core` is the headless part without Preact |
| UMD, single minified file, Preact bundled in, CSS injected by the script, global `Resheet` with a `mount(el, props)` helper | Script-tag use, including artifacts |
| Type declarations | TypeScript users |

**Tooling**

- TypeScript in strict mode. Tooling is Vite+: `vp pack` (tsdown) builds, `vp test` (Vitest) tests, `vp check` runs Oxfmt, Oxlint and type checking.
- Development dependencies are fine. `dependencies` in package.json stays empty; `preact` (11) is the only peer dependency.
- Add a size check to CI that fails when the gzipped UMD file grows past the agreed limit.
- Licence: MIT, unless the owner says otherwise. Include the Lucide ISC notice.

**Use in artifacts**

- A React (`.jsx`) artifact can only import a fixed list of libraries, so this package cannot be imported there by name. Use an HTML artifact.
- An HTML artifact can load scripts from jsDelivr and cdnjs. Once the package is on npm, the UMD file can be loaded from jsDelivr at a pinned version; it needs no other script.
- Before the package is published, the only way to use it in an artifact is to inline the UMD file into the page.
- The UMD build must therefore not fetch anything at runtime: no remote fonts, images or stylesheets.
- Verify the artifact path with a real test page before calling this done; do not assume it works.

**Repository extras**

- `README.md` with a quick start, the operations table and the agent guide text
- `examples/` with a Vite demo app and a single-file HTML demo that uses the UMD build
- `AGENTS.md` describing the repository layout and the rules from Architecture

## Milestones

Build in this order. Each milestone ends with passing tests and a short note on what was built and what deviates from this plan. Stop and ask when something here turns out to be wrong or contradictory.

1. **Project setup**
   - Repository, TypeScript strict, build, Vitest, lint, CI with the size check
   - Done when: an empty component builds to ESM and UMD and CI is green
2. **Core model and operations**
   - `model`, `address`, `ops`, `history`, `workbook`, snapshot round trip
   - Done when: every operation in the table has tests for the valid case, an invalid case and its undo; a batch with one bad operation changes nothing
3. **Formula engine**
   - Tokenizer, parser, evaluator, function table, dependency graph
   - Reference rewriting on row, column and tab operations
   - Done when: the tests listed under Formula engine pass and a cycle yields `#CYCLE!`
4. **Filter, sort, CSV**
   - Visible row index, all filter kinds, CSV and TSV in both directions
   - Done when: filter and sort leave stored data and formula results unchanged; CSV round trip preserves quoted fields, commas and line breaks
5. **Grid rendering**
   - Virtualized grid, headers, cell rendering for all value types and styles, tags as pills, theming, dark mode
   - Done when: a 50,000 by 50 sheet scrolls without visible blank areas and a profile shows no long frames during steady scrolling. Report the measured numbers.
6. **Editing**
   - Selection, keyboard map, cell editor, formula bar, clipboard, undo and redo, column resize
   - Done when: every row of the editing table works, checked by component tests; paste from Excel or Sheets lands in the right cells
7. **Toolbar, tabs, filter UI**
   - Toolbar actions, tab bar with add, rename, delete and reorder, filter menu and chips
   - Done when: everything an agent can do with operations can also be done by hand in the UI, except `setTagColor` and `setColWidth` by exact value
8. **Agent surface**
   - `opsSchema`, `AGENT_GUIDE`, fluent API, imperative ref, error messages
   - Done when: a script applies the example from Agent interface through the ref on a mounted component and reads back the expected values; error messages name the valid alternatives
9. **Packaging and demos**
   - UMD build with injected CSS, README, AGENTS.md, Vite demo, single-file HTML demo
   - Done when: the HTML demo works from a local file with no other script loaded, and the gzipped size is reported

**Working rules for the agent**

- Keep `core/` and `formula/` free of Preact and DOM code at all times.
- Add no runtime dependency. Ask before adding a development dependency that is not a build, test or lint tool.
- Do not add features outside the v1 list. Note ideas in a `LATER.md` file instead.
- Report real measurements for size and performance. Do not state a target as a result.

## Open questions

The plan assumes an answer for each of these so work can start. The owner has not confirmed them.

- [x] **Name.** Published as `@valschr/resheet` (the unscoped `resheet` was taken on npm); the repository and the UMD global keep `resheet` / `Resheet`.
- [ ] **Licence.** Assumed MIT.
- [ ] **Storage format.** Assumed a JSON snapshot. The earlier idea was to store the operation list itself; a snapshot stays small while a log grows with every edit.
- [ ] **Sort.** Assumed view-only, like a filter. The alternative is a sort that physically reorders rows, as Excel does.
- [ ] **Dates.** Assumed serial numbers with no date display in v1. A minimal date format may be needed sooner.
- [ ] **Number formats.** Assumed none in v1 (no currency, percent or decimal-place setting).
- [ ] **Formula locale.** Assumed English function names and comma separators only. German users may expect `SUMME` and semicolons.
- [x] **UI runtime.** Preact 11 replaces React (decided Nov 27 2026). A React wrapper can be considered later.
