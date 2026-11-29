// The document model: a title plus a flat list of blocks. Plain, immutable
// data: an operation never changes a block object in place, it replaces it, so
// the UI can skip blocks whose object did not change.

/** Inline marks a run of text can carry. */
export interface Marks {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Link target (http(s), mailto, tel, or a relative/anchor URL). */
  link?: string;
}

/** A piece of text with the same marks. Adjacent runs never share marks (normal form). */
export interface Run extends Marks {
  text: string;
}

export type ListLevel = 0 | 1 | 2 | 3;
export type HeadingLevel = 1 | 2 | 3;

export type Block =
  | { id: string; type: "heading"; level: HeadingLevel; runs: Run[] }
  | { id: string; type: "paragraph"; runs: Run[] }
  | { id: string; type: "bullet" | "number"; level: ListLevel; runs: Run[] }
  | { id: string; type: "todo"; level: ListLevel; checked: boolean; runs: Run[] }
  | { id: string; type: "quote"; runs: Run[] }
  | { id: string; type: "code"; language?: string; text: string }
  | { id: string; type: "divider" }
  | { id: string; type: "table"; header: boolean; rows: Run[][][] }
  | { id: string; type: "image"; src: string; alt?: string; caption?: Run[] };

export type BlockType = Block["type"];
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;
/** Blocks whose content is one list of runs. */
export type TextBlock = Extract<Block, { runs: Run[] }>;
export type ListBlock = BlockOf<"bullet" | "number" | "todo">;

export const BLOCK_TYPES = [
  "heading",
  "paragraph",
  "bullet",
  "number",
  "todo",
  "quote",
  "code",
  "divider",
  "table",
  "image",
] as const satisfies readonly BlockType[];

export const TEXT_TYPES = [
  "heading",
  "paragraph",
  "bullet",
  "number",
  "todo",
  "quote",
] as const satisfies readonly TextBlock["type"][];

export const MARK_NAMES = ["bold", "italic", "strike", "code", "link"] as const;
export type MarkName = (typeof MARK_NAMES)[number];

/** The live document state. */
export interface DocState {
  id: string;
  title: string;
  blocks: Block[];
  /** Next number for generated ids ("b<n>"); never goes down, so ids are not reused. */
  nextId: number;
}

export const isTextBlock = (b: Block): b is TextBlock =>
  (TEXT_TYPES as readonly string[]).includes(b.type);
export const isListBlock = (b: Block): b is ListBlock =>
  b.type === "bullet" || b.type === "number" || b.type === "todo";

/** Where a piece of editable text lives inside a block. */
export type TextPath =
  | { block: string }
  | { block: string; cell: [row: number, col: number] }
  | { block: string; caption: true };

export function samePath(a: TextPath, b: TextPath): boolean {
  if (a.block !== b.block) return false;
  if ("cell" in a) return "cell" in b && a.cell[0] === b.cell[0] && a.cell[1] === b.cell[1];
  if ("caption" in a) return "caption" in b;
  return !("cell" in b) && !("caption" in b);
}

/** Runs at a path; code blocks expose their text as one plain run. Undefined if the path is invalid. */
export function runsAt(block: Block, path: TextPath): Run[] | undefined {
  if ("cell" in path) {
    if (block.type !== "table") return undefined;
    return block.rows[path.cell[0]]?.[path.cell[1]];
  }
  if ("caption" in path) return block.type === "image" ? (block.caption ?? []) : undefined;
  if (block.type === "code") return block.text ? [{ text: block.text }] : [];
  return isTextBlock(block) ? block.runs : undefined;
}

/** Plain text of runs. */
export const plainText = (runs: readonly Run[]): string => runs.map((r) => r.text).join("");

/** Plain text of a whole block (table cells joined by tab and newline). */
export function blockText(block: Block): string {
  switch (block.type) {
    case "code":
      return block.text;
    case "divider":
      return "";
    case "table":
      return block.rows.map((row) => row.map(plainText).join("\t")).join("\n");
    case "image":
      return plainText(block.caption ?? []);
    default:
      return plainText(block.runs);
  }
}

/** Every text container in a block, with its path (for find, replaceText). */
export function textPaths(block: Block): { path: TextPath; runs: Run[] }[] {
  switch (block.type) {
    case "divider":
      return [];
    case "code":
      return [{ path: { block: block.id }, runs: runsAt(block, { block: block.id })! }];
    case "table":
      return block.rows.flatMap((row, r) =>
        row.map((runs, c) => ({
          path: { block: block.id, cell: [r, c] as [number, number] },
          runs,
        })),
      );
    case "image":
      return [{ path: { block: block.id, caption: true }, runs: block.caption ?? [] }];
    default:
      return [{ path: { block: block.id }, runs: block.runs }];
  }
}

/**
 * Number shown on a numbered item: consecutive `number` blocks at the same
 * level form one list; deeper list items in between do not break it.
 */
export function listNumber(blocks: readonly Block[], index: number): number {
  const b = blocks[index];
  if (!b || b.type !== "number") return 0;
  let n = 1;
  for (let i = index - 1; i >= 0; i--) {
    const p = blocks[i]!;
    if (isListBlock(p) && p.level > b.level) continue;
    if (p.type === "number" && p.level === b.level) n++;
    else break;
  }
  return n;
}

/** Numbers for every block (0 for non-numbered), in one pass. */
export function listNumbers(blocks: readonly Block[]): number[] {
  const out: number[] = Array.from({ length: blocks.length }, () => 0);
  // counters[level] for the list open at that level; reset when broken.
  const counters = [0, 0, 0, 0];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (isListBlock(b)) {
      for (let l = b.level + 1; l < 4; l++) counters[l] = 0;
      if (b.type === "number") out[i] = counters[b.level] = counters[b.level]! + 1;
      else counters[b.level] = 0;
    } else counters.fill(0);
  }
  return out;
}
