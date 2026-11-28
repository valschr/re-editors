# Implementation design notes

Decisions made while implementing `plan.md`, where the plan was silent or had to
change. `plan.md` stays the spec; this file records how it is implemented.
Agents working on the code must follow these.

## Shared contracts (do not change without the project manager)

- `src/core/address.ts`: A1 parsing and formatting. Internal rows and columns are
  **0-based**; A1 text and op fields like `insertRows.at` are 1-based.
- `src/core/model.ts`: `Cell`, `Sheet`, `WorkbookState`, `Computed`, `ErrorCode`,
  helpers `getCell`, `putCell`, `cellValue`, `isFormula`, `isTags`, `findSheet`, `tagColor`.
- `src/formula/types.ts`: `FormulaEngine` (`rebuild`, `update`, `stats`) and
  `StructuralEdit`.

## Cells and values

- A leading apostrophe forces text. It is **kept in `input`** (`"'=x"`) so the cell
  round-trips; `cellValue` strips it (`"=x"`). (The plan said "stored without the
  apostrophe"; keeping it is the only way to tell `'=x` from a formula.)
- Tag cells contribute their tags joined with `", "` as their value to formulas,
  filters and CSV. `HASTAG`, `COUNTTAG` and the `hasTag` filter read the tag list.
  Tag matching is case-insensitive.
- `AVG` is an alias of `AVERAGE` (not an Excel name, but commonly typed).
- `#NUM!` is added to the error codes (Excel's result for `SQRT(-1)` and similar).
- A formula whose result is blank displays and reads as `0`, as in Excel.
- Parse failures: unknown function or name gives `#NAME?`, syntax errors give
  `#VALUE!`; both carry a `message` in the `ErrorValue`.
- Formula error messages follow the op error convention: say what was wrong and
  what is valid, in one short line for a model to act on.
  - Unknown tab: `unknown tab "X". Tabs: A, B.` plus `Did you mean "A"?` when
    close (same text as the op error, `unknownTabMessage` in `core/suggest.ts`).
  - Unknown function: `Did you mean SUM?` when one is within the edit-distance
    threshold, else `(not supported)` plus the supported names with the same
    first letter. The full list of 45 is not repeated in every message.
  - An unquoted multi-word tab name (`=Project Tracker!D7`) gives
    `sheet names with spaces must be quoted: 'Project Tracker'!D7` instead of a
    bare syntax error.
  - `core/suggest.ts` holds the edit-distance helpers and imports nothing but
    types, so core and formula share it without an import cycle.

## Formula engine

- Formula text is never `eval`ed. Tokenizer keeps every token's source text
  (including whitespace), so reference rewriting edits reference tokens only and
  keeps the rest of the text as typed.
- A reference token is `[sheet!]A1[:B2]`, `[sheet!]A:C` or `[sheet!]2:5` as one token.
- Rewriting on structural edits (`rewriteFormula(text, hostSheetName, edit)`):
  insert shifts endpoints at or after `at`; delete turns a single reference inside
  the deleted block into `#REF!`, shrinks ranges that overlap, and turns a range
  that is entirely deleted into `#REF!`. Absolute markers are kept and do not stop
  structural shifts (Excel behaviour). Whole-column refs are unaffected by row
  edits and vice versa.
- `shiftFormula(text, dRow, dCol)` moves relative parts (for paste); a reference
  pushed off the sheet becomes `#REF!`.
- Dependency graph stores range precedents as range nodes, bucketed by column;
  no per-cell expansion. Recalc collects transitive dependents of changed cells,
  orders them with an **iterative** Tarjan SCC (no recursion: chains of 10,000+),
  and gives every cell of a cycle `#CYCLE!`.
- Structural changes call `engine.rebuild()`; plain cell writes call
  `engine.update(changed)`. Parsed ASTs are cached by formula text.

## Operations, atomicity, history

- `apply(ops)`: (1) shape-validate every op (all shape errors reported);
  (2) execute ops in order against the live state while recording an undo log;
  (3) if an op fails its contextual check (unknown tab, out of range, duplicate
  name), roll back with the undo log and report that error. Nothing is applied.
  This gives sequential semantics (`addTab` then `set` on the new tab works) and
  atomicity.
- The undo log is a list of inverse closures over primitive mutations (cell write,
  row/col shift, sheet add/remove/move, sheet property, active sheet). Undo runs
  them in reverse, then updates the engine. Redo re-applies the original ops.
- Each successful `apply` is one undo step. Cell writes via `set`, `clear`,
  `format` are recorded per cell; structural ops record their storage shift and
  any formula text they rewrote.
- `ApplyResult`: `{ ok: true, changed: string[], formulaErrors: { cell, error, message? }[] }`
  with qualified addresses (`"Budget!B4"`); `changed` is capped at 1,000 entries
  with `changedTruncated: true`. On failure:
  `{ ok: false, errors: [{ index, op, code, message }] }` where message reads like
  `ops[2]: unknown tab "Budgte". Tabs: Budget, Q2`.
- Writing beyond `rowCount`/`colCount` grows the sheet.
- The active tab is view state: `wb.setActiveTab(name)` changes it without an
  undo step. `addTab` makes the new tab active and that _is_ undoable.
- `apply(ops, { origin })` stores the origin on the undo step and on change
  events (undo/redo events keep it). The UI applies with origin `"user"`.
- `undo({ origin })` undoes the newest step of that origin out of order when the
  steps above it are independent: no shared written cells, no row/column/tab
  insert, delete or rename above it or in it, and not both changing layout
  (widths, filters, sort, freeze, sheet size). Otherwise it returns false and
  changes nothing. Redo re-runs the step's ops. A new step clears only the redo
  steps of its own origin, so an agent's edit does not drop the user's redo.

## Filter and sort

- View-only: they produce a visible row index and never move stored rows.
- **Row 1 is the header row**: it is always visible, first, and excluded from
  filtering and sorting.
- Only rows that pass every filter are visible. Empty rows fail any filter except
  none. Sort uses computed values: numbers < text < booleans, text compared
  case-insensitively, blanks last in both directions, stable.
- Filters compare computed values. `equals`: numbers numerically, text
  case-insensitively. `contains`: case-insensitive substring of the displayed
  text. `gt`/`lt`: numbers only. `hasTag`: tag cells only. `in`: equals any.
- Inserting/deleting columns shifts filter and sort columns; deleting the column
  removes its filter/sort.
- In a filtered or sorted view, the UI selection acts on displayed rows: a
  selected block means the rows the user sees, not the hidden rows between
  them in storage order.

## Snapshot

```json
{
  "version": 1,
  "activeTab": "Budget",
  "sheets": [
    {
      "id": "s1",
      "name": "Budget",
      "rowCount": 1000,
      "colCount": 26,
      "cells": {
        "A1": "Item",
        "B2": 1200,
        "C2": { "tags": ["paid"] },
        "B4": { "input": "=SUM(B2:B3)", "value": 1650 },
        "A5": { "input": "Bold", "style": { "bold": true } }
      },
      "colWidths": { "A": 160 },
      "filters": [{ "column": "C", "hasTag": "open" }],
      "sort": { "column": "B", "dir": "asc" },
      "tagColors": { "paid": "green" }
    }
  ]
}
```

A cell is written as its plain input when it has no style and is not a formula;
otherwise as `{ input, style?, value? }`. `value` is informational (ignored on
load). Filters use the op shape (`column` letter plus one criterion).

## CSV

- `toCSV(tab?, { delimiter? })` writes computed values (formulas as results, tags
  joined with ", "), RFC 4180 quoting, `\n` line ends, trailing empty rows and
  columns trimmed.
- `fromCSV(text, tab?, { delimiter? })` goes through `apply` (undoable): creates the
  tab if missing, clears it, then sets the values. Fields are converted like typed
  UI input: full numbers become numbers, `TRUE`/`FALSE` become booleans, `=…`
  stays a formula. Delimiter defaults to auto-detect (tab if the first line has
  a tab and no comma, else comma).

## Excel export

- `toXLSX(wb.state)` (async, `Uint8Array`) writes every tab as a worksheet:
  values, formulas with cached results (`fullCalcOnLoad`, so Excel recalculates),
  bold/italic/strike, column widths, the active tab. Tags become ", "-joined text.
- Formulas are rewritten for Excel: `AVG` becomes `AVERAGE`; `CONCAT`, `TEXTJOIN`
  and `IFS` get the `_xlfn.` prefix the file format requires. Formulas using
  `HASTAG`/`COUNTTAG` have no Excel equivalent and are written as values.
  `#CYCLE!` is written as `#VALUE!`.
- Sheet names longer than Excel's 31 characters are cut (and made unique).
- No dependency: a small ZIP writer; entries are deflated with the platform's
  `CompressionStream("deflate-raw")` and stored uncompressed where it is missing.
- Filter and sort are view state and are not exported.

## Number formats

- A cell's number format is `style.numFmt: { kind, decimals?, currency? }` with
  kind `number | percent | currency | date | datetime | time`. No `numFmt` means
  "general" (the default display, `formatComputed`). It is display only: values,
  formulas, filters, sort and CSV keep using the raw value.
- `format` op: `numberFormat: "general"` removes it; another kind replaces it with
  `{ kind, decimals?, currency? }` (defaults are not stored). `decimals` (0-10)
  and `currency` (3 uppercase letters) without `numberFormat` adjust each cell's
  current format: `decimals` turns a general cell into `number`, leaves date and
  time formats alone; `currency` turns the cell into `currency`, keeping the
  decimals of a number/percent format. Contradictions (`general` with decimals,
  `currency` with another kind, `decimals` with a date kind) are shape errors.
  Applies to empty cells too (a style-only cell, input `""`).
- `formatValue(value, fmt?, locale?)`: number/percent/currency use
  `Intl.NumberFormat` (default decimals 2/0/2, `locale` undefined = host
  locale); date/datetime/time read the number as an Excel serial and render
  `yyyy-mm-dd`, `yyyy-mm-dd hh:mm`, `hh:mm` without the locale (deterministic),
  rounded to the minute. Negative or past-9999 serials fall back to general.
- UI input only: `parseTypedInputFormatted` reads `$1,200.50`, `€5`, `£3`,
  `1,200 €` (USD/EUR/GBP, 2 decimals), `12.5%` (percent, typed decimals),
  `2026-12-20`, `2026-12-20 14:30` and `14:30` into a number plus the format to
  set. Op values are never converted: a JSON string stays text.
- Excel export writes custom `numFmts` (`#,##0.00`, `0.0%`, `"€"#,##0.00`,
  `yyyy-mm-dd`, ...) and one `cellXfs` entry per font + format combination in use.

## Freeze panes

- `Sheet.frozenRows` / `frozenCols` (default 0) count from the top/left. The
  `freeze` op sets either or both (`rows` 0-1000, `cols` 0-50, at most the sheet
  size; 0 unfreezes, an omitted field is unchanged) and is undoable.
- Inserting or deleting rows/columns keeps the counts, clamped to the new sheet
  size. Snapshots write them only when > 0. Excel export writes a frozen pane.

## UI input conversion

- Committing a formula from the UI appends any missing `)` (outside quotes), as
  Excel does. Ops are stored exactly as given.

- Typed text becomes a number when it parses fully as one, `TRUE`/`FALSE`
  (any case) become booleans, `=…` is a formula, `'…` is forced text.
- Editing a tag cell, or an empty cell in a column that already holds tag cells,
  parses comma-separated text into tags. A toolbar action converts selected text
  cells to tags.

## Format ranges

- `Sheet.formats` is an ordered list of `{ r1, c1, r2, c2, style }` (later wins);
  whole columns/rows reach row `MAX_ROWS - 1` / column `MAX_COLS - 1` and stay
  open-ended through inserts and deletes. `Cell.style` is a patch over them
  (`false` / `numFmt: null` turn a range's setting off). `styleAt()` folds both.
- `format` over whole rows/columns or more than `CELL_FORMAT_MAX` (4,096) cells
  adds a range (`addFormat`: older ranges inside it lose the fields it sets; equal
  bounds merge) and fixes only filled cells that have their own style (all filled
  cells for relative number formats, which depend on each cell's kind). Smaller
  formats write cell patches as before.
- `clear` subtracts its block from ranges (up to four pieces each); row/column
  insert and delete shift, grow and shrink them. The list and its entries are
  replaced, never mutated, so undo is one `setProp`.
- xlsx: whole-column ranges become `<col style>`; other ranges write styled empty
  cells inside the used area only.

## Limits

`createWorkbook(_, { limits })` resolves to `FullLimits`. `executeSteps` checks
rows/columns on growth and insert, tabs on `addTab`, format ranges per tab;
`Tx.guard` (called on every tracked cell write) checks `maxTouchedCells` and
`maxCells` against `cellCount + tx.cellDelta`. `cellDelta` comes from `writeCell`
and from row/column deletes (`countCells`, with its own inverse).

## applyAsync

- Ops run through `executeSteps` (a generator yielding every 2,048 cells) against a
  draft: shallow copies of the sheets, with copy-on-write maps (`Tx.cow`:
  `putCell` copies the outer row map and a row's map on first write). The engine
  runs `updateSteps`/`rebuildSteps` against the draft; it copies a live-shared
  cell before writing its value. Failure or abort drops the draft (the engine is
  rebuilt if its index already moved).
- Commit is O(tabs): live sheet objects take the draft's fields, so references
  stay valid. The undo step keeps the previous fields and tab list (the old maps
  were never mutated) and restores them, then recalculates the touched cells;
  that is only valid in order, so `independent()` never skips over it.
- A counter of pending batches makes sync `apply` return `busy` and undo/redo
  return false; batches queue on a promise chain.
- The undo log stores runs of cell writes as one record with parallel arrays
  (`CellWrites`), not a closure per cell.

## Snapshot diff

`diffSnapshots(a, b)` (core) matches tabs by id (by name when ids are missing),
compares cells by canonical JSON of input, style and stored formula value, and
reports sheet settings (size, widths, filters, sort, tag colours, freeze, tab
position). It does not track row moves: an insert reports the shifted cells.

## Flash

`handle.flash(ranges, { duration })` keeps stored-row bounds per tab and draws
`.ss-flash` overlays (mapped to display rows like formula reference boxes) that
fade with a CSS animation, then removes them after `duration`.

## Packages

- npm name: `@valschr/resheet` (the unscoped `resheet` belongs to an unrelated package).
- `@valschr/resheet`: Preact component + core (peer `preact`).
- `@valschr/resheet/core`: headless only.
- `@valschr/resheet/react`: React 18+ wrapper. Bundles Preact internally and mounts the
  Preact component into a div, so React apps install only `@valschr/resheet` (peer
  `react`). Re-exports the core API, so React users import everything from it.
- UMD: global `Resheet`, Preact bundled, CSS injected, `Resheet.mount(el, props)`.
- `readOnly` blocks user edits only. The `ref` handle and the handle returned by
  `Resheet.mount()` bypass it: the host or its agent is trusted, and a read-only
  sheet that an agent fills is a main use case.
