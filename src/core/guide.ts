// Short system-prompt guide for agents. Under 400 tokens: guide.test.ts estimates them.

export const AGENT_GUIDE = `Send a JSON array of ops, applied in order as one atomic batch.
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
[{"op":"set","tab":"Budget","range":"A1","values":[["Rent",900,"=B1*12"]]}]`;
