<img src="assets/icon.svg" width="64" height="64" alt="">

# resheet

An agent-first spreadsheet component. AI agents edit it with JSON operations
(A1 addressing, Excel-style formulas); people edit it like a normal
spreadsheet. A headless core does all the work, a small Preact UI renders it,
and the same package works in Preact, React, a plain `<script>` tag and an
HTML artifact.

- Values: text, numbers, booleans, formulas, tags (coloured chips)
- About 40 Excel functions plus `HASTAG` / `COUNTTAG`, cross-tab references
- Tabs, filters, view-only sort, bold / italic / strikethrough, CSV
- Keyboard editing, copy and paste as TSV, undo and redo
- Virtualized grid for about 50,000 rows by 50 columns
- Zero runtime dependencies

Status: pre-release (`0.0.0`), not yet on npm. See [plan.md](plan.md).

## Quick start

### Preact

```sh
pnpm add resheet preact
```

```tsx
import { render } from "preact";
import { createWorkbook, Spreadsheet } from "resheet";
import "resheet/styles.css";

const workbook = createWorkbook();
workbook.apply([
  {
    op: "set",
    range: "A1",
    values: [
      ["Item", "Cost"],
      ["Rent", 1200],
    ],
  },
]);

render(
  <Spreadsheet workbook={workbook} height={480} onChange={(snapshot, ops) => save(snapshot)} />,
  document.getElementById("app")!,
);
```

Props: `workbook` or `initialSnapshot`, `onChange(snapshot, ops)`, `readOnly`,
`height` (pixels or any CSS length, default 480), `class`, and `toolbar`,
`formulaBar`, `tabs` (set `false` to hide). A `ref` gives the imperative handle:
`apply`, `snapshot`, `read`, `undo`, `redo`, `select(range)`, `focus()` and
`workbook`.

### React

`resheet/react` is a React 18+ component that bundles Preact internally, so a
React app installs only `resheet` (with `react` as the peer). It re-exports the
whole core API.

```sh
pnpm add resheet
```

```tsx
import { useRef } from "react";
import { createWorkbook, Spreadsheet, type SpreadsheetHandle } from "resheet/react";
import "resheet/styles.css";

const workbook = createWorkbook();

export function Budget() {
  const sheet = useRef<SpreadsheetHandle>(null);
  return (
    <>
      <button onClick={() => sheet.current?.apply({ op: "sort", column: "B", dir: "desc" })}>
        Sort by cost
      </button>
      <Spreadsheet ref={sheet} workbook={workbook} height={400} className="budget" />
    </>
  );
}
```

Same props as the Preact component, with `className` instead of `class`.

### Script tag and HTML artifacts

`dist/resheet.umd.js` is one file with Preact and the stylesheet inside. It
defines the global `Resheet` and fetches nothing at runtime.

```html
<div id="app"></div>
<script src="resheet.umd.js"></script>
<script>
  const workbook = Resheet.createWorkbook();
  const sheet = Resheet.mount(document.getElementById("app"), { workbook, height: 480 });
  // An agent script drives the mounted sheet through the returned handle:
  sheet.apply([{ op: "set", range: "A1", values: [["Hello"]] }]);
  sheet.read("A1"); // { values: [["Hello"]], ... }
  // sheet.unmount() removes it.
</script>
```

- Once published, load it from jsDelivr at a pinned version:
  `https://cdn.jsdelivr.net/npm/resheet@<version>/dist/resheet.umd.js`.
- Until then, inline the file into the page. `vp run artifact` writes
  `dist/artifact.html`: [examples/umd.html](examples/umd.html) with the UMD
  bundle inlined, a single self-contained page that works from `file://` or as
  an HTML artifact.
- A React (`.jsx`) artifact cannot import this package (only a fixed list of
  libraries is available there); use an HTML artifact.

## Operations

Agents send an array of operations. `apply` validates the whole batch first; if
any operation is invalid, nothing changes. Each batch is one undo step.

| `op`          | Fields                                                            | Effect                                                            |
| ------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| `set`         | `range`, `values` (2D array)                                      | Writes a block starting at the top-left of `range`                |
| `clear`       | `range`                                                           | Removes values and styles                                         |
| `format`      | `range`, `bold?`, `italic?`, `strike?`                            | Sets the given style flags; `false` removes one                   |
| `insertRows`  | `at` (1-based), `count?`                                          | Inserts before row `at`; formula references shift                 |
| `deleteRows`  | `at`, `count?`                                                    | References to deleted cells become `#REF!`                        |
| `insertCols`  | `at` (letter), `count?`                                           |                                                                   |
| `deleteCols`  | `at` (letter), `count?`                                           |                                                                   |
| `setColWidth` | `col`, `width`                                                    | Width in pixels                                                   |
| `addTab`      | `name`, `index?`                                                  | New tab; becomes the active tab and default target                |
| `renameTab`   | `tab`, `name`                                                     | Rewrites formula references to the old name                       |
| `deleteTab`   | `tab`                                                             | References to it become `#REF!`                                   |
| `moveTab`     | `tab`, `index`                                                    |                                                                   |
| `filter`      | `column`, one of `equals`, `contains`, `gt`, `lt`, `hasTag`, `in` | Adds or replaces the filter on that column (view only)            |
| `clearFilter` | `column?`                                                         | One column, or all                                                |
| `sort`        | `column`, `dir` (`asc` / `desc`); `column: null` removes the sort | View-only sort; row 1 stays on top as the header                  |
| `setTagColor` | `tag`, `color`                                                    | Palette key: gray, red, orange, yellow, green, teal, blue, purple |

Every operation takes an optional `tab`; a range may also carry it
(`"Budget!A1:C3"`). Cell values are text, numbers, booleans, `null` (clears)
and `{ "tags": [...] }`. `"12"` stays text; `12` is a number. A leading `=`
makes a formula, a leading `'` forces text.

```json
[
  { "op": "addTab", "name": "Budget" },
  {
    "op": "set",
    "range": "A1",
    "values": [
      ["Item", "Cost", "Status"],
      ["Rent", 1200, { "tags": ["paid"] }],
      ["Food", 450, { "tags": ["open", "urgent"] }]
    ]
  },
  { "op": "set", "range": "B4", "values": [["=SUM(B2:B3)"]] },
  { "op": "format", "range": "A1:C1", "bold": true },
  { "op": "filter", "column": "C", "hasTag": "open" }
]
```

`opsSchema` is the JSON Schema of the operations array; `opsToolSchema` wraps
it as `{ ops: [...] }` for a tool definition.

## Headless API

`resheet/core` has no Preact and no DOM; it runs in Node.

```ts
import { createWorkbook } from "resheet/core";

const wb = createWorkbook(snapshot?);   // a WorkbookSnapshot object or JSON text
wb.apply(ops);                          // atomic batch -> ApplyResult
wb.snapshot();                          // WorkbookSnapshot (plain JSON)
wb.read("Budget!A1:C10", { maxRows }); // inputs, computed values, styles
wb.undo(); wb.redo();
const off = wb.subscribe((event) => {}); // after every batch
wb.toCSV("Budget"); wb.fromCSV(text, "Budget");
```

The snapshot is the storage format: `{ version: 1, activeTab, sheets: [{ name,
cells: { "A1": "Item", "B4": { "input": "=SUM(B2:B3)", "value": 1650 } }, ... }] }`.

### Fluent API

A thin wrapper that builds the same operations (names follow Google Apps
Script and ExcelJS):

```ts
wb.addSheet("Q2");
wb.sheet("Q2")
  .range("A1:B1")
  .setValues([["Item", "Cost"]])
  .setBold(true);
wb.sheet("Q2").range("B4").setFormula("=SUM(B2:B3)");
wb.sheet("Q2").insertRows(3, 2).sort("B", "desc");
wb.sheet("Q2").range("A1:B4").getValues();
```

### Reading results and errors

`apply` returns either

```js
{ ok: true, changed: ["Budget!B4", ...], formulaErrors: [{ cell: "Budget!B5", error: "#DIV/0!" }] }
{ ok: false, errors: [{ index: 2, op: {...}, code: "unknown_tab", message: 'ops[2]: unknown tab "Budgte". Tabs: Budget, Q2. Did you mean "Budget"?' }] }
```

- Messages say what was wrong and what is valid, so an agent can fix the batch.
- `formulaErrors` lists formulas that evaluate to an error after the batch, so
  formula mistakes show up without a second call.
- `read` returns `{ tab, range, values, inputs, styles, errors }`; it stops at
  200 rows by default and then sets `truncated`, `totalRows` and a `note`.
- Error values are `{ error: "#DIV/0!" | "#VALUE!" | "#REF!" | "#NAME?" | "#N/A" | "#NUM!" | "#CYCLE!", message? }`.

## Agent guide

`AGENT_GUIDE` is a short system-prompt text (under 400 tokens) describing the
operations. Paste it into the prompt of an agent that edits a sheet:

<!-- AGENT_GUIDE:START (generated by `vp run readme:guide`) -->

```text
Edit the spreadsheet (a workbook of tabs) with a JSON array of ops, applied in order as one atomic batch.
Addresses are A1: "B2", "A1:C10", "A:C"; other tabs "Budget!A1", quoted when needed "'My Sheet'!A1". Every op takes optional "tab" (default: active tab).
Cell inputs: text, number, true/false, null (clears), {"tags":["a","b"]}. "12" stays text; 12 is a number. "=..." is a formula; a leading ' forces text.
Formulas are Excel-style with English names and commas: SUM AVERAGE MIN MAX COUNT COUNTA ROUND ROUNDUP ROUNDDOWN ABS INT MOD POWER SQRT IF IFS AND OR NOT IFERROR SUMIF COUNTIF AVERAGEIF VLOOKUP INDEX MATCH CONCAT LEFT RIGHT MID LEN TRIM UPPER LOWER TEXTJOIN SUBSTITUTE TODAY NOW DATE YEAR MONTH DAY HASTAG(cell,tag) COUNTTAG(range,tag).
Row 1 is the header: filter and sort (view only) keep it on top.
Ops:
set: range, values (2D array)
clear: range
format: range, bold?, italic?, strike?
insertRows/deleteRows: at (1-based row), count?
insertCols/deleteCols: at (column letter), count?
setColWidth: col, width (px)
addTab: name, index?
renameTab: tab, name
deleteTab: tab
moveTab: tab, index
filter: column, one of equals|contains|gt|lt|hasTag|in
clearFilter: column?
sort: column, dir (asc|desc)
setTagColor: tag, color
Result: {ok:true, changed, formulaErrors} or {ok:false, errors:[{index, message}]}; nothing is applied on error.
Example:
[{"op":"addTab","name":"Budget"},{"op":"set","range":"A1","values":[["Item","Cost"],["Rent",1200],["Food",450],["Total","=SUM(B2:B3)"]]},{"op":"format","range":"A1:B1","bold":true}]
```

<!-- AGENT_GUIDE:END -->

## Theming

The stylesheet reads the shadcn/ui CSS variables, each with a built-in
fallback, so it matches a shadcn app without configuration:

`--background`, `--foreground`, `--muted`, `--muted-foreground`, `--border`,
`--primary`, `--ring`, `--destructive`, `--radius`, `--font-sans`.

Dark mode follows a `.dark` class on an ancestor (as shadcn does) or
`prefers-color-scheme`. All class names start with `ss-`. No Tailwind and no
font files are needed; the grid uses the host's sans font.

## Bundle size

Measured with `vp run size` (gzip level 9) on Nov 27, 2026, while the UI was
still being finished; rerun it for current numbers.

| File                  | Contents                                          |    Raw |    Gzip |
| --------------------- | ------------------------------------------------- | -----: | ------: |
| `dist/resheet.umd.js` | core + UI + Preact + CSS, minified                | 134 kB | 45.2 kB |
| `dist/index.js`       | `resheet`: core + UI, not minified, no Preact     | 179 kB | 52.5 kB |
| `dist/core.js`        | `resheet/core`, not minified                      | 100 kB | 31.4 kB |
| `dist/react.js`       | `resheet/react`: core + UI + Preact, not minified | 196 kB | 58.6 kB |
| `dist/styles.css`     | `resheet/styles.css`                              |  18 kB |  3.3 kB |

The goal is under 40 kB gzipped for the UMD bundle; CI fails above that
(`scripts/size.ts`). The ESM files are left unminified for app bundlers, which
minify them.

## Examples

| Path                                                                         | Run                                    |
| ---------------------------------------------------------------------------- | -------------------------------------- |
| [examples/demo](examples/demo) — playground with an agent console            | `pnpm exec vp dev examples/demo`       |
| [examples/react-demo](examples/react-demo) — React app using `resheet/react` | `pnpm exec vp dev examples/react-demo` |
| [examples/umd.html](examples/umd.html) — single file, UMD build only         | `vp run build`, then open the file     |
| `dist/artifact.html` — the UMD inlined into one page                         | `vp run build && vp run artifact`      |

## Development

Requires Node 26 and pnpm. Tooling is [Vite+](https://viteplus.dev) (`vp`).
With the global `vp` CLI installed, drop the `pnpm exec` prefix.

```sh
pnpm install
pnpm exec vp check             # format, lint, type check
pnpm exec vp test              # unit and component tests (Node + happy-dom)
pnpm exec vp run dev           # playground at examples/demo
pnpm exec vp run build         # dist/: ESM, types, styles.css, react.js, resheet.umd.js
pnpm exec vp run smoke:umd     # mount the UMD bundle and drive it like an agent
pnpm exec vp run size          # gzip size report; fails above the UMD limit
pnpm exec vp run pack:check    # pack the tarball and check files and exports
pnpm exec vp run artifact      # write dist/artifact.html
pnpm exec vp run readme:guide  # refresh the agent guide in this README
```

## License

MIT, see [LICENSE](LICENSE). The toolbar icons are copied from
[Lucide](https://lucide.dev) under the ISC License; the notice is kept in
`src/ui/icons.tsx`.
