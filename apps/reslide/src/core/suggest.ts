// "Did you mean" helpers for error messages (ids, op names, text to find).
// Copied from redoc (apps/redoc/src/core/suggest.ts; edit distance from resheet); they
// belong in packages/kit once the owner confirms the shared kit (plan.md,
// open question 3).

/** Edit distance where swapping two adjacent letters counts as one edit ("titel" -> "title"). */
export function distance(a: string, b: string): number {
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cur[j] = Math.min(cur[j]!, prev2[j - 2]! + 1);
    }
    prev2 = prev;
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

/** Most windows compared before giving up (keeps errors fast on long documents). */
const MAX_WINDOWS = 20_000;

/**
 * The text closest to `find` in the given texts, for a "not found" message:
 * first a match ignoring case and runs of whitespace, then the word window
 * with the smallest edit distance (within about a third of the length).
 */
export function suggestText(
  find: string,
  texts: readonly { id: string; text: string }[],
): { id: string; text: string } | undefined {
  const squash = (s: string) => s.replace(/\s+/g, " ").toLowerCase();
  const target = squash(find).trim();
  if (!target) return undefined;
  for (const t of texts) {
    if (!squash(t.text).includes(target)) continue;
    // Map back to the original text (its whitespace runs may differ).
    const m = new RegExp(target.split(" ").map(escapeRe).join("\\s+"), "i").exec(t.text);
    if (m) return { id: t.id, text: m[0] };
  }
  const words = find.trim().split(/\s+/).length;
  const limit = Math.max(1, Math.floor(find.length / 3));
  let best: { id: string; text: string } | undefined;
  let bestD = limit + 1;
  let budget = MAX_WINDOWS;
  for (const t of texts) {
    const tokens = [...t.text.matchAll(/\S+/g)];
    for (let size = Math.max(1, words - 1); size <= words + 1; size++)
      for (let i = 0; i + size <= tokens.length; i++) {
        if (--budget < 0) return best;
        const first = tokens[i]!;
        const last = tokens[i + size - 1]!;
        const text = t.text.slice(first.index, last.index + last[0].length);
        if (Math.abs(text.length - find.length) > limit) continue;
        const d = distance(find.toLowerCase(), text.toLowerCase());
        if (d < bestD) {
          bestD = d;
          best = { id: t.id, text };
          if (d <= 1) return best;
        }
      }
  }
  return best;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
