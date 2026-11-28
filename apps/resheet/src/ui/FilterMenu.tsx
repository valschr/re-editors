// Filter menu for one column: sort, filter by condition, filter by values.

import { useMemo, useState } from "preact/hooks";
import {
  cellValue,
  formatComputed,
  indexToCol,
  isTags,
  type Op,
  type Sheet,
} from "../core/index.ts";
import type { Filter, Scalar } from "../core/model.ts";
import { ArrowDown, ArrowUp, Search, X } from "./icons.tsx";
import { Popover } from "./popover.tsx";
import type { FilterMenuProps } from "./types.ts";

/** Most distinct values listed under "Filter by values". */
export const MAX_VALUES = 500;

type Kind = "equals" | "contains" | "gt" | "lt" | "hasTag";

const KINDS: [Kind, string][] = [
  ["equals", "Equals"],
  ["contains", "Contains"],
  ["gt", "Greater than"],
  ["lt", "Less than"],
  ["hasTag", "Has tag"],
];

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

interface ColumnInfo {
  /** Distinct displayed values (first MAX_VALUES), sorted, with the raw value to filter on. */
  values: { label: string; value: Scalar }[];
  truncated: boolean;
  tags: string[];
}

/** Distinct displayed values and tags of a column, rows 2..N. */
export function columnInfo(sheet: Sheet, col: number): ColumnInfo {
  const seen = new Map<string, Scalar>();
  const tags = new Map<string, string>();
  let truncated = false;
  for (const [r, row] of sheet.rows) {
    if (r === 0) continue;
    const cell = row.get(col);
    if (!cell) continue;
    if (isTags(cell.input))
      for (const t of cell.input.tags) {
        const k = t.toLowerCase();
        if (!tags.has(k)) tags.set(k, t);
      }
    const v = cellValue(cell);
    if (v === null || v === "") continue;
    const label = formatComputed(v);
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    if (seen.size >= MAX_VALUES) {
      truncated = true;
      continue;
    }
    seen.set(key, typeof v === "object" ? label : v);
  }
  const values = [...seen.values()]
    .map((value) => ({ label: formatComputed(value), value }))
    .sort((a, b) =>
      typeof a.value === "number" && typeof b.value === "number"
        ? a.value - b.value
        : a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }),
    );
  return {
    values,
    truncated,
    tags: [...tags.values()].sort((a, b) => a.localeCompare(b)),
  };
}

const key = (v: Scalar) => formatComputed(v).toLowerCase();

export function FilterMenu(props: FilterMenuProps) {
  const { ui, col, anchor } = props;
  const onClose = () => props.onClose();
  const sheet = ui.wb.activeSheet;
  const letter = indexToCol(col);
  const current: Filter | undefined = sheet.filters.find((f) => f.col === col);
  // Cells mutate in place, so recompute when the workbook version bumps.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const info = useMemo(() => columnInfo(sheet, col), [sheet, col, props.version]);
  const { readOnly } = ui;

  const [mode, setMode] = useState<"condition" | "values">(
    current?.kind === "in" ? "values" : "condition",
  );
  const [kind, setKind] = useState<Kind>(
    current && current.kind !== "in" ? current.kind : info.tags.length ? "hasTag" : "equals",
  );
  const [text, setText] = useState(
    current && current.kind !== "in"
      ? formatComputed(current.value as Scalar)
      : kind === "hasTag"
        ? (info.tags[0] ?? "")
        : "",
  );
  const [checked, setChecked] = useState<Set<string>>(() => {
    if (current?.kind === "in" && Array.isArray(current.value))
      return new Set(current.value.map(key));
    return new Set(info.values.map((v) => key(v.value)));
  });
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  const finish = () => {
    onClose();
    ui.focusGrid();
  };
  const run = (op: Op) => {
    const res = ui.apply([op]);
    if (res.ok) finish();
    else setError(res.errors[0]?.message ?? "Failed");
  };

  const shown = search
    ? info.values.filter((v) => v.label.toLowerCase().includes(search.toLowerCase()))
    : info.values;
  const allChecked = shown.length > 0 && shown.every((v) => checked.has(key(v.value)));
  const tagSelect = kind === "hasTag" && info.tags.length > 0;

  const apply = () => {
    if (mode === "values") {
      const picked = info.values.filter((v) => checked.has(key(v.value))).map((v) => v.value);
      if (!picked.length) return setError("Select at least one value.");
      if (picked.length === info.values.length && !info.truncated) {
        if (current) run({ op: "clearFilter", column: letter });
        else finish();
        return;
      }
      return run({ op: "filter", column: letter, in: picked });
    }
    const t = text.trim();
    if (!t) return setError("Enter a value.");
    if (kind === "gt" || kind === "lt") {
      const n = Number(t);
      if (!NUMBER.test(t) || !Number.isFinite(n)) return setError("Enter a number.");
      return run(
        kind === "gt"
          ? { op: "filter", column: letter, gt: n }
          : { op: "filter", column: letter, lt: n },
      );
    }
    if (kind === "equals")
      return run({ op: "filter", column: letter, equals: NUMBER.test(t) ? Number(t) : t });
    if (kind === "contains") return run({ op: "filter", column: letter, contains: t });
    run({ op: "filter", column: letter, hasTag: t });
  };

  const toggle = (k: string) => {
    const next = new Set(checked);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setChecked(next);
  };
  const toggleAll = () => {
    const next = new Set(checked);
    for (const v of shown) {
      if (allChecked) next.delete(key(v.value));
      else next.add(key(v.value));
    }
    setChecked(next);
  };

  return (
    <Popover
      anchor={anchor}
      label={`Filter column ${letter}`}
      class="ss-filter-menu"
      onClose={(why) => (why === "escape" ? finish() : onClose())}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <div class="ss-filter-title">Column {letter}</div>
        <div class="ss-filter-sort">
          <button
            type="button"
            class="ss-btn"
            disabled={readOnly}
            aria-pressed={sheet.sort?.col === col && sheet.sort.dir === "asc"}
            onClick={() => run({ op: "sort", column: letter, dir: "asc" })}
          >
            <ArrowUp size={14} /> A → Z
          </button>
          <button
            type="button"
            class="ss-btn"
            disabled={readOnly}
            aria-pressed={sheet.sort?.col === col && sheet.sort.dir === "desc"}
            onClick={() => run({ op: "sort", column: letter, dir: "desc" })}
          >
            <ArrowDown size={14} /> Z → A
          </button>
          <button
            type="button"
            class="ss-btn"
            disabled={readOnly || !sheet.sort}
            onClick={() => run({ op: "sort", column: null })}
          >
            <X size={14} /> Remove sort
          </button>
        </div>

        <div class="ss-segmented" role="radiogroup" aria-label="Filter type">
          {(["condition", "values"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              class="ss-segment"
              onClick={() => {
                setMode(m);
                setError("");
              }}
            >
              {m === "condition" ? "By condition" : "By values"}
            </button>
          ))}
        </div>

        {mode === "condition" ? (
          <div class="ss-filter-condition">
            <select
              class="ss-input"
              aria-label="Condition"
              value={kind}
              disabled={readOnly}
              onChange={(e) => {
                const k = e.currentTarget.value as Kind;
                setKind(k);
                if (k === "hasTag" && info.tags.length && !info.tags.includes(text))
                  setText(info.tags[0]!);
                setError("");
              }}
            >
              {KINDS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            {tagSelect ? (
              <select
                class="ss-input"
                aria-label="Tag"
                value={text}
                disabled={readOnly}
                onChange={(e) => setText(e.currentTarget.value)}
              >
                {!info.tags.includes(text) && <option value={text}>{text}</option>}
                {info.tags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            ) : (
              <input
                class="ss-input"
                aria-label="Value"
                value={text}
                disabled={readOnly}
                inputMode={kind === "gt" || kind === "lt" ? "decimal" : undefined}
                placeholder={kind === "gt" || kind === "lt" ? "Number" : "Value"}
                onInput={(e) => {
                  setText(e.currentTarget.value);
                  setError("");
                }}
              />
            )}
          </div>
        ) : (
          <div class="ss-filter-values">
            <label class="ss-search">
              <Search size={14} />
              <input
                class="ss-input"
                type="search"
                aria-label="Search values"
                placeholder="Search"
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
              />
            </label>
            <div class="ss-value-list" role="group" aria-label="Values">
              {shown.length > 0 && (
                <label class="ss-value ss-value-all">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    disabled={readOnly}
                    onChange={toggleAll}
                  />
                  {search ? "Select all matches" : "Select all"}
                </label>
              )}
              {shown.map((v) => {
                const k = key(v.value);
                return (
                  <label key={k} class="ss-value">
                    <input
                      type="checkbox"
                      checked={checked.has(k)}
                      disabled={readOnly}
                      onChange={() => toggle(k)}
                    />
                    <span class="ss-value-label">{v.label}</span>
                  </label>
                );
              })}
              {shown.length === 0 && <div class="ss-value-empty">No values</div>}
            </div>
            {info.truncated && (
              <div class="ss-filter-note">Showing the first {MAX_VALUES} values.</div>
            )}
          </div>
        )}

        {error && (
          <div class="ss-filter-error" role="alert">
            {error}
          </div>
        )}
        <div class="ss-filter-actions">
          <button
            type="button"
            class="ss-btn"
            disabled={readOnly || !current}
            onClick={() => run({ op: "clearFilter", column: letter })}
          >
            Clear filter
          </button>
          <button type="submit" class="ss-btn ss-btn-primary" disabled={readOnly}>
            Apply
          </button>
        </div>
      </form>
    </Popover>
  );
}
