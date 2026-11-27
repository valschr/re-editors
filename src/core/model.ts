// Workbook, sheet and cell types, plus small storage helpers.
// Shared contract between core/, formula/ and ui/. Change with care.

export type ErrorCode = "#DIV/0!" | "#VALUE!" | "#REF!" | "#NAME?" | "#N/A" | "#NUM!" | "#CYCLE!";

export const ERROR_CODES: readonly ErrorCode[] = [
  "#DIV/0!",
  "#VALUE!",
  "#REF!",
  "#NAME?",
  "#N/A",
  "#NUM!",
  "#CYCLE!",
];

export interface ErrorValue {
  error: ErrorCode;
  /** Human-readable cause, e.g. parse failures ("unknown function FOO"). */
  message?: string;
}

export interface Tags {
  tags: string[];
}

/**
 * What was entered. Strings starting with "=" are formulas. A leading
 * apostrophe forces text and is kept in `input` ("'=x" displays as "=x").
 */
export type CellInput = string | number | boolean | null | Tags;

/** A stored input; null means "no cell". */
export type StoredInput = Exclude<CellInput, null>;

export type NumFmtKind = "number" | "percent" | "currency" | "date" | "datetime" | "time";

export const NUM_FMT_KINDS: readonly NumFmtKind[] = [
  "number",
  "percent",
  "currency",
  "date",
  "datetime",
  "time",
];

/** A number format. Absent means "general". */
export interface NumFmt {
  kind: NumFmtKind;
  /** 0–10; default per kind: number 2, percent 0, currency 2 */
  decimals?: number;
  /** ISO 4217 code for currency, default "USD" */
  currency?: string;
}

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  numFmt?: NumFmt;
}

/** A computed value. null is a blank. */
export type Computed = string | number | boolean | null | ErrorValue;

export interface Cell {
  input: StoredInput;
  /** Cached result, only for formula cells (set by the formula engine). */
  value?: Computed;
  style?: CellStyle;
}

export type FilterKind = "equals" | "contains" | "gt" | "lt" | "hasTag" | "in";
export type Scalar = string | number | boolean;

export interface Filter {
  /** 0-based column. */
  col: number;
  kind: FilterKind;
  /** Scalar for equals/contains/gt/lt/hasTag; array for in. */
  value: Scalar | Scalar[];
}

export interface SortSpec {
  /** 0-based column. */
  col: number;
  dir: "asc" | "desc";
}

export interface Sheet {
  /** Stable id; survives rename. */
  id: string;
  /** Unique (case-insensitive), shown on the tab. */
  name: string;
  /** 0-based row -> 0-based col -> cell. Only cells with content or style. */
  rows: Map<number, Map<number, Cell>>;
  rowCount: number;
  colCount: number;
  /** 0-based column -> width in px. */
  colWidths: Record<number, number>;
  filters: Filter[];
  sort?: SortSpec;
  /** Tag name -> palette key. */
  tagColors: Record<string, string>;
  /** Rows frozen at the top (0 = none). */
  frozenRows: number;
  /** Columns frozen at the left (0 = none). */
  frozenCols: number;
}

export interface WorkbookState {
  sheets: Sheet[];
  activeSheetId: string;
}

export const DEFAULT_ROWS = 1000;
export const DEFAULT_COLS = 26;
export const DEFAULT_COL_WIDTH = 120;
export const ROW_HEIGHT = 28;

/** Tag palette keys; colours are defined in ui/styles.css. */
export const TAG_COLORS = [
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export function createSheet(id: string, name: string): Sheet {
  return {
    id,
    name,
    rows: new Map(),
    rowCount: DEFAULT_ROWS,
    colCount: DEFAULT_COLS,
    colWidths: {},
    filters: [],
    tagColors: {},
    frozenRows: 0,
    frozenCols: 0,
  };
}

/** A copy of a style that shares no objects with the original. */
export function copyStyle(style: CellStyle): CellStyle {
  return style.numFmt ? { ...style, numFmt: { ...style.numFmt } } : { ...style };
}

export function getCell(sheet: Sheet, row: number, col: number): Cell | undefined {
  return sheet.rows.get(row)?.get(col);
}

/** Stores or deletes (cell undefined) a cell. Does not record history. */
export function putCell(sheet: Sheet, row: number, col: number, cell: Cell | undefined): void {
  let r = sheet.rows.get(row);
  if (!cell) {
    if (!r) return;
    r.delete(col);
    if (r.size === 0) sheet.rows.delete(row);
    return;
  }
  if (!r) {
    r = new Map();
    sheet.rows.set(row, r);
  }
  r.set(col, cell);
}

export function isTags(input: unknown): input is Tags {
  return typeof input === "object" && input !== null && Array.isArray((input as Tags).tags);
}

/** True for "=…" strings. Not a type guard: a non-formula string is still a string. */
export function isFormula(input: CellInput | undefined): boolean {
  return typeof input === "string" && input.startsWith("=") && input.length > 1;
}

export function isError(value: unknown): value is ErrorValue {
  return typeof value === "object" && value !== null && "error" in value;
}

/**
 * The value a cell contributes to formulas, filters and display.
 * Formula cells return their cached value; tag cells return their tags
 * joined with ", "; apostrophe-forced text drops the apostrophe.
 */
export function cellValue(cell: Cell | undefined): Computed {
  if (!cell) return null;
  const input = cell.input;
  if (isFormula(input)) return cell.value ?? null;
  if (input === "") return null; // style-only cell
  if (typeof input === "string") return input.startsWith("'") ? input.slice(1) : input;
  if (isTags(input)) return input.tags.join(", ");
  return input;
}

export function findSheet(state: WorkbookState, nameOrId: string): Sheet | undefined {
  const lower = nameOrId.toLowerCase();
  return (
    state.sheets.find((s) => s.id === nameOrId) ??
    state.sheets.find((s) => s.name.toLowerCase() === lower)
  );
}

/** Stable palette colour for a tag: explicit override, else hash of the name. */
export function tagColor(sheet: Sheet | undefined, tag: string): TagColor {
  const set = sheet?.tagColors[tag];
  if (set && (TAG_COLORS as readonly string[]).includes(set)) return set as TagColor;
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) | 0;
  return TAG_COLORS[Math.abs(h) % TAG_COLORS.length]!;
}
