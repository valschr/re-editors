// Short system-prompt guide for agents (under 400 tokens; kept under 1,300 characters).

export const AGENT_GUIDE = `Send a JSON array of ops, applied in order as one atomic batch.
Ranges: "B2", "A:C", "Budget!A1", "'My Sheet'!A1". Ops take "tab" (default: active tab).
Values: text, number, bool, null (clears), {"tags":["a","b"]}; "12" is text, "=..." a formula, leading ' forces text.
Excel formulas: SUM AVERAGE MIN MAX COUNT COUNTA ROUND ROUNDUP ROUNDDOWN ABS INT MOD POWER SQRT IF IFS AND OR NOT IFERROR SUMIF COUNTIF AVERAGEIF VLOOKUP INDEX MATCH CONCAT LEFT RIGHT MID LEN TRIM UPPER LOWER TEXTJOIN SUBSTITUTE TODAY NOW DATE YEAR MONTH DAY HASTAG(cell,tag) COUNTTAG(range,tag)
Row 1 is the header; filter/sort are view-only.
Ops (?=optional):
set range values(2D) | clear range | format range bold? italic? strike?
insertRows/deleteRows at(row) count? | insertCols/deleteCols at(letter) count?
setColWidth col width | addTab name index? | renameTab tab name | deleteTab tab | moveTab tab index
filter column +one of equals|contains|gt|lt|hasTag|in | clearFilter column?
sort column dir(asc|desc); "column":null removes it
setTagColor tag color(gray|red|orange|yellow|green|teal|blue|purple)
Returns {ok:true,changed,formulaErrors} or {ok:false,errors}.
Example:
[{"op":"addTab","name":"Budget"},{"op":"set","range":"A1","values":[["Rent",1200,"=B1*12"]]}]`;
