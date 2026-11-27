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

`readOnly` blocks people, not the host: the `ref` handle (and the handle that
`Resheet.mount()` returns) still applies operations, so an agent can drive a
sheet the user can only view. Gate `apply` in your own code if it must not.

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
await toXLSX(wb.state);                 // Uint8Array: .xlsx with every tab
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
- Formula messages name the fix too: `unknown tab "Sheet2". Tabs: Budget, Tasks.`,
  `unknown function SUMM. Did you mean SUM?`, `sheet names with spaces must be
  quoted: 'Project Tracker'!D7`.

## Agent guide

`AGENT_GUIDE` is a short system-prompt text (under 400 tokens) describing the
operations. Paste it into the prompt of an agent that edits a sheet:

<!-- AGENT_GUIDE:START (generated by `vp run readme:guide`) -->

```text
Send a JSON array of ops, applied in order as one atomic batch.
Pass "tab" on each op; the default is the active tab, and addTab makes the new tab active.
Ranges: B2, A:C, Budget!A1, 'My Sheet'!A1; quote names with spaces, in formulas too.
Values: text, number, bool, null (clears), {"tags":["a","b"]} (no commas); "12" is text, "=..." a formula.
Dates: =DATE(y,m,d), shown as a serial number; date text stays text.
Excel formulas plus HASTAG(cell,tag) COUNTTAG(range,tag).
Row 1 is the header; view-only filter/sort move all rows below it, totals too: keep totals above or on another tab.
set range values(2D) | clear range | format range bold? italic? strike?
insertRows/deleteRows at(row) count? | insertCols/deleteCols at(letter) count?
setColWidth col(letter) width | addTab name index?(0=first) | renameTab tab name | deleteTab tab | moveTab tab index
filter column +one of equals|contains|gt|lt|hasTag|in(array) | clearFilter column?
sort column dir(asc|desc); "column":null removes it
setTagColor tag color(gray|red|orange|yellow|green|teal|blue|purple)
Returns {ok:true,changed,formulaErrors} or {ok:false,errors}. Reads give values; filter/sort are in the snapshot.
Example:
[{"op":"set","tab":"Budget","range":"A1","values":[["Rent",900,"=B1*12"]]}]
```

<!-- AGENT_GUIDE:END -->

### Notes for agents

- `addTab` makes the new tab active, and ops without `tab` target the active
  tab. Pass `tab` (or a `Tab!A1` range) on every op.
- Tab names with spaces must be quoted in formulas: `='Project Tracker'!D7`.
- Dates are serial numbers made with `=DATE(2026,12,20)` and display as numbers;
  the text `"2026-12-20"` stays text.
- Row 1 is the header. Filters and sorts cover every row below it, including a
  totals row, so put totals above the data or on another tab.
- `index` is 0-based, `in` takes an array, `setColWidth.col` is a letter, and
  tag names cannot contain commas.
- `read` returns values; filter and sort state is in `snapshot()`.
- Functions (the guide leaves the list out to stay under 400 tokens; an
  unknown name's error suggests the closest): SUM AVERAGE AVG MIN MAX COUNT COUNTA
  ROUND ROUNDUP ROUNDDOWN ABS INT MOD POWER SQRT IF IFS AND OR NOT IFERROR SUMIF
  COUNTIF AVERAGEIF VLOOKUP INDEX MATCH CONCAT LEFT RIGHT MID LEN TRIM UPPER
  LOWER TEXTJOIN SUBSTITUTE TODAY NOW DATE YEAR MONTH DAY HASTAG COUNTTAG. Add
  this line to the prompt if your token budget allows.

## Theming

The stylesheet reads the shadcn/ui CSS variables, each with a built-in
fallback, so it matches a shadcn app without configuration:

`--background`, `--foreground`, `--muted`, `--muted-foreground`, `--border`,
`--primary`, `--ring`, `--destructive`, `--radius`, `--font-sans`.

Dark mode follows a `.dark` class on an ancestor (as shadcn does) or
`prefers-color-scheme`. All class names start with `ss-`. No Tailwind and no
font files are needed; the grid uses the host's sans font.

## Bundle size

Measured with `vp run size` (gzip level 9) on Nov 27, 2026.

| File                  | Contents                                          |    Raw |    Gzip |
| --------------------- | ------------------------------------------------- | -----: | ------: |
| `dist/resheet.umd.js` | core + UI + Preact + CSS, minified                | 132 kB | 46.3 kB |
| `dist/index.js`       | `resheet`: core + UI, not minified, no Preact     | 188 kB | 56.5 kB |
| `dist/core.js`        | `resheet/core`, not minified                      | 105 kB | 33.0 kB |
| `dist/react.js`       | `resheet/react`: core + UI + Preact, not minified | 206 kB | 62.4 kB |
| `dist/styles.css`     | `resheet/styles.css`                              |  15 kB |  3.2 kB |

The plan's goal was under 40 kB gzipped for core plus UI, with the UI framework
external. Measured that way (minified, Preact external), core plus UI is
**38.3 kB** of JavaScript, plus 3.2 kB of CSS. The self-contained UMD file adds
Preact (about 4.5 kB) and comes to 46.7 kB. CI fails when the UMD file grows past
50 kB (`scripts/size.ts`). The ESM files are left unminified for app bundlers,
which minify them.

## Performance

Measured in Chromium on the demo's 50,000 rows by 50 columns sheet (Apple M1 Mac mini):

| Measurement                                                  | Result                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------- |
| DOM size while scrolling                                     | about 38 rows, 456 cells                                             |
| Steady scrolling (140 px per frame)                          | median frame 16.7 ms, p95 17.7 ms, max 19.8 ms, no frames over 50 ms |
| Fast scrolling (1,400 px per frame)                          | median 16.7 ms, max 25.8 ms, no blank areas                          |
| Type and commit one cell                                     | 15 to 17 ms including re-render                                      |
| Load 2.5 million cells in one `set` batch                    | 1.2 to 1.3 s                                                         |
| Sort or filter 50,000 rows                                   | 4 to 14 ms                                                           |
| Recalculate after editing one cell in a 10,000-formula chain | only the dependent cells are recomputed                              |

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
