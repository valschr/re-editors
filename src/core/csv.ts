// CSV and TSV: RFC 4180 parse and serialize, sheet export, clipboard text.

import { formatComputed } from "./format.ts";
import { inputToEditText } from "./input.ts";
import { type Sheet, cellValue } from "./model.ts";

export type Delimiter = "," | "\t";

/**
 * Parses delimited text into rows of fields. Handles quoted fields, `""`
 * escapes, delimiters and line breaks inside quotes, CR/LF/CRLF, a BOM and
 * one trailing line break. `auto` picks tab when the first line has a tab
 * and no comma.
 */
export function parseDelimited(text: string, delimiter: Delimiter | "auto" = "auto"): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text === "") return [];
  let d: string = delimiter;
  if (d === "auto") {
    const first = text.slice(0, text.search(/[\r\n]|$/));
    d = first.includes("\t") && !first.includes(",") ? "\t" : ",";
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (ch === '"' && field === "") {
      // Quoted field: read to the closing quote.
      i++;
      let start = i;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q === -1) {
          field += text.slice(start);
          i = n;
          break;
        }
        field += text.slice(start, q);
        if (text[q + 1] === '"') {
          field += '"';
          i = start = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
      continue;
    }
    if (ch === d) {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  // A final line break ends the last row; no trailing empty row.
  const last = text[n - 1];
  if (!(row.length === 0 && field === "" && (last === "\n" || last === "\r"))) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Serializes rows, quoting fields that contain the delimiter, a quote, CR or LF. */
export function serializeDelimited(rows: string[][], delimiter: Delimiter): string {
  const needs = delimiter === "," ? /[",\r\n]/ : /["\t\r\n]/;
  return rows
    .map((r) => r.map((f) => (needs.test(f) ? `"${f.replaceAll('"', '""')}"` : f)).join(delimiter))
    .join("\n");
}

/**
 * The sheet as text rows: computed values (or raw inputs with `formulas`),
 * trailing empty rows and columns trimmed.
 */
export function sheetToRows(sheet: Sheet, opts?: { formulas?: boolean }): string[][] {
  let maxRow = -1;
  let maxCol = -1;
  const text = new Map<number, Map<number, string>>();
  for (const [r, row] of sheet.rows) {
    for (const [c, cell] of row) {
      const t = opts?.formulas ? inputToEditText(cell.input) : formatComputed(cellValue(cell));
      if (t === "") continue;
      let tr = text.get(r);
      if (!tr) text.set(r, (tr = new Map()));
      tr.set(c, t);
      if (r > maxRow) maxRow = r;
      if (c > maxCol) maxCol = c;
    }
  }
  const out: string[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const tr = text.get(r);
    const line: string[] = [];
    for (let c = 0; c <= maxCol; c++) line.push(tr?.get(c) ?? "");
    out.push(line);
  }
  return out;
}

/** Parses clipboard text (TSV as written by Excel and Sheets); CRLF/CR inside cells become LF. */
export function parseClipboard(text: string): string[][] {
  return parseDelimited(text, "\t").map((r) => r.map((f) => f.replace(/\r\n?/g, "\n")));
}

/** Rows as TSV for the clipboard. */
export function toClipboard(rows: string[][]): string {
  return serializeDelimited(rows, "\t");
}
