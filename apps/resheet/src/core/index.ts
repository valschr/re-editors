// Headless core: workbook model, operations, history, filter/sort, CSV.
// Must not import from ui/ or touch the DOM; it runs in Node for tests.

/** Library version, kept in sync with package.json. */
export const VERSION = "0.3.0";

export {
  createWorkbook,
  type ApplyOptions,
  type AsyncApplyOptions,
  type ApplyResult,
  type ChangeEvent,
  type HistoryOptions,
  type CsvOptions,
  type FormulaError,
  type Listener,
  type ReadOptions,
  type ReadResult,
  type Workbook,
  type WorkbookOptions,
} from "./workbook.ts";
export type { RangeRef, SheetRef } from "./fluent.ts";
export {
  OP_NAMES,
  validateOps,
  type ApplyError,
  type Limits,
  type FilterCriterion,
  type FilterSpec,
  type Op,
  type OpName,
} from "./ops.ts";
export {
  fromSnapshot,
  toSnapshot,
  SNAPSHOT_VERSION,
  type FormatSnapshot,
  type SheetSnapshot,
  type SnapshotCell,
  type WorkbookSnapshot,
} from "./snapshot.ts";
export {
  type Cell,
  type CellInput,
  type CellStyle,
  type Computed,
  type ErrorCode,
  type ErrorValue,
  type Filter,
  type FormatRange,
  type NumFmt,
  type NumFmtKind,
  type Sheet,
  type SortSpec,
  type StylePatch,
  type Tags,
  type TagColor,
  type WorkbookState,
  cellValue,
  DEFAULT_COL_WIDTH,
  DEFAULT_COLS,
  DEFAULT_ROWS,
  ERROR_CODES,
  isError,
  isFormula,
  isTags,
  NUM_FMT_KINDS,
  ROW_HEIGHT,
  shownStyle,
  styleAt,
  TAG_COLORS,
  tagColor,
} from "./model.ts";
export {
  colToIndex,
  formatCellAddress,
  formatQualified,
  formatRange,
  indexToCol,
  parseCellAddress,
  parseRange,
  quoteSheetName,
  type Bounds,
  type CellAddr,
  type RangeAddr,
} from "./address.ts";
export { formatComputed, formatNumber, formatValue } from "./format.ts";
export { computeVisibleRows, matchesFilter } from "./filter.ts";
export {
  parseClipboard,
  parseDelimited,
  serializeDelimited,
  sheetToRows,
  toClipboard,
  type Delimiter,
} from "./csv.ts";
export { inputToEditText, parseTypedInput, parseTypedInputFormatted, splitTags } from "./input.ts";
export { opsSchema, opsToolSchema } from "./schema.ts";
export { AGENT_GUIDE } from "./guide.ts";
export { toXLSX, XLSX_TYPE } from "./xlsx.ts";
export {
  diffSnapshots,
  type CellChange,
  type DiffCell,
  type SheetSetting,
  type SnapshotDiff,
} from "./diff.ts";
export type { CellKey } from "../formula/types.ts";
