// Differences between two workbook snapshots: tabs added, removed or renamed,
// cells whose input, style or computed value changed, and sheet settings.

import { colToIndex, formatQualified } from "./address.ts";
import type { Computed, StoredInput, StylePatch } from "./model.ts";
import type { SheetSnapshot, SnapshotCell, WorkbookSnapshot } from "./snapshot.ts";

/** A cell as `diffSnapshots` reports it; null when the cell is empty. */
export interface DiffCell {
  input: StoredInput;
  /** The cell's own style (format ranges are compared as the "formats" setting). */
  style?: StylePatch;
  /** Computed value of a formula cell, when the snapshot holds it. */
  value?: Computed;
}

export interface CellChange {
  /** Tab name in `b` (in `a` for a removed tab's cells, which are not listed). */
  tab: string;
  /** A1 address, e.g. "B4". */
  cell: string;
  /** Qualified address, e.g. "Budget!B4" (ready for `flash`). */
  address: string;
  before: DiffCell | null;
  after: DiffCell | null;
  /** Which parts changed. */
  input: boolean;
  style: boolean;
  value: boolean;
}

/** Sheet settings besides cells. */
export type SheetSetting =
  | "size"
  | "colWidths"
  | "filters"
  | "sort"
  | "tagColors"
  | "frozen"
  | "formats"
  | "position";

export interface SnapshotDiff {
  /** Names (in `b`) of tabs only in `b`. */
  addedTabs: string[];
  /** Names (in `a`) of tabs only in `a`. */
  removedTabs: string[];
  renamedTabs: { from: string; to: string }[];
  /** Changed cells of tabs in both snapshots, by tab (order of `b`) then row and column. */
  cells: CellChange[];
  /** Tabs (names in `b`) whose settings changed, with what changed. */
  settings: { tab: string; changed: SheetSetting[] }[];
  /** True when nothing differs (the active tab is not compared). */
  same: boolean;
}

/** JSON with sorted object keys, so key order never counts as a change. */
function canon(v: unknown): string {
  if (v === undefined) return "";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

function norm(c: SnapshotCell | undefined): DiffCell | null {
  if (c === undefined || c === null || c === "") return null;
  if (typeof c === "object" && "input" in c) {
    if (c.input === "" && !c.style) return null;
    return {
      input: c.input,
      ...(c.style && Object.keys(c.style).length > 0 && { style: c.style }),
      ...(c.value !== undefined && { value: c.value }),
    };
  }
  return { input: c };
}

/** Cells keyed by upper-case address (snapshots may use either case). */
const upper = (cells: Record<string, SnapshotCell> = {}): Record<string, SnapshotCell> =>
  Object.fromEntries(Object.entries(cells).map(([k, v]) => [k.toUpperCase(), v]));

/** Row and column of an A1 key, for sorting. */
function pos(a1: string): [number, number] {
  const m = /^([A-Z]+)(\d+)$/i.exec(a1);
  return m ? [Number(m[2]), colToIndex(m[1]!.toUpperCase())] : [0, 0];
}

function diffSheet(a: SheetSnapshot, b: SheetSnapshot, out: SnapshotDiff): void {
  const ac = upper(a.cells);
  const bc = upper(b.cells);
  const keys = [...new Set([...Object.keys(ac), ...Object.keys(bc)])];
  keys.sort((x, y) => {
    const [rx, cx] = pos(x);
    const [ry, cy] = pos(y);
    return rx - ry || cx - cy;
  });
  for (const k of keys) {
    const before = norm(ac[k]);
    const after = norm(bc[k]);
    const input = canon(before?.input) !== canon(after?.input);
    const style = canon(before?.style) !== canon(after?.style);
    const value = canon(before?.value) !== canon(after?.value);
    if (!input && !style && !value) continue;
    const cell = k.toUpperCase();
    out.cells.push({
      tab: b.name,
      cell,
      address: formatQualified(b.name, { row: pos(cell)[0] - 1, col: pos(cell)[1] }),
      before,
      after,
      input,
      style,
      value,
    });
  }
  const changed: SheetSetting[] = [];
  const diff = (x: unknown, y: unknown) => canon(x) !== canon(y);
  if (diff([a.rowCount, a.colCount], [b.rowCount, b.colCount])) changed.push("size");
  if (diff(a.colWidths ?? {}, b.colWidths ?? {})) changed.push("colWidths");
  if (diff(a.filters ?? [], b.filters ?? [])) changed.push("filters");
  if (diff(a.sort, b.sort)) changed.push("sort");
  if (diff(a.tagColors ?? {}, b.tagColors ?? {})) changed.push("tagColors");
  if (diff([a.frozenRows ?? 0, a.frozenCols ?? 0], [b.frozenRows ?? 0, b.frozenCols ?? 0]))
    changed.push("frozen");
  if (diff(a.formats ?? [], b.formats ?? [])) changed.push("formats");
  if (changed.length) out.settings.push({ tab: b.name, changed });
}

/**
 * Compares two snapshots (e.g. before and after an agent's turn). Tabs are
 * matched by id when both snapshots have ids, else by name. Inserting a row
 * moves the cells below it, so they are reported as changed.
 */
export function diffSnapshots(a: WorkbookSnapshot, b: WorkbookSnapshot): SnapshotDiff {
  const out: SnapshotDiff = {
    addedTabs: [],
    removedTabs: [],
    renamedTabs: [],
    cells: [],
    settings: [],
    same: true,
  };
  const key = (s: SheetSnapshot) => (s.id ? `#${s.id}` : `=${s.name.toLowerCase()}`);
  const byKey = new Map(a.sheets.map((s) => [key(s), s]));
  const aIndex = new Map(a.sheets.map((s, i) => [s, i]));
  const matched = new Set<SheetSnapshot>();
  const pairs: [SheetSnapshot, SheetSnapshot][] = [];
  for (const s of b.sheets) {
    const m = byKey.get(key(s));
    if (m && !matched.has(m)) {
      matched.add(m);
      pairs.push([m, s]);
    } else out.addedTabs.push(s.name);
  }
  for (const s of a.sheets) if (!matched.has(s)) out.removedTabs.push(s.name);
  // Position among the tabs both snapshots share.
  const order = pairs.map(([x]) => aIndex.get(x)!);
  const sorted = [...order].sort((p, q) => p - q);
  pairs.forEach(([x, y], i) => {
    if (x.name !== y.name) out.renamedTabs.push({ from: x.name, to: y.name });
    const before = out.settings.length;
    diffSheet(x, y, out);
    const moved = order[i] !== sorted[i];
    if (moved) {
      if (out.settings.length > before)
        out.settings[out.settings.length - 1]!.changed.push("position");
      else out.settings.push({ tab: y.name, changed: ["position"] });
    }
  });
  out.same =
    !out.addedTabs.length &&
    !out.removedTabs.length &&
    !out.renamedTabs.length &&
    !out.cells.length &&
    !out.settings.length;
  return out;
}
