# Later

Ideas outside the v1 scope (see `plan.md`, "Not in v1"). Noted here instead of
built; each needs the owner's go-ahead.

## Formulas

- Approximate-match `VLOOKUP` / `MATCH` (match type 1 / -1, `TRUE` range lookup)
  with a binary search over sorted data, instead of the linear scan.
- Coercing date-like text (`"2026-11-27"`) to serial numbers in date functions
  and comparisons, as Excel does.
- Array formulas and spilled results (`=A1:A3*2`, `FILTER`, `SORT`, `UNIQUE`).
- A function plugin registry for host-defined functions.
- Locale variants: localized function names (`SUMME`) and `;` separators.

## Formatting and display

- Number formats: currency, percent, fixed decimals, thousands separators.
- Typed currency (`$5`, `€1,200`) parsed to numbers with a currency format; v1
  keeps it as text (`1,200` and `5%` already parse to numbers).
- Dates as a display format (serials are numbers in v1), e.g. `yyyy-mm-dd` on
  cells made by `DATE`.
- Pinned totals rows and explicit filter ranges, so a totals row under the data
  stays put when filtering and sorting (v1: every row below row 1 is data).
- Conditional formatting and data validation.
- Merged cells, comments, images, charts.

## Editing

- Freeze panes (rows and columns).
- Fill handle (drag to copy or extend a series).
- Row resize.
- Sort that physically reorders rows (v1 sort is view-only).

## Files and collaboration

- xlsx import and export.
- Real-time collaboration (operation log sync, presence).
- Storing the operation log alongside the snapshot.
