// Number format menu items (toolbar) and the helpers behind them: presets with
// a rendered sample, the active-format check, and decimals +/- steps.

import { type Computed, formatNumber, formatValue, type NumFmt } from "../core/index.ts";
import { toSerial } from "../formula/dates.ts";
import { Check, Minus, Plus } from "./icons.tsx";
import { MenuItem, MenuSeparator } from "./popover.tsx";

/** Fields of a `format` op that set a number format. */
export type NumFmtFields = {
  numberFormat: "general" | NumFmt["kind"];
  decimals?: number;
  currency?: string;
};

const SERIAL = toSerial(2026, 12, 20) + 14.5 / 24;

/** Menu presets: label, format (undefined = general), sample value. */
export const PRESETS: [string, NumFmt | undefined, number][] = [
  ["General", undefined, 1000.12],
  ["Number", { kind: "number" }, 1000.12],
  ["Percent", { kind: "percent", decimals: 2 }, 0.1012],
  ["Currency USD", { kind: "currency", currency: "USD" }, 1000.12],
  ["Currency EUR", { kind: "currency", currency: "EUR" }, 1000.12],
  ["Currency GBP", { kind: "currency", currency: "GBP" }, 1000.12],
  ["Date", { kind: "date" }, SERIAL],
  ["Date time", { kind: "datetime" }, SERIAL],
  ["Time", { kind: "time" }, SERIAL],
];

/** Op fields applying a preset format (undefined = general). */
export function fmtFields(f: NumFmt | undefined): NumFmtFields {
  if (!f) return { numberFormat: "general" };
  const { kind, ...rest } = f;
  return { numberFormat: kind, ...rest };
}

/** Op fields for the Ctrl/Cmd+Shift+1/4/5 shortcuts. */
export const SHORTCUT_FMT = {
  number: fmtFields(PRESETS[1]![1]),
  currency: fmtFields(PRESETS[3]![1]),
  percent: fmtFields(PRESETS[2]![1]),
};

/** True when the cell format `cur` matches preset `p` (decimals ignored). */
export const isActive = (p: NumFmt | undefined, cur: NumFmt | undefined) =>
  p === undefined
    ? cur === undefined
    : cur?.kind === p.kind && (p.kind !== "currency" || (cur.currency ?? "USD") === p.currency);

const DEFAULTS: Partial<Record<NumFmt["kind"], number>> = { number: 2, percent: 0, currency: 2 };

/** Decimals shown now for a cell, or undefined for date and time formats. */
export function shownDecimals(cur: NumFmt | undefined, value: Computed): number | undefined {
  if (cur) return cur.decimals ?? DEFAULTS[cur.kind];
  if (typeof value !== "number") return 0;
  const t = formatNumber(value);
  return /e/i.test(t) ? 0 : (t.split(".")[1]?.length ?? 0);
}

interface Props {
  /** Number format and value of the active cell. */
  cur: NumFmt | undefined;
  value: Computed;
  disabled: boolean;
  /** Applies op fields to the selection and closes the menu. */
  apply: (fields: Record<string, unknown>) => void;
}

/** Items of the toolbar's number format menu. */
export function NumberFormatItems({ cur, value, disabled, apply }: Props) {
  const d = shownDecimals(cur, value);
  return (
    <>
      {PRESETS.map(([label, f, sample]) => {
        const on = isActive(f, cur);
        return (
          <button
            key={label}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            class="ss-menu-item"
            disabled={disabled}
            onClick={() => apply(fmtFields(f))}
          >
            <span class="ss-menu-icon">{on && <Check />}</span>
            {label}
            <span class="ss-menu-hint">{formatValue(sample, f)}</span>
          </button>
        );
      })}
      <MenuSeparator />
      <MenuItem
        label="Increase decimals"
        icon={<Plus />}
        disabled={disabled || d === undefined || d >= 10}
        onSelect={() => apply({ decimals: d! + 1 })}
      />
      <MenuItem
        label="Decrease decimals"
        icon={<Minus />}
        disabled={disabled || !d}
        onSelect={() => apply({ decimals: d! - 1 })}
      />
    </>
  );
}
