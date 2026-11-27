// Short system-prompt guide for agents. Under 400 tokens: guide.test.ts estimates them.

export const AGENT_GUIDE = `Ops: a JSON array, run in order as one atomic batch.
"tab" defaults to the active tab; addTab makes the new tab active.
Ranges: Budget!A1, 'My Sheet'!A1; quote names with spaces, in formulas too.
Values: text, number, bool, null (clears), {"tags":["a"]} (no commas); "12" is text, "=..." a formula.
Dates: =DATE(y,m,d), numberFormat date; date text stays text.
Excel formulas plus HASTAG(cell,tag) COUNTTAG(range,tag).
Row 1 is the header; view-only filter/sort move rows below it, totals too: keep totals above or on another tab.
set range values(2D) | clear range | format range bold? italic? strike? numberFormat?(general|number|percent|currency|date|datetime|time) decimals? currency?(EUR)
insertRows/deleteRows at(row) count? | insertCols/deleteCols at(letter) count?
setColWidth col(letter) width | addTab name index?(0=first) | renameTab tab name | deleteTab tab | moveTab tab index
filter column +one of equals|contains|gt|lt|hasTag|in(array) | clearFilter column?
sort column dir(asc|desc); "column":null removes it
setTagColor tag color(gray|red|orange|yellow|green|teal|blue|purple) | freeze rows? cols?(0=off)
Returns {ok:true,changed,formulaErrors} or {ok:false,errors}; filter/sort are in the snapshot.
Example:
[{"op":"set","range":"A1","values":[[900,"=A1*12"]]}]`;
