// "Did you mean" helpers for error messages. A leaf module: core/ops and
// formula/ both import it, so it must not import either.

import type { WorkbookState } from "./model.ts";

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length]!;
}

/** The closest candidate (case-insensitive edit distance, scaled to length), if any is close. */
export function closest(input: string, candidates: readonly string[]): string | undefined {
  const lower = input.toLowerCase();
  let best: string | undefined;
  let bestD = Math.max(1, Math.min(3, Math.floor(input.length / 3))) + 1;
  for (const c of candidates) {
    const d = distance(lower, c.toLowerCase());
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

/** ` Did you mean "x"?` for a close candidate, else "". */
export function didYouMean(input: string, candidates: readonly string[]): string {
  const best = closest(input, candidates);
  return best === undefined ? "" : ` Did you mean "${best}"?`;
}

/** `unknown tab "X". Tabs: A, B.` plus a suggestion when one is close. */
export function unknownTabMessage(state: WorkbookState, name: string): string {
  const names = state.sheets.map((s) => s.name);
  return `unknown tab "${name}". Tabs: ${names.join(", ")}.${didYouMean(name, names)}`;
}
