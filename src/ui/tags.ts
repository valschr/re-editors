// Pure helpers for the tag manager: list the tags of a tab, and build the ops
// that rename or delete a tag in every cell of it. Matching is case-insensitive.

import { formatCellAddress, isTags, type Op, type Sheet, type TagColor } from "../core/index.ts";

export interface TagInfo {
  /** First spelling met on the tab. */
  name: string;
  /** Cells holding the tag. */
  count: number;
}

/** Tags used on a tab with their cell counts, by count (desc) then name. */
export function collectTags(sheet: Sheet): TagInfo[] {
  const map = new Map<string, TagInfo>();
  for (const row of sheet.rows.values())
    for (const cell of row.values()) {
      if (!isTags(cell.input)) continue;
      const seen = new Set<string>();
      for (const t of cell.input.tags) {
        const k = t.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        const e = map.get(k);
        if (e) e.count++;
        else map.set(k, { name: t, count: 1 });
      }
    }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Error text for an invalid tag name, else "". */
export function tagNameError(name: string): string {
  if (!name.trim()) return "Enter a tag name.";
  if (name.includes(",")) return "Tag names cannot contain commas.";
  return "";
}

/**
 * One op per tag cell holding `tag`, mapping its tag list through `fn`; a cell
 * left without tags is emptied (its formatting is kept).
 */
function mapTagCells(sheet: Sheet, tag: string, fn: (tags: string[]) => string[]): Op[] {
  const k = tag.toLowerCase();
  const ops: Op[] = [];
  for (const [r, row] of sheet.rows)
    for (const [c, cell] of row) {
      const v = cell.input;
      if (!isTags(v) || !v.tags.some((t) => t.toLowerCase() === k)) continue;
      // Drop duplicates (case-insensitive), keeping the first.
      const seen = new Set<string>();
      const tags = fn(v.tags).filter((t) => {
        const l = t.toLowerCase();
        return !seen.has(l) && !!seen.add(l);
      });
      ops.push({
        op: "set",
        tab: sheet.name,
        range: formatCellAddress({ row: r, col: c }),
        values: [[tags.length ? { tags } : null]],
      });
    }
  return ops;
}

/**
 * Ops renaming `from` to `to` in every cell of the tab (merging with `to` where
 * a cell already has it). A colour override set for `from` moves to `to`,
 * unless `to` is another tag already on the tab (it keeps its own colour).
 */
export function renameTagOps(sheet: Sheet, from: string, to: string): Op[] {
  const name = to.trim();
  const k = from.toLowerCase();
  const ops = mapTagCells(sheet, from, (tags) =>
    tags.map((t) => (t.toLowerCase() === k ? name : t)),
  );
  const color = sheet.tagColors[from];
  const l = name.toLowerCase();
  const other = l !== k && collectTags(sheet).some((t) => t.name.toLowerCase() === l);
  if (color && !other)
    ops.push({ op: "setTagColor", tab: sheet.name, tag: name, color: color as TagColor });
  return ops;
}

/** Ops removing `tag` from every cell of the tab; cells left without tags are emptied. */
export const deleteTagOps = (sheet: Sheet, tag: string): Op[] =>
  mapTagCells(sheet, tag, (tags) => tags.filter((t) => t.toLowerCase() !== tag.toLowerCase()));
