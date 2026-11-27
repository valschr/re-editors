// Test helpers (not exported from the package).

import { parseCellAddress } from "../core/address.ts";
import {
  type CellInput,
  createSheet,
  getCell,
  putCell,
  type Sheet,
  type WorkbookState,
} from "../core/model.ts";
import type { CellKey } from "./types.ts";

export type SheetSpec = Record<string, CellInput>;

/** Builds a workbook: { Sheet1: { A1: 1, B1: "=A1*2" } }. Sheet ids are "s1", "s2", ... */
export function book(spec: Record<string, SheetSpec>): WorkbookState {
  const sheets = Object.entries(spec).map(([name, cells], i) => {
    const sheet = createSheet(`s${i + 1}`, name);
    for (const [a1, input] of Object.entries(cells)) set(sheet, a1, input);
    return sheet;
  });
  return { sheets, activeSheetId: sheets[0]!.id };
}

export function set(sheet: Sheet, a1: string, input: CellInput): CellKey {
  const { row, col } = parseCellAddress(a1)!;
  putCell(sheet, row, col, input === null ? undefined : { input });
  return { sheetId: sheet.id, row, col };
}

export function value(sheet: Sheet, a1: string) {
  const { row, col } = parseCellAddress(a1)!;
  const cell = getCell(sheet, row, col);
  return cell && typeof cell.input === "string" && cell.input.startsWith("=")
    ? cell.value
    : cell?.input;
}
