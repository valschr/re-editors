// View-only filter and sort: computes the visible row index of a sheet.
// Row 0 is the header: always first, never filtered or sorted.

import { formatComputed } from "./format.ts";
import {
  type Cell,
  type Computed,
  type Filter,
  type Scalar,
  type Sheet,
  cellValue,
  isTags,
} from "./model.ts";

function equalsOne(v: Computed, want: Scalar): boolean {
  if (typeof want === "number") return v === want;
  if (typeof want === "boolean") return v === want;
  return formatComputed(v).toLowerCase() === want.toLowerCase();
}

/** True when a cell passes a filter. Empty cells fail every filter. */
export function matchesFilter(cell: Cell | undefined, filter: Filter): boolean {
  if (!cell) return false;
  const v = cellValue(cell);
  if (v === null || v === "") return false;
  const want = filter.value;
  switch (filter.kind) {
    case "equals":
      return !Array.isArray(want) && equalsOne(v, want);
    case "in":
      return Array.isArray(want) && want.some((w) => equalsOne(v, w));
    case "contains":
      return (
        typeof want !== "object" &&
        formatComputed(v).toLowerCase().includes(String(want).toLowerCase())
      );
    case "gt":
      return typeof v === "number" && typeof want === "number" && v > want;
    case "lt":
      return typeof v === "number" && typeof want === "number" && v < want;
    case "hasTag": {
      if (!isTags(cell.input) || typeof want !== "string") return false;
      const t = want.toLowerCase();
      return cell.input.tags.some((x) => x.toLowerCase() === t);
    }
  }
  return false;
}

// Sort ranks: numbers < text < booleans < blanks/errors.
const NUM = 0;
const TEXT = 1;
const BOOL = 2;
const BLANK = 3;

/**
 * 0-based stored row indices in display order, header (row 0) first.
 * Returns null when the sheet has no filters and no sort.
 */
export function computeVisibleRows(sheet: Sheet): number[] | null {
  const { filters, sort, rows } = sheet;
  if (filters.length === 0 && !sort) return null;
  const n = sheet.rowCount;
  const out: number[] = [0];
  for (let r = 1; r < n; r++) {
    if (filters.length > 0) {
      const row = rows.get(r);
      if (!row) continue;
      let ok = true;
      for (const f of filters) {
        if (!matchesFilter(row.get(f.col), f)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }
    out.push(r);
  }
  if (!sort) return out;

  // Precompute keys indexed by stored row, then sort the body indices.
  const rank = new Uint8Array(n);
  const num = new Float64Array(n);
  const str: string[] = [];
  for (let i = 1; i < out.length; i++) {
    const r = out[i]!;
    const v = cellValue(rows.get(r)?.get(sort.col));
    if (typeof v === "number") {
      rank[r] = NUM;
      num[r] = v;
    } else if (typeof v === "boolean") {
      rank[r] = BOOL;
      num[r] = v ? 1 : 0;
    } else if (typeof v === "string" && v !== "") {
      rank[r] = TEXT;
      str[r] = v.toLowerCase();
    } else rank[r] = BLANK; // blank or error
  }
  const sign = sort.dir === "desc" ? -1 : 1;
  const body = out.slice(1);
  body.sort((a, b) => {
    const ra = rank[a]!;
    const rb = rank[b]!;
    if (ra !== rb) {
      if (ra === BLANK) return 1;
      if (rb === BLANK) return -1;
      return (ra - rb) * sign;
    }
    let c = 0;
    if (ra === TEXT) {
      const sa = str[a]!;
      const sb = str[b]!;
      c = sa < sb ? -1 : sa > sb ? 1 : 0;
    } else if (ra !== BLANK) c = num[a]! - num[b]!;
    return c === 0 ? a - b : c * sign;
  });
  out.length = 1;
  for (const r of body) out.push(r);
  return out;
}
