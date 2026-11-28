// JSON snapshot of a workbook (see DESIGN.md "Snapshot"): maps become plain
// objects keyed by A1 address / column letter, filters use the op shape.

import {
  colToIndex,
  formatRange,
  indexToCol,
  MAX_COLS,
  MAX_ROWS,
  parseCellAddress,
  parseRange,
} from "./address.ts";
import { END_COL, END_ROW, formatBounds } from "./formats.ts";
import { splitTags } from "./input.ts";
import {
  type Cell,
  copyStyle,
  type FormatRange,
  type Computed,
  createSheet,
  isFormula,
  type Sheet,
  type StoredInput,
  type StylePatch,
  TAG_COLORS,
  type WorkbookState,
} from "./model.ts";
import {
  cellInputProblem,
  type FilterSpec,
  filterFromSpec,
  filterToSpec,
  MAX_FROZEN_COLS,
  MAX_FROZEN_ROWS,
  numFmtProblem,
  validateOps,
} from "./ops.ts";

export const SNAPSHOT_VERSION = 1;

/** A cell: its plain input, or an object when it has a style or a formula. */
export type SnapshotCell =
  | StoredInput
  | { input: StoredInput; style?: StylePatch; value?: Computed };

/**
 * A format range: `range` is "A1:C10", whole columns "A:C" or whole rows "1:3".
 * Its style can turn flags off (false) and reset the number format (null)
 * where an earlier range set them.
 */
export interface FormatSnapshot {
  range: string;
  style: StylePatch;
}

export interface SheetSnapshot {
  id?: string;
  name: string;
  rowCount?: number;
  colCount?: number;
  /** A1 address -> cell. */
  cells?: Record<string, SnapshotCell>;
  /** Column letter -> width in px. */
  colWidths?: Record<string, number>;
  filters?: FilterSpec[];
  sort?: { column: string; dir: "asc" | "desc" };
  tagColors?: Record<string, string>;
  /** Frozen rows at the top; written only when > 0. */
  frozenRows?: number;
  /** Frozen columns at the left; written only when > 0. */
  frozenCols?: number;
  /** Format ranges, oldest first (later ones win; a cell's own style wins over all). */
  formats?: FormatSnapshot[];
}

export interface WorkbookSnapshot {
  version: 1;
  /** Name of the active tab. */
  activeTab?: string;
  sheets: SheetSnapshot[];
}

export function toSnapshot(state: WorkbookState): WorkbookSnapshot {
  const active = state.sheets.find((s) => s.id === state.activeSheetId) ?? state.sheets[0];
  return {
    version: 1,
    ...(active && { activeTab: active.name }),
    sheets: state.sheets.map(sheetToSnapshot),
  };
}

/** Numeric keys of a map in ascending order (cheaper than sorting entries). */
const sortedKeys = (m: Map<number, unknown>): number[] =>
  Array.from(m.keys()).sort((a, b) => a - b);

/** Column letters by 0-based index, grown on demand (shared by all snapshots). */
const colLetters: string[] = [];
const colLetter = (col: number): string => {
  for (let c = colLetters.length; c <= col; c++) colLetters.push(indexToCol(c));
  return colLetters[col]!;
};

function sheetToSnapshot(sheet: Sheet): SheetSnapshot {
  const cells: Record<string, SnapshotCell> = {};
  for (const row of sortedKeys(sheet.rows)) {
    const cols = sheet.rows.get(row)!;
    const rowLabel = String(row + 1);
    for (const col of sortedKeys(cols)) {
      const cell = cols.get(col)!;
      const formula = isFormula(cell.input);
      cells[colLetter(col) + rowLabel] =
        cell.style || formula
          ? {
              input: cell.input,
              ...(cell.style && { style: copyStyle(cell.style) }),
              ...(formula && cell.value !== undefined && { value: cell.value }),
            }
          : cell.input;
    }
  }
  const colWidths: Record<string, number> = {};
  for (const [c, w] of Object.entries(sheet.colWidths)) colWidths[indexToCol(Number(c))] = w;
  return {
    id: sheet.id,
    name: sheet.name,
    rowCount: sheet.rowCount,
    colCount: sheet.colCount,
    cells,
    colWidths,
    filters: sheet.filters.map(filterToSpec),
    ...(sheet.sort && { sort: { column: indexToCol(sheet.sort.col), dir: sheet.sort.dir } }),
    tagColors: { ...sheet.tagColors },
    ...(sheet.frozenRows > 0 && { frozenRows: sheet.frozenRows }),
    ...(sheet.frozenCols > 0 && { frozenCols: sheet.frozenCols }),
    ...(sheet.formats.length > 0 && { formats: sheet.formats.map(formatToSnapshot) }),
  };
}

function formatToSnapshot(f: FormatRange): FormatSnapshot {
  const wholeCols = f.r1 === 0 && f.r2 === END_ROW;
  const wholeRows = !wholeCols && f.c1 === 0 && f.c2 === END_COL;
  return {
    range: formatRange({
      start: { row: f.r1, col: f.c1 },
      end: { row: f.r2, col: f.c2 },
      ...(wholeCols && { wholeCols }),
      ...(wholeRows && { wholeRows }),
    }),
    style: copyStyle(f.style),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Builds workbook state from a snapshot (object or JSON text). Throws a descriptive Error when invalid. */
export function fromSnapshot(json: unknown): WorkbookState {
  let snap = json;
  if (typeof snap === "string") {
    try {
      snap = JSON.parse(snap);
    } catch (e) {
      throw new Error(`invalid snapshot: not valid JSON (${(e as Error).message})`);
    }
  }
  const fail = (path: string, msg: string): never => {
    throw new Error(`invalid snapshot: ${path} ${msg}`);
  };
  if (!isObj(snap)) return fail("", 'must be an object like {"version": 1, "sheets": [...]}');
  if (snap.version !== 1) fail("version", `must be 1, got ${JSON.stringify(snap.version)}`);
  if (!Array.isArray(snap.sheets) || snap.sheets.length === 0)
    fail(
      "sheets",
      'must be a non-empty array of sheets like {"name": "Sheet1", "cells": {"A1": "Item"}}',
    );
  const sheets: Sheet[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  let nextId = 1;
  (snap.sheets as unknown[]).forEach((raw, i) => {
    const p = `sheets[${i}]`;
    if (!isObj(raw)) return fail(p, "must be an object");
    const name = raw.name;
    if (typeof name !== "string" || !name.trim())
      return fail(`${p}.name`, "must be a non-empty string");
    if (names.has(name.toLowerCase()))
      fail(`${p}.name`, `"${name}" is used twice (names are case-insensitive)`);
    names.add(name.toLowerCase());
    let id = raw.id;
    if (id !== undefined && (typeof id !== "string" || !id || ids.has(id)))
      fail(`${p}.id`, "must be a unique non-empty string");
    while (id === undefined || ids.has(id as string)) id = `s${nextId++}`;
    ids.add(id as string);
    sheets.push(readSheet(raw, id as string, name, p, fail));
  });
  let active = sheets[0]!;
  if (snap.activeTab !== undefined) {
    if (typeof snap.activeTab !== "string") fail("activeTab", "must be a tab name");
    const lower = (snap.activeTab as string).toLowerCase();
    const found = sheets.find((s) => s.name.toLowerCase() === lower);
    if (!found)
      fail(
        "activeTab",
        `"${snap.activeTab as string}" is not a tab. Tabs: ${sheets.map((s) => s.name).join(", ")}`,
      );
    active = found!;
  }
  return { sheets, activeSheetId: active.id };
}

function readSheet(
  raw: Record<string, unknown>,
  id: string,
  name: string,
  p: string,
  fail: (path: string, msg: string) => never,
): Sheet {
  const sheet = createSheet(id, name);
  const size = (key: "rowCount" | "colCount", max: number) => {
    const v = raw[key];
    if (v === undefined) return;
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > max)
      fail(`${p}.${key}`, `must be a whole number from 1 to ${max}`);
    sheet[key] = v as number;
  };
  size("rowCount", MAX_ROWS);
  size("colCount", MAX_COLS);

  const obj = (key: string): Record<string, unknown> => {
    const v = raw[key] ?? {};
    if (!isObj(v)) fail(`${p}.${key}`, "must be an object");
    return v as Record<string, unknown>;
  };
  for (const [addr, v] of Object.entries(obj("cells"))) {
    const at = `${p}.cells["${addr}"]`;
    const pos = parseCellAddress(addr);
    if (!pos || addr.includes("$")) fail(at, 'key must be a cell address like "B2"');
    let cell: Cell;
    if (isObj(v) && "input" in v) {
      for (const k of Object.keys(v))
        if (k !== "input" && k !== "style" && k !== "value")
          fail(at, `has unknown field "${k}"; fields: input, style, value`);
      cell = { input: input(v.input, at) };
      if (v.style !== undefined) {
        const style = readStyle(v.style, `${at}.style`, fail);
        if (Object.keys(style).length) cell.style = style;
      }
    } else cell = { input: input(v, at) };
    let row = sheet.rows.get(pos!.row);
    if (!row) sheet.rows.set(pos!.row, (row = new Map()));
    row.set(pos!.col, cell);
    sheet.rowCount = Math.max(sheet.rowCount, pos!.row + 1);
    sheet.colCount = Math.max(sheet.colCount, pos!.col + 1);
  }

  for (const [letter, w] of Object.entries(obj("colWidths"))) {
    const c = colToIndex(letter);
    if (c < 0) fail(`${p}.colWidths`, `key "${letter}" must be a column letter like "C"`);
    if (typeof w !== "number" || !(w >= 1 && w <= 5000))
      fail(`${p}.colWidths.${letter}`, "must be a width in pixels (1-5000)");
    sheet.colWidths[c] = Math.round(w as number);
  }

  const filters = raw.filters ?? [];
  if (!Array.isArray(filters))
    fail(`${p}.filters`, 'must be an array like [{"column": "C", "hasTag": "open"}]');
  (filters as unknown[]).forEach((f, i) => {
    const err = validateOps([{ ...(isObj(f) ? f : { invalid: f }), op: "filter" }])[0];
    if (err) fail(`${p}.filters[${i}]`, err.message.replace(/^ops\[0\]: filter/, "filter"));
    const spec = f as FilterSpec;
    const col = colToIndex(spec.column.trim());
    sheet.filters = sheet.filters.filter((x) => x.col !== col).concat(filterFromSpec(col, spec));
  });

  if (raw.sort !== undefined) {
    const s = raw.sort;
    const col = isObj(s) && typeof s.column === "string" ? colToIndex(s.column.trim()) : -1;
    if (!isObj(s) || col < 0 || (s.dir !== "asc" && s.dir !== "desc"))
      fail(`${p}.sort`, 'must be like {"column": "B", "dir": "asc"}');
    sheet.sort = { col, dir: (s as { dir: "asc" | "desc" }).dir };
  }

  for (const [tag, color] of Object.entries(obj("tagColors"))) {
    if (!(TAG_COLORS as readonly unknown[]).includes(color))
      fail(`${p}.tagColors["${tag}"]`, `must be a palette key: ${TAG_COLORS.join(", ")}`);
    sheet.tagColors[tag] = color as string;
  }

  const formats = raw.formats ?? [];
  if (!Array.isArray(formats))
    fail(`${p}.formats`, 'must be an array like [{"range": "A:A", "style": {"bold": true}}]');
  (formats as unknown[]).forEach((f, i) => {
    const at = `${p}.formats[${i}]`;
    if (
      !isObj(f) ||
      typeof f.range !== "string" ||
      Object.keys(f).some((k) => k !== "range" && k !== "style")
    )
      fail(at, 'must be like {"range": "A1:C10", "style": {"bold": true}}');
    const r = parseRange((f as { range: string }).range);
    if (!r || r.sheet !== undefined)
      fail(`${at}.range`, 'must be a range like "A1:C10", "A:C" or "1:3" (no tab name)');
    const style = readStyle((f as { style?: unknown }).style ?? {}, `${at}.style`, fail);
    if (Object.keys(style).length) sheet.formats.push({ ...formatBounds(r!), style });
  });

  const frozen = (key: "frozenRows" | "frozenCols", max: number, size: number) => {
    const v = raw[key];
    if (v === undefined) return;
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > max)
      fail(`${p}.${key}`, `must be a whole number from 0 to ${max}`);
    sheet[key] = Math.min(v as number, size);
  };
  frozen("frozenRows", MAX_FROZEN_ROWS, sheet.rowCount);
  frozen("frozenCols", MAX_FROZEN_COLS, sheet.colCount);
  return sheet;
}

/** A style patch: boolean flags (false turns off a range's flag) and numFmt (null resets it). */
function readStyle(v: unknown, at: string, fail: (path: string, msg: string) => never): StylePatch {
  if (
    !isObj(v) ||
    !Object.entries(v).every(
      ([k, f]) =>
        k === "numFmt" || (["bold", "italic", "strike"].includes(k) && typeof f === "boolean"),
    )
  )
    fail(at, "must be an object with optional boolean bold, italic, strike and numFmt");
  const { numFmt, ...flags } = v as StylePatch;
  const style: StylePatch = { ...flags };
  if (numFmt === null) style.numFmt = null;
  else if (numFmt !== undefined) {
    const problem = numFmtProblem(numFmt);
    if (problem) fail(`${at}.numFmt`, problem);
    style.numFmt = { ...numFmt };
  }
  return style;
}

function input(v: unknown, at: string): StoredInput {
  // Tags: split names containing commas, trim, dedupe case-insensitively.
  if (isObj(v) && Array.isArray(v.tags) && v.tags.every((t) => typeof t === "string"))
    v = { ...v, tags: splitTags(v.tags.join(",")) };
  const problem = v === null ? "null is not stored; leave the cell out" : cellInputProblem(v);
  if (problem) throw new Error(`invalid snapshot: ${at} ${problem}, got ${JSON.stringify(v)}`);
  return v as StoredInput;
}
