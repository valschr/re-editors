// Short system-prompt guide for agents (under 400 tokens).

export const AGENT_GUIDE = `Edit the spreadsheet (a workbook of tabs) with a JSON array of ops, applied in order as one atomic batch.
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
[{"op":"addTab","name":"Budget"},{"op":"set","range":"A1","values":[["Item","Cost"],["Rent",1200],["Food",450],["Total","=SUM(B2:B3)"]]},{"op":"format","range":"A1:B1","bold":true}]`;
