// Excel (.xlsx) export: SpreadsheetML parts in a ZIP container. Formulas are
// written with their cached values and Excel recalculates on open. Compression
// uses the platform's CompressionStream ("deflate-raw") when present, else the
// files are stored uncompressed.

import { formatCellAddress } from "./address.ts";
import { END_ROW } from "./formats.ts";
import {
  type Cell,
  cellValue,
  DEFAULT_COL_WIDTH,
  isError,
  isFormula,
  isTags,
  type NumFmt,
  type Sheet,
  type WorkbookState,
  type CellStyle,
  shownStyle,
  styleAt,
  type StylePatch,
} from "./model.ts";
import { tokenize } from "../formula/index.ts";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Functions Excel stores with the `_xlfn.` prefix (added after Excel 2007). */
const XLFN = new Set(["CONCAT", "TEXTJOIN", "IFS"]);
/** resheet-only functions: such formulas are exported as their values. */
const LOCAL = new Set(["HASTAG", "COUNTTAG"]);
const EXCEL_ERRORS = new Set(["#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#N/A", "#NUM!"]);

const esc = (s: string) =>
  s
    // oxlint-disable-next-line no-control-regex -- XML 1.0 forbids these characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Formula text as Excel stores it (no "="), or null when Excel has no equivalent. */
export function excelFormula(input: string): string | null {
  let out = "";
  for (const t of tokenize(input.slice(1))) {
    if (t.type === "bad") return null;
    if (t.type !== "func") {
      out += t.text;
      continue;
    }
    const name = t.text.toUpperCase();
    if (LOCAL.has(name)) return null;
    out += name === "AVG" ? "AVERAGE" : XLFN.has(name) ? `_xlfn.${name}` : name;
  }
  return out;
}

/** Excel sheet names: at most 31 characters (tab names allow 100), unique. */
function sheetNames(sheets: readonly Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    const base = s.name.slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++)
      name = `${base.slice(0, 31 - String(n).length - 1)}~${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const CURRENCY_SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥" };

/** Excel number format code for a number format. */
export function excelNumFmt(fmt: NumFmt): string {
  const d = fmt.decimals ?? (fmt.kind === "percent" ? 0 : 2);
  const dec = d > 0 ? `.${"0".repeat(d)}` : "";
  switch (fmt.kind) {
    case "number":
      return `#,##0${dec}`;
    case "percent":
      return `0${dec}%`;
    case "currency": {
      const code = fmt.currency ?? "USD";
      return `"${CURRENCY_SYMBOL[code] ?? `${code} `}"#,##0${dec}`;
    }
    case "date":
      return "yyyy-mm-dd";
    case "datetime":
      return "yyyy-mm-dd hh:mm";
    case "time":
      return "hh:mm";
  }
}

/**
 * Cell formats (cellXfs) in use: font variant (bold/italic/strike bits) plus
 * number format, numbered as they are first met. Index 0 is the default.
 */
class StyleTable {
  /** Format code -> numFmtId (custom ids start at 164). */
  fmts = new Map<string, number>();
  /** "font|numFmtId" -> xf index. */
  xfs = new Map<string, number>([["0|0", 0]]);

  index(s: CellStyle | undefined): number {
    if (!s) return 0;
    const font = (s.bold ? 1 : 0) | (s.italic ? 2 : 0) | (s.strike ? 4 : 0);
    let fmtId = 0;
    if (s.numFmt) {
      const code = excelNumFmt(s.numFmt);
      fmtId = this.fmts.get(code) ?? 164 + this.fmts.size;
      this.fmts.set(code, fmtId);
    }
    const key = `${font}|${fmtId}`;
    let i = this.xfs.get(key);
    if (i === undefined) this.xfs.set(key, (i = this.xfs.size));
    return i;
  }
}

function cellXml(ref: string, cell: Cell | undefined, s: number): string {
  const sa = s ? ` s="${s}"` : "";
  if (!cell) return `<c r="${ref}"${sa}/>`;
  const v = cellValue(cell);
  const f = isFormula(cell.input) ? excelFormula(cell.input as string) : null;
  const fx = f === null ? "" : `<f>${esc(f)}</f>`;
  if (v === null || v === "") return fx ? `<c r="${ref}"${sa}>${fx}</c>` : `<c r="${ref}"${sa}/>`;
  if (typeof v === "number") return `<c r="${ref}"${sa}>${fx}<v>${v}</v></c>`;
  if (typeof v === "boolean") return `<c r="${ref}"${sa} t="b">${fx}<v>${v ? 1 : 0}</v></c>`;
  if (isError(v)) {
    const code = EXCEL_ERRORS.has(v.error) ? v.error : "#VALUE!";
    return `<c r="${ref}"${sa} t="e">${fx}<v>${code}</v></c>`;
  }
  const text = esc(isTags(cell.input) ? cell.input.tags.join(", ") : v);
  return fx
    ? `<c r="${ref}"${sa} t="str">${fx}<v>${text}</v></c>`
    : `<c r="${ref}"${sa} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

/** Column width in Excel characters for a width in pixels. */
const chars = (px: number) => Math.max(0, Math.round(((px - 5) / 7) * 100) / 100);

/**
 * `<col>` entries: widths, and the styles of whole-column format ranges (runs
 * of columns with the same width and style share one entry).
 */
function colsXml(sheet: Sheet, styles: StyleTable): string {
  const whole = sheet.formats.filter((f) => f.r1 === 0 && f.r2 === END_ROW);
  const last = Math.max(
    -1,
    ...Object.keys(sheet.colWidths).map(Number),
    ...whole.map((f) => Math.min(f.c2, sheet.colCount - 1)),
  );
  const out: string[] = [];
  let run: { c1: number; c2: number; w: number | undefined; s: number } | undefined;
  const flush = () => {
    if (!run || (run.w === undefined && !run.s)) return;
    const w = run.w === undefined ? "" : ` width="${chars(run.w)}" customWidth="1"`;
    const st = run.s ? ` style="${run.s}"` : "";
    out.push(`<col min="${run.c1 + 1}" max="${run.c2 + 1}"${w}${st}/>`);
  };
  for (let c = 0; c <= last; c++) {
    const p: StylePatch = {};
    for (const f of whole) if (c >= f.c1 && c <= f.c2) Object.assign(p, f.style);
    const s = styles.index(shownStyle(p));
    const w = sheet.colWidths[c];
    if (run && run.w === w && run.s === s && run.c2 === c - 1) run.c2 = c;
    else {
      flush();
      run = { c1: c, c2: c, w, s };
    }
  }
  flush();
  return out.join("");
}

/**
 * Columns of `row` (inside the used columns) that a format range other than a
 * whole-column one covers: those cells are written even when empty, since
 * `<col>` styles cover whole columns only.
 */
function rangeCols(sheet: Sheet, row: number, usedCols: number): number[] {
  const out = new Set<number>();
  for (const f of sheet.formats) {
    if (row < f.r1 || row > f.r2 || (f.r1 === 0 && f.r2 === END_ROW)) continue;
    for (let c = f.c1; c <= Math.min(f.c2, usedCols - 1); c++) out.add(c);
  }
  return [...out];
}

function sheetXml(sheet: Sheet, active: boolean, styles: StyleTable): string {
  const cols = colsXml(sheet, styles);
  const { frozenRows: fr, frozenCols: fc } = sheet;
  const pane =
    fr || fc
      ? `<pane${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""}` +
        ` topLeftCell="${formatCellAddress({ row: fr, col: fc })}"` +
        ` activePane="${fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight"}" state="frozen"/>`
      : "";
  const rows: string[] = [];
  // Empty cells under format ranges are written within the used area only.
  const ranged = sheet.formats.some((f) => !(f.r1 === 0 && f.r2 === END_ROW));
  let usedRows = 0;
  let usedCols = 0;
  for (const [r, row] of sheet.rows) {
    usedRows = Math.max(usedRows, r + 1);
    for (const c of row.keys()) usedCols = Math.max(usedCols, c + 1);
  }
  const rowIds = ranged
    ? Array.from({ length: usedRows }, (_, i) => i)
    : [...sheet.rows.keys()].sort((a, b) => a - b);
  for (const r of rowIds) {
    const row = sheet.rows.get(r);
    const at = new Set(row?.keys());
    if (ranged) for (const c of rangeCols(sheet, r, usedCols)) at.add(c);
    if (!at.size) continue;
    const cells = [...at]
      .sort((a, b) => a - b)
      .map((c) => {
        const cell = row?.get(c);
        const s = styles.index(styleAt(sheet, r, c, cell));
        return cell || s ? cellXml(formatCellAddress({ row: r, col: c }), cell, s) : "";
      });
    rows.push(`<row r="${r + 1}">${cells.join("")}</row>`);
  }
  return (
    `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">` +
    `<sheetViews><sheetView workbookViewId="0"${active ? ' tabSelected="1"' : ""}${pane ? `>${pane}</sheetView>` : "/>"}</sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15" defaultColWidth="${chars(DEFAULT_COL_WIDTH)}"/>` +
    (cols ? `<cols>${cols}</cols>` : "") +
    `<sheetData>${rows.join("")}</sheetData></worksheet>`
  );
}

function stylesXml(styles: StyleTable): string {
  const fonts = Array.from(
    { length: 8 },
    (_, i) =>
      `<font>${i & 1 ? "<b/>" : ""}${i & 2 ? "<i/>" : ""}${i & 4 ? "<strike/>" : ""}` +
      `<sz val="11"/><name val="Calibri"/><family val="2"/></font>`,
  ).join("");
  const xfs = [...styles.xfs.keys()]
    .map((key) => {
      const [font, fmt] = key.split("|");
      return (
        `<xf numFmtId="${fmt}" fontId="${font}" fillId="0" borderId="0" xfId="0"` +
        `${font !== "0" ? ' applyFont="1"' : ""}${fmt !== "0" ? ' applyNumberFormat="1"' : ""}/>`
      );
    })
    .join("");
  const fmts = [...styles.fmts]
    .map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`)
    .join("");
  return (
    `${HEAD}<styleSheet xmlns="${MAIN}">` +
    (fmts ? `<numFmts count="${styles.fmts.size}">${fmts}</numFmts>` : "") +
    `<fonts count="8">${fonts}</fonts>` +
    `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${styles.xfs.size}">${xfs}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  );
}

/** The parts of the .xlsx package, path -> XML text. */
export function xlsxParts(state: Readonly<WorkbookState>): [string, string][] {
  const sheets = state.sheets;
  const names = sheetNames(sheets);
  const activeIdx = Math.max(
    0,
    sheets.findIndex((s) => s.id === state.activeSheetId),
  );
  const ws = (i: number) => `xl/worksheets/sheet${i + 1}.xml`;
  const ct = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const styles = new StyleTable();
  const sheetParts = sheets.map(
    (s, i) => [ws(i), sheetXml(s, i === activeIdx, styles)] as [string, string],
  );
  return [
    [
      "[Content_Types].xml",
      `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/>` +
        sheets
          .map((_, i) => `<Override PartName="/${ws(i)}" ContentType="${ct}.worksheet+xml"/>`)
          .join("") +
        `</Types>`,
    ],
    [
      "_rels/.rels",
      `${HEAD}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}">` +
        `<bookViews><workbookView activeTab="${activeIdx}"/></bookViews><sheets>` +
        names
          .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join("") +
        `</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `${HEAD}<Relationships xmlns="${PKG}">` +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    ],
    ["xl/styles.xml", stylesXml(styles)],
    ...sheetParts,
  ];
}

// ------------------------------------------------------------------- ZIP

let crcTable: Uint32Array | undefined;
export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([data as BlobPart])
      .stream()
      .pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** A ZIP archive of the files (deflated when the platform supports it). */
export async function zip(files: [string, string][]): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [path, text] of files) {
    const name = enc.encode(path);
    const raw = enc.encode(text);
    const packed = await deflateRaw(raw);
    const data = packed && packed.length < raw.length ? packed : raw;
    const method = data === raw ? 0 : 8;
    const crc = crc32(raw);
    const header = (central: boolean) => {
      const h = new Uint8Array((central ? 46 : 30) + name.length);
      const d = new DataView(h.buffer);
      let p = 0;
      const u32 = (v: number) => (d.setUint32(p, v, true), (p += 4));
      const u16 = (v: number) => (d.setUint16(p, v, true), (p += 2));
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); // version needed
      u16(0x0800); // UTF-8 names
      u16(method);
      u16(0); // time
      u16(0x21); // date: 1980-01-01
      u32(crc);
      u32(data.length);
      u32(raw.length);
      u16(name.length);
      u16(0); // extra
      if (central) {
        u16(0); // comment
        u16(0); // disk
        u16(0); // internal attrs
        u32(0); // external attrs
        u32(offset);
      }
      h.set(name, p);
      return h;
    };
    central.push(header(true));
    const local = header(false);
    chunks.push(local, data);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, files.length, true);
  d.setUint16(10, files.length, true);
  d.setUint32(12, cdSize, true);
  d.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/**
 * The workbook as an Excel .xlsx file. Every tab becomes a worksheet with its
 * values, formulas (recalculated by Excel on open), bold/italic/strikethrough
 * and column widths. Tag cells become comma-separated text; formulas using
 * HASTAG or COUNTTAG are exported as their values. Filters and sort are view
 * state and are not exported.
 */
export function toXLSX(state: Readonly<WorkbookState>): Promise<Uint8Array> {
  return zip(xlsxParts(state));
}

/** MIME type of .xlsx files. */
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
