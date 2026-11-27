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

## UI input conversion

- Committing a formula from the UI appends any missing `)` (outside quotes), as
  Excel does. Ops are stored exactly as given.

- Typed text becomes a number when it parses fully as one, `TRUE`/`FALSE`
  (any case) become booleans, `=…` is a formula, `'…` is forced text.
- Editing a tag cell, or an empty cell in a column that already holds tag cells,
  parses comma-separated text into tags. A toolbar action converts selected text
  cells to tags.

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
