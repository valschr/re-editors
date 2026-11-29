// Versioned JSON snapshot of a document: easy to store, diff and hand to an agent.

import { type Block, BLOCK_TYPES, type DocState, type Run } from "./model.ts";
import { ID_PATTERN, isRuns } from "./ops.ts";
import { isNormal, normalize } from "./text.ts";

export const SNAPSHOT_VERSION = 1;

export interface DocSnapshot {
  version: 1;
  id: string;
  title: string;
  blocks: Block[];
  /** Next number for generated ids; keeps ids from being reused after deletes. */
  nextId: number;
}

export function toSnapshot(state: Readonly<DocState>): DocSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    id: state.id,
    title: state.title,
    // Blocks are immutable, so a shallow copy of the list is a safe snapshot.
    blocks: state.blocks.slice(),
    nextId: state.nextId,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Validates a snapshot and returns the state; throws an Error naming the first problem. */
export function fromSnapshot(snap: unknown): DocState {
  const fail = (msg: string): never => {
    throw new Error(`redoc: invalid snapshot: ${msg}`);
  };
  if (!isObj(snap)) fail("not an object");
  const s = snap as Record<string, unknown>;
  if (s.version !== SNAPSHOT_VERSION)
    fail(`unsupported version ${JSON.stringify(s.version)} (expected 1)`);
  if (typeof s.title !== "string") fail("title must be a string");
  if (!Array.isArray(s.blocks)) fail("blocks must be an array");
  const seen = new Set<string>();
  let maxGenerated = 0;
  const blocks = (s.blocks as unknown[]).map((b, i) => {
    const block = checkBlock(b, `blocks[${i}]`, fail);
    if (seen.has(block.id)) fail(`blocks[${i}]: duplicate id "${block.id}"`);
    seen.add(block.id);
    const m = /^b(\d+)$/.exec(block.id);
    if (m) maxGenerated = Math.max(maxGenerated, Number(m[1]));
    return block;
  });
  const nextId = typeof s.nextId === "number" && Number.isInteger(s.nextId) ? s.nextId : 1;
  return {
    id: typeof s.id === "string" && s.id ? s.id : newDocId(),
    title: s.title as string,
    blocks,
    nextId: Math.max(nextId, maxGenerated + 1),
  };
}

function runsOf(v: unknown, where: string, fail: (m: string) => never): Run[] {
  if (!isRuns(v))
    fail(`${where} must be an array of runs ({text, bold?, italic?, strike?, code?, link?})`);
  const runs = v as Run[];
  return isNormal(runs) ? runs : normalize(runs);
}

function checkBlock(b: unknown, where: string, fail: (m: string) => never): Block {
  if (!isObj(b)) fail(`${where} is not an object`);
  const o = b as Record<string, unknown>;
  if (typeof o.id !== "string" || !ID_PATTERN.test(o.id))
    fail(`${where}.id ${JSON.stringify(o.id)} is invalid`);
  const id = o.id as string;
  const level = (lo: number, hi: number) => {
    const l = o.level;
    if (typeof l !== "number" || !Number.isInteger(l) || l < lo || l > hi)
      fail(`${where}.level must be ${lo}-${hi}`);
    return l as number;
  };
  switch (o.type) {
    case "heading":
      return {
        id,
        type: "heading",
        level: level(1, 3) as 1 | 2 | 3,
        runs: runsOf(o.runs, `${where}.runs`, fail),
      };
    case "paragraph":
    case "quote":
      return { id, type: o.type, runs: runsOf(o.runs, `${where}.runs`, fail) };
    case "bullet":
    case "number":
      return {
        id,
        type: o.type,
        level: level(0, 3) as 0 | 1 | 2 | 3,
        runs: runsOf(o.runs, `${where}.runs`, fail),
      };
    case "todo":
      return {
        id,
        type: "todo",
        level: level(0, 3) as 0 | 1 | 2 | 3,
        checked: o.checked === true,
        runs: runsOf(o.runs, `${where}.runs`, fail),
      };
    case "code":
      if (typeof o.text !== "string") fail(`${where}.text must be a string`);
      return {
        id,
        type: "code",
        ...(typeof o.language === "string" && o.language && { language: o.language }),
        text: o.text as string,
      };
    case "divider":
      return { id, type: "divider" };
    case "table": {
      const rows = o.rows;
      if (!Array.isArray(rows) || !rows.length || !rows.every((r) => Array.isArray(r) && r.length))
        fail(`${where}.rows must be a non-empty array of non-empty rows`);
      const cells = (rows as unknown[][]).map((r, ri) =>
        r.map((c, ci) => runsOf(c, `${where}.rows[${ri}][${ci}]`, fail)),
      );
      const cols = Math.max(...cells.map((r) => r.length));
      for (const r of cells) while (r.length < cols) r.push([]);
      return { id, type: "table", header: o.header !== false, rows: cells };
    }
    case "image": {
      if (typeof o.src !== "string") fail(`${where}.src must be a string`);
      const caption = o.caption === undefined ? [] : runsOf(o.caption, `${where}.caption`, fail);
      return {
        id,
        type: "image",
        src: o.src as string,
        ...(typeof o.alt === "string" && o.alt && { alt: o.alt }),
        ...(caption.length && { caption }),
      };
    }
    default:
      return fail(`${where}.type must be one of ${BLOCK_TYPES.join(", ")}`);
  }
}

export function newDocId(): string {
  return `d${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, "0")}`;
}
