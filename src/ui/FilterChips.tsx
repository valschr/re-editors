// Filter chips: one removable chip per active filter, plus the sort.

import { cellValue, formatComputed, indexToCol, type Op } from "../core/index.ts";
import type { Filter, Scalar } from "../core/model.ts";
import { ArrowDown, ArrowUp, Filter as FilterIcon, X } from "./icons.tsx";
import type { ChromeProps } from "./types.ts";

const OPS = { equals: "=", contains: "contains", gt: ">", lt: "<", hasTag: "has tag" } as const;

/** Chip text, one format for all kinds: `C: has tag "open"`, `B: > 100`, `C: is one of 3 values`. */
export function filterLabel(f: Filter): string {
  const q = (x: Scalar) => (typeof x === "string" ? `"${x}"` : formatComputed(x));
  const list = Array.isArray(f.value) ? f.value : [f.value];
  const rest =
    f.kind !== "in"
      ? `${OPS[f.kind]} ${q(list[0]!)}`
      : list.length === 1
        ? `= ${q(list[0]!)}`
        : `is one of ${list.length} values`;
  return `${indexToCol(f.col)}: ${rest}`;
}

export function FilterChips({ ui }: ChromeProps) {
  const sheet = ui.wb.activeSheet;
  const { filters, sort } = sheet;
  if (!filters.length && !sort) return null;
  const { readOnly } = ui;

  const remove = (op: Op) => () => {
    ui.apply([op]);
    ui.focusGrid();
  };
  const header = (col: number) => {
    const h = formatComputed(cellValue(ui.wb.getCell(sheet.name, 0, col)));
    return h ? ` (${h})` : "";
  };

  return (
    <div class="ss-chips" role="list" aria-label="Active filters and sort">
      {filters.map((f) => {
        const label = filterLabel(f);
        return (
          <span key={`f${f.col}`} class="ss-chip" role="listitem">
            <button
              type="button"
              class="ss-chip-label"
              title={`Edit filter on column ${indexToCol(f.col)}${header(f.col)}`}
              disabled={readOnly}
              onClick={(e) => ui.openFilterMenu(f.col, e.currentTarget.getBoundingClientRect())}
            >
              <FilterIcon size={12} />
              {label}
            </button>
            {!readOnly && (
              <button
                type="button"
                class="ss-chip-remove"
                aria-label={`Remove filter ${label}`}
                title="Remove filter"
                onClick={remove({ op: "clearFilter", column: indexToCol(f.col) })}
              >
                <X size={12} />
              </button>
            )}
          </span>
        );
      })}
      {sort && (
        <span class="ss-chip" role="listitem">
          <button
            type="button"
            class="ss-chip-label"
            title={`Sorted by column ${indexToCol(sort.col)}${header(sort.col)}`}
            disabled={readOnly}
            onClick={(e) => ui.openFilterMenu(sort.col, e.currentTarget.getBoundingClientRect())}
          >
            {sort.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
            {`Sorted by ${indexToCol(sort.col)} ${sort.dir === "asc" ? "↑" : "↓"}`}
          </button>
          {!readOnly && (
            <button
              type="button"
              class="ss-chip-remove"
              aria-label="Remove sort"
              title="Remove sort"
              onClick={remove({ op: "sort", column: null })}
            >
              <X size={12} />
            </button>
          )}
        </span>
      )}
      {!readOnly && filters.length > 1 && (
        <button type="button" class="ss-chip-clear" onClick={remove({ op: "clearFilter" })}>
          Clear filters
        </button>
      )}
    </div>
  );
}
