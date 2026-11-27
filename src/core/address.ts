// A1 addressing: parse and format cells, ranges and sheet-qualified ranges.
// Internally rows and columns are 0-based; A1 text is 1-based.

/** Excel limits. */
export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

export interface CellAddr {
  /** 0-based row. */
  row: number;
  /** 0-based column. */
  col: number;
}

export interface RangeAddr {
  /** Sheet name as written (unquoted), when the text carried one. */
  sheet?: string;
  start: CellAddr;
  end: CellAddr;
  /** `A:C` style: all rows of the columns. start.row/end.row are 0 and MAX_ROWS - 1. */
  wholeCols?: boolean;
  /** `2:5` style: all columns of the rows. start.col/end.col are 0 and MAX_COLS - 1. */
  wholeRows?: boolean;
}

/** Inclusive 0-based bounds. */
export interface Bounds {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** "A" -> 0, "Z" -> 25, "AA" -> 26. Returns -1 for invalid input. */
export function colToIndex(letters: string): number {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return -1;
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1 < MAX_COLS ? n - 1 : -1;
}

/** 0 -> "A", 26 -> "AA". */
export function indexToCol(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const CELL_RE = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/;

/** "B2" or "$B$2" -> { row: 1, col: 1 }. Returns null when invalid or out of bounds. */
export function parseCellAddress(text: string): CellAddr | null {
  const m = CELL_RE.exec(text.trim());
  if (!m) return null;
  const col = colToIndex(m[1]!);
  const row = Number(m[2]) - 1;
  if (col < 0 || row < 0 || row >= MAX_ROWS) return null;
  return { row, col };
}

export function formatCellAddress(addr: CellAddr): string {
  return `${indexToCol(addr.col)}${addr.row + 1}`;
}

/** Splits "Sheet!A1" / "'My Sheet'!A1" into sheet and rest. */
export function splitSheet(text: string): { sheet?: string; ref: string } | null {
  const t = text.trim();
  if (t.startsWith("'")) {
    let i = 1;
    let name = "";
    while (i < t.length) {
      const ch = t[i]!;
      if (ch === "'") {
        if (t[i + 1] === "'") {
          name += "'";
          i += 2;
          continue;
        }
        break;
      }
      name += ch;
      i++;
    }
    if (t[i] !== "'" || t[i + 1] !== "!" || name === "") return null;
    return { sheet: name, ref: t.slice(i + 2) };
  }
  const bang = t.lastIndexOf("!");
  if (bang === -1) return { ref: t };
  const sheet = t.slice(0, bang);
  if (sheet === "") return null;
  return { sheet, ref: t.slice(bang + 1) };
}

/**
 * Parses "B2", "A1:C10", "A:C", "2:5", with an optional sheet prefix
 * ("Budget!A1:B2", "'My Sheet'!A1"). Endpoints are normalized so start <= end.
 */
export function parseRange(text: string): RangeAddr | null {
  const split = splitSheet(text);
  if (!split) return null;
  const { sheet, ref } = split;
  const parts = ref.split(":");
  if (parts.length > 2) return null;
  const base = sheet === undefined ? {} : { sheet };

  if (parts.length === 1) {
    const a = parseCellAddress(parts[0]!);
    return a ? { ...base, start: a, end: { ...a } } : null;
  }
  const [p1, p2] = parts as [string, string];

  const colOnly = /^\$?([A-Za-z]{1,3})$/;
  const rowOnly = /^\$?(\d{1,7})$/;
  const c1 = colOnly.exec(p1);
  const c2 = colOnly.exec(p2);
  if (c1 && c2) {
    const a = colToIndex(c1[1]!);
    const b = colToIndex(c2[1]!);
    if (a < 0 || b < 0) return null;
    return {
      ...base,
      start: { row: 0, col: Math.min(a, b) },
      end: { row: MAX_ROWS - 1, col: Math.max(a, b) },
      wholeCols: true,
    };
  }
  const r1 = rowOnly.exec(p1);
  const r2 = rowOnly.exec(p2);
  if (r1 && r2) {
    const a = Number(r1[1]) - 1;
    const b = Number(r2[1]) - 1;
    if (a < 0 || b < 0 || a >= MAX_ROWS || b >= MAX_ROWS) return null;
    return {
      ...base,
      start: { row: Math.min(a, b), col: 0 },
      end: { row: Math.max(a, b), col: MAX_COLS - 1 },
      wholeRows: true,
    };
  }
  const a = parseCellAddress(p1);
  const b = parseCellAddress(p2);
  if (!a || !b) return null;
  return {
    ...base,
    start: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
    end: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
  };
}

/** True when a sheet name must be quoted in a reference. */
export function needsQuotes(name: string): boolean {
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) return true;
  // Names that look like cell references or booleans would be ambiguous.
  return CELL_RE.test(name) || /^(TRUE|FALSE)$/i.test(name) || /^[A-Za-z]{1,3}\d+$/.test(name);
}

export function quoteSheetName(name: string): string {
  return needsQuotes(name) ? `'${name.replaceAll("'", "''")}'` : name;
}

/** Formats a range; single cells format as "B2". Includes the sheet when given. */
export function formatRange(range: RangeAddr, sheet: string | undefined = range.sheet): string {
  let body: string;
  if (range.wholeCols) body = `${indexToCol(range.start.col)}:${indexToCol(range.end.col)}`;
  else if (range.wholeRows) body = `${range.start.row + 1}:${range.end.row + 1}`;
  else if (range.start.row === range.end.row && range.start.col === range.end.col)
    body = formatCellAddress(range.start);
  else body = `${formatCellAddress(range.start)}:${formatCellAddress(range.end)}`;
  return sheet === undefined ? body : `${quoteSheetName(sheet)}!${body}`;
}

/** Formats a cell with its sheet, e.g. "Budget!B4" or "'My Sheet'!A1". */
export function formatQualified(sheet: string, addr: CellAddr): string {
  return `${quoteSheetName(sheet)}!${formatCellAddress(addr)}`;
}

/** Clamps a range to a sheet's size. Whole-column/row ranges cover the used size. */
export function toBounds(range: RangeAddr, rowCount: number, colCount: number): Bounds {
  return {
    r1: range.start.row,
    c1: range.start.col,
    r2: range.wholeCols ? Math.max(rowCount - 1, range.start.row) : range.end.row,
    c2: range.wholeRows ? Math.max(colCount - 1, range.start.col) : range.end.col,
  };
}
