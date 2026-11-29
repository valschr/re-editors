// Operations: types, shape validation, and the executor. Every change to a
// document, from an agent or from the UI, is one of these. The executor
// changes state only through the primitives in history.ts, which record how to
// reverse each change (failed batches roll back; undo replays the log backwards).

import { type Tx, spliceBlocks, setTitle } from "./history.ts";
import { ID_COMMENT, parseInline, parseMarkdown } from "./markdown.ts";
import {
  type Block,
  BLOCK_TYPES,
  type BlockType,
  type DocState,
  isListBlock,
  isTextBlock,
  type ListLevel,
  MARK_NAMES,
  plainText,
  type Run,
  type TextBlock,
  TEXT_TYPES,
  textPaths,
  type TextPath,
} from "./model.ts";
import { closest, suggestText } from "./suggest.ts";
import { findAll, normalize, replaceRanges, setMark } from "./text.ts";

// ------------------------------------------------------------------ types

/**
 * A block as given in operations. Text is inline Markdown (`markdown`), plain
 * text (`text`) or runs (`runs`, used by the UI). Fields that do not apply to
 * the type are rejected.
 */
export interface BlockSpec {
  /** Stable id: lowercase letter, then letters, digits or "-" (max 32). Generated ("b12") when omitted. */
  id?: string;
  type: BlockType;
  /** Heading: 1-3. Bullet, number, todo: indent 0-3. */
  level?: number;
  /** Todo only. */
  checked?: boolean;
  /** Code only. */
  language?: string;
  /** Inline Markdown (text blocks). For code, the raw code. */
  markdown?: string;
  /** Plain text without marks (text and code blocks). */
  text?: string;
  /** Runs with marks (text blocks). */
  runs?: Run[];
  /** Table only: header row on (default true). */
  header?: boolean;
  /** Table only: rows of cells, each inline Markdown (or runs). */
  rows?: (string | Run[])[][];
  /** Image only: data: or http(s) URL. */
  src?: string;
  alt?: string;
  /** Image caption as inline Markdown (or `captionRuns`). */
  caption?: string;
  captionRuns?: Run[];
}

type Marks = {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string | false | null;
};
type Placement = { after?: string; before?: string };
type Range = { block?: string; from?: string; to?: string };

export type Op =
  | ({ op: "insert"; markdown?: string; blocks?: BlockSpec[] } & Placement)
  | { op: "replace"; block: string; markdown?: string; blocks?: BlockSpec[] }
  | ({ op: "update"; block: string } & Omit<BlockSpec, "id" | "type" | "rows"> & {
        type?: BlockType;
      })
  | ({ op: "delete" } & Range)
  | ({ op: "move" } & Range & Placement)
  | {
      op: "replaceText";
      find: string;
      replace: string;
      block?: string;
      all?: boolean;
      matchCase?: boolean;
    }
  | ({ op: "mark"; block: string; find?: string; all?: boolean; matchCase?: boolean } & Marks)
  | { op: "setCell"; block: string; row: number; col: number; markdown?: string; runs?: Run[] }
  | {
      op: "tableRows" | "tableCols";
      block: string;
      action: "insert" | "delete";
      at: number;
      count?: number;
    }
  | { op: "setTitle"; title: string };

export type OpName = Op["op"];

export interface ApplyError {
  /** Index of the op in the batch; -1 when not tied to one op. */
  index: number;
  op: unknown;
  code: string;
  message: string;
}

/** A failure while executing an op; becomes an ApplyError. */
export class OpFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

// ------------------------------------------------------------------ shape validation

const SPEC_FIELDS = [
  "id",
  "type",
  "level",
  "checked",
  "language",
  "markdown",
  "text",
  "runs",
  "header",
  "rows",
  "src",
  "alt",
  "caption",
  "captionRuns",
] as const;

const FIELDS: Record<OpName, readonly string[]> = {
  insert: ["after", "before", "markdown", "blocks"],
  replace: ["block", "markdown", "blocks"],
  update: ["block", ...SPEC_FIELDS.filter((f) => f !== "id" && f !== "rows")],
  delete: ["block", "from", "to"],
  move: ["block", "from", "to", "after", "before"],
  replaceText: ["find", "replace", "block", "all", "matchCase"],
  mark: ["block", "find", "all", "matchCase", ...MARK_NAMES],
  setCell: ["block", "row", "col", "markdown", "runs"],
  tableRows: ["block", "action", "at", "count"],
  tableCols: ["block", "action", "at", "count"],
  setTitle: ["title"],
};
export const OP_NAMES = Object.keys(FIELDS) as OpName[];

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

export function isRuns(v: unknown): v is Run[] {
  return (
    Array.isArray(v) &&
    v.every(
      (r) =>
        isObj(r) &&
        typeof r.text === "string" &&
        Object.keys(r).every(
          (k) => k === "text" || (MARK_NAMES as readonly string[]).includes(k),
        ) &&
        (r.link === undefined || typeof r.link === "string") &&
        ["bold", "italic", "strike", "code"].every(
          (k) => r[k] === undefined || typeof r[k] === "boolean",
        ),
    )
  );
}

/** Shape problems of one block spec, as messages (without the ops[i] prefix). */
function checkSpec(spec: unknown, where: string): string[] {
  if (!isObj(spec))
    return [`${where} must be an object like {"type":"paragraph","markdown":"Hello"}`];
  const errs: string[] = [];
  const type = spec.type;
  if (typeof type !== "string" || !(BLOCK_TYPES as readonly string[]).includes(type)) {
    const hint = typeof type === "string" ? didYouMean(type, BLOCK_TYPES) : "";
    return [`${where}.type must be one of ${BLOCK_TYPES.join(", ")}${hint}`];
  }
  for (const k of Object.keys(spec))
    if (!(SPEC_FIELDS as readonly string[]).includes(k))
      errs.push(
        `${where}: unknown field "${k}".${didYouMean(k, SPEC_FIELDS)} Fields: ${SPEC_FIELDS.join(", ")}`,
      );
  if (spec.id !== undefined && (typeof spec.id !== "string" || !ID_PATTERN.test(spec.id)))
    errs.push(
      `${where}.id ${JSON.stringify(spec.id)} is invalid: use a lowercase letter, then letters, digits or "-" (max 32), like "intro" or "risk-2"`,
    );
  errs.push(...fieldsFor(type as BlockType, spec, where, false));
  if (type === "table") {
    const rows = spec.rows;
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      !rows.every(
        (r) =>
          Array.isArray(r) && r.length > 0 && r.every((c) => typeof c === "string" || isRuns(c)),
      )
    )
      errs.push(
        `${where}.rows must be a non-empty array of rows, each a non-empty array of cell strings (inline Markdown)`,
      );
  } else if (spec.rows !== undefined) errs.push(`${where}.rows applies to table blocks only`);
  if (type === "image" && typeof spec.src !== "string")
    errs.push(`${where}.src is required for images`);
  return errs;
}

/** Which fields apply to a block type; returns messages for those that do not, or have bad values. */
function fieldsFor(
  type: BlockType,
  o: Record<string, unknown>,
  where: string,
  update: boolean,
): string[] {
  const errs: string[] = [];
  const only = (field: string, types: string, ok: boolean) => {
    if (o[field] !== undefined && !ok)
      errs.push(`${where}: "${field}" applies to ${types} only, not ${type}`);
  };
  const isText = (TEXT_TYPES as readonly string[]).includes(type);
  const isList = type === "bullet" || type === "number" || type === "todo";
  only("level", "heading, bullet, number and todo blocks", type === "heading" || isList);
  only("checked", "todo blocks", type === "todo");
  only("language", "code blocks", type === "code");
  only("markdown", "text and code blocks", isText || type === "code");
  only("text", "text and code blocks", isText || type === "code");
  only("runs", "text blocks", isText);
  only("header", "table blocks", type === "table");
  only("src", "image blocks", type === "image");
  only("alt", "image blocks", type === "image");
  only("caption", "image blocks", type === "image");
  only("captionRuns", "image blocks", type === "image");
  if (o.level !== undefined) {
    const [lo, hi] = type === "heading" ? [1, 3] : [0, 3];
    if (!isInt(o.level) || o.level < lo || o.level > hi)
      errs.push(
        `${where}.level must be an integer ${lo}-${hi} for ${type}${type === "heading" ? "" : " (indent)"}`,
      );
  }
  const strings = ["markdown", "text", "language", "src", "alt", "caption"];
  for (const f of strings)
    if (o[f] !== undefined && typeof o[f] !== "string") errs.push(`${where}.${f} must be a string`);
  for (const f of ["checked", "header"])
    if (o[f] !== undefined && typeof o[f] !== "boolean")
      errs.push(`${where}.${f} must be true or false`);
  for (const f of ["runs", "captionRuns"])
    if (o[f] !== undefined && !isRuns(o[f]))
      errs.push(`${where}.${f} must be an array of runs like [{"text":"Hi","bold":true}]`);
  const textFields = ["markdown", "text", "runs"].filter((f) => o[f] !== undefined);
  if (textFields.length > 1)
    errs.push(`${where}: give one of ${textFields.join(", ")}, not several`);
  if (o.caption !== undefined && o.captionRuns !== undefined)
    errs.push(`${where}: give caption or captionRuns, not both`);
  if (typeof o.markdown === "string" && ID_COMMENT.test(o.markdown))
    errs.push(idCommentMessage(where));
  if (typeof o.src === "string" && !/^(https?:\/\/|data:image\/)/i.test(o.src))
    errs.push(`${where}.src must be a data:image/... URL or an http(s) URL`);
  void update;
  return errs;
}

const idCommentMessage = (where: string) =>
  `${where}: Markdown contains a block id comment like "<!-- b4 -->"; those appear only in read() output. Remove them; address blocks with "after", "before" or "block"`;

function didYouMean(input: string, candidates: readonly string[]): string {
  const best = closest(input, candidates);
  return best === undefined ? "" : ` Did you mean "${best}"?`;
}

/** Static problems in a batch (shape, field types); no document needed. */
export function validateOps(ops: readonly unknown[]): ApplyError[] {
  const errors: ApplyError[] = [];
  ops.forEach((op, index) => {
    for (const [code, msg] of checkShape(op))
      errors.push({ index, op, code, message: `ops[${index}]: ${msg}` });
  });
  return errors;
}

function checkShape(op: unknown): [string, string][] {
  if (!isObj(op))
    return [["invalid_op", 'each op must be an object like {"op":"insert","markdown":"..."}']];
  const name = op.op;
  if (typeof name !== "string" || !(name in FIELDS)) {
    const hint = typeof name === "string" ? didYouMean(name, OP_NAMES) : "";
    return [
      ["unknown_op", `unknown op ${JSON.stringify(name)}.${hint} Ops: ${OP_NAMES.join(", ")}`],
    ];
  }
  const n = name as OpName;
  const errs: [string, string][] = [];
  const bad = (msg: string) => errs.push(["invalid_field", msg]);
  for (const k of Object.keys(op))
    if (k !== "op" && !FIELDS[n].includes(k))
      bad(
        `unknown field "${k}" for ${n}.${didYouMean(k, FIELDS[n])} Fields: ${FIELDS[n].join(", ")}`,
      );
  const str = (k: string, required: boolean) => {
    if (op[k] === undefined) {
      if (required) bad(`"${k}" is required for ${n}`);
    } else if (typeof op[k] !== "string" || (k !== "replace" && k !== "title" && !op[k]))
      bad(`"${k}" must be a non-empty string`);
  };
  const bool = (k: string) => {
    if (op[k] !== undefined && typeof op[k] !== "boolean") bad(`"${k}" must be true or false`);
  };
  const content = () => {
    const hasMd = op.markdown !== undefined;
    const hasBlocks = op.blocks !== undefined;
    if (hasMd === hasBlocks) {
      bad(
        `${n} needs exactly one of "markdown" (block Markdown) or "blocks" (array of block objects)`,
      );
      return;
    }
    if (hasMd) {
      if (typeof op.markdown !== "string" || !op.markdown.trim())
        bad(`"markdown" must be non-empty Markdown text`);
      else if (ID_COMMENT.test(op.markdown))
        bad(idCommentMessage(`"markdown"`).replace(/^"markdown": /, '"markdown" '));
    } else if (!Array.isArray(op.blocks) || !op.blocks.length)
      bad(`"blocks" must be a non-empty array of block objects`);
    else op.blocks.forEach((s, i) => checkSpec(s, `blocks[${i}]`).forEach(bad));
  };
  const placement = (required: boolean) => {
    str("after", false);
    str("before", false);
    if (op.after !== undefined && op.before !== undefined)
      bad(`give "after" or "before", not both`);
    if (required && op.after === undefined && op.before === undefined)
      bad(`${n} needs "after" or "before" (a block id)`);
  };
  const range = () => {
    str("block", false);
    str("from", false);
    str("to", false);
    const single = op.block !== undefined;
    const span = op.from !== undefined || op.to !== undefined;
    if (single === span) bad(`${n} needs "block", or "from" and "to" (block ids, inclusive)`);
    else if (span && (op.from === undefined || op.to === undefined))
      bad(`${n} needs both "from" and "to"`);
  };

  switch (n) {
    case "insert":
      placement(false);
      content();
      break;
    case "replace":
      str("block", true);
      content();
      break;
    case "update": {
      str("block", true);
      if (
        op.type !== undefined &&
        (typeof op.type !== "string" || !(BLOCK_TYPES as readonly string[]).includes(op.type))
      )
        bad(
          `"type" must be one of ${BLOCK_TYPES.join(", ")}${typeof op.type === "string" ? didYouMean(op.type, BLOCK_TYPES) : ""}`,
        );
      if (Object.keys(op).length <= 2)
        bad(
          `update needs at least one field to change, e.g. "type", "level", "checked" or "markdown"`,
        );
      // Type-specific checks run at execution, when the block's type is known.
      const strings = ["markdown", "text", "language", "src", "alt", "caption"];
      for (const f of strings)
        if (op[f] !== undefined && typeof op[f] !== "string") bad(`"${f}" must be a string`);
      if (typeof op.markdown === "string" && ID_COMMENT.test(op.markdown))
        bad(idCommentMessage(`"markdown"`));
      break;
    }
    case "delete":
      range();
      break;
    case "move":
      range();
      placement(true);
      break;
    case "replaceText":
      str("find", true);
      if (typeof op.replace !== "string")
        bad(`"replace" is required: the new text (plain text; "" deletes)`);
      str("block", false);
      bool("all");
      bool("matchCase");
      break;
    case "mark": {
      str("block", true);
      str("find", false);
      bool("all");
      bool("matchCase");
      for (const m of ["bold", "italic", "strike", "code"]) bool(m);
      if (
        op.link !== undefined &&
        op.link !== null &&
        op.link !== false &&
        (typeof op.link !== "string" || !op.link)
      )
        bad(`"link" must be a URL, or false/null to remove the link`);
      if (!MARK_NAMES.some((m) => op[m] !== undefined))
        bad(
          `mark needs at least one of bold, italic, strike, code (true/false) or link (URL or false)`,
        );
      break;
    }
    case "setCell":
      str("block", true);
      for (const k of ["row", "col"])
        if (!isInt(op[k]) || (op[k] as number) < 1)
          bad(`"${k}" must be an integer from 1 (1-based)`);
      if ((op.markdown === undefined) === (op.runs === undefined))
        bad(`setCell needs "markdown" (inline Markdown; "" clears)`);
      else if (op.markdown !== undefined && typeof op.markdown !== "string")
        bad(`"markdown" must be a string`);
      else if (op.runs !== undefined && !isRuns(op.runs)) bad(`"runs" must be an array of runs`);
      break;
    case "tableRows":
    case "tableCols":
      str("block", true);
      if (op.action !== "insert" && op.action !== "delete")
        bad(`"action" must be "insert" or "delete"`);
      if (!isInt(op.at) || op.at < 1)
        bad(`"at" must be an integer from 1 (1-based ${n === "tableRows" ? "row" : "column"})`);
      if (op.count !== undefined && (!isInt(op.count) || op.count < 1))
        bad(`"count" must be an integer from 1`);
      break;
    case "setTitle":
      if (typeof op.title !== "string") bad(`"title" must be a string`);
      break;
  }
  return errs;
}

// ------------------------------------------------------------------ execution

function blockIndex(tx: Tx, id: string): number {
  const blocks = tx.state.blocks;
  for (let i = 0; i < blocks.length; i++) if (blocks[i]!.id === id) return i;
  return -1;
}

function unknownBlock(tx: Tx, id: string): OpFailure {
  const blocks = tx.state.blocks;
  if (!blocks.length)
    return new OpFailure(
      "unknown_block",
      `no block "${id}": the document is empty; insert blocks first`,
    );
  const near = closest(
    id,
    blocks.map((b) => b.id),
  );
  const hint = near ? ` Did you mean "${near}"?` : "";
  return new OpFailure(
    "unknown_block",
    `no block "${id}".${hint} Last block is "${blocks[blocks.length - 1]!.id}"; use doc.outline() or read() to find ids`,
  );
}

function need(tx: Tx, id: string): number {
  const i = blockIndex(tx, id);
  if (i < 0) throw unknownBlock(tx, id);
  return i;
}

function rangeOf(tx: Tx, op: Range): [number, number] {
  if (op.block !== undefined) {
    const i = need(tx, op.block);
    return [i, i];
  }
  const a = need(tx, op.from!);
  const b = need(tx, op.to!);
  if (a > b)
    throw new OpFailure(
      "invalid_range",
      `"from" (${op.from}) comes after "to" (${op.to}) in the document; swap them`,
    );
  return [a, b];
}

/** A fresh generated id, never used in this document before. */
function newId(tx: Tx): string {
  for (;;) {
    const id = `b${tx.state.nextId++}`;
    if (!tx.ids.has(id)) return id;
  }
}

function claimId(tx: Tx, id: string | undefined, keep?: string): string {
  if (id === undefined) return keep ?? newId(tx);
  if (keep !== undefined && id !== keep)
    throw new OpFailure(
      "invalid_id",
      `the first replacement block keeps the id "${keep}"; omit "id" or use "${keep}"`,
    );
  if (keep === undefined && (tx.ids.has(id) || tx.claimed.has(id)))
    throw new OpFailure(
      "duplicate_id",
      `block id "${id}" is already used; choose another id or omit it`,
    );
  // Keep generated ids from colliding with agent-chosen "b<n>" ones later.
  const m = /^b(\d+)$/.exec(id);
  if (m) tx.state.nextId = Math.max(tx.state.nextId, Number(m[1]) + 1);
  tx.claimed.add(id);
  return id;
}

const inline = (md: string) => parseInline(md);
const cell = (c: string | Run[]) => (typeof c === "string" ? inline(c) : normalize(c));

/** Runs from the text fields of a spec or update, if any is given. */
function textOf(o: { markdown?: string; text?: string; runs?: Run[] }): Run[] | undefined {
  if (o.runs !== undefined) return normalize(o.runs);
  if (o.text !== undefined) return o.text ? [{ text: o.text }] : [];
  if (o.markdown !== undefined) return inline(o.markdown);
  return undefined;
}

const codeText = (o: { markdown?: string; text?: string }) => o.text ?? o.markdown;

function specToBlock(spec: BlockSpec, id: string): Block {
  const runs = textOf(spec) ?? [];
  switch (spec.type) {
    case "heading":
      return { id, type: "heading", level: (spec.level ?? 1) as 1 | 2 | 3, runs };
    case "paragraph":
    case "quote":
      return { id, type: spec.type, runs };
    case "bullet":
    case "number":
      return { id, type: spec.type, level: (spec.level ?? 0) as ListLevel, runs };
    case "todo":
      return {
        id,
        type: "todo",
        level: (spec.level ?? 0) as ListLevel,
        checked: spec.checked ?? false,
        runs,
      };
    case "code":
      return {
        id,
        type: "code",
        ...(spec.language && { language: spec.language }),
        text: codeText(spec) ?? "",
      };
    case "divider":
      return { id, type: "divider" };
    case "table": {
      const rows = (spec.rows ?? [[""]]).map((r) => r.map(cell));
      const cols = Math.max(...rows.map((r) => r.length));
      for (const r of rows) while (r.length < cols) r.push([]);
      return { id, type: "table", header: spec.header ?? true, rows };
    }
    case "image": {
      const caption = spec.captionRuns
        ? normalize(spec.captionRuns)
        : spec.caption
          ? inline(spec.caption)
          : [];
      return {
        id,
        type: "image",
        src: spec.src!,
        ...(spec.alt && { alt: spec.alt }),
        ...(caption.length && { caption }),
      };
    }
  }
}

/** Blocks for an insert/replace op, with ids claimed (the first keeps `keep`, if given). */
function contentBlocks(
  tx: Tx,
  op: { markdown?: string; blocks?: BlockSpec[] },
  keep?: string,
): Block[] {
  if (op.blocks)
    return op.blocks.map((s, i) => specToBlock(s, claimId(tx, s.id, i === 0 ? keep : undefined)));
  const parsed = parseMarkdown(op.markdown!).blocks;
  if (!parsed.length) throw new OpFailure("invalid_markdown", `"markdown" has no blocks`);
  return parsed.map((b, i) => ({ ...b, id: claimId(tx, undefined, i === 0 ? keep : undefined) }));
}

function insertAt(tx: Tx, op: Placement): number {
  if (op.after !== undefined) return need(tx, op.after) + 1;
  if (op.before !== undefined) return need(tx, op.before);
  return tx.state.blocks.length;
}

/** Applies an update op to a block: type conversion keeps the text where it fits. */
function updated(b: Block, op: Extract<Op, { op: "update" }>): Block {
  const to = op.type ?? b.type;
  const errs = fieldsFor(to, op as Record<string, unknown>, `block "${b.id}"`, true);
  if (errs.length) throw new OpFailure("invalid_field", errs[0]!);
  const given = textOf(to === "code" ? {} : op);
  const oldRuns: Run[] = isTextBlock(b)
    ? b.runs
    : b.type === "code"
      ? b.text
        ? [{ text: b.text }]
        : []
      : b.type === "image"
        ? (b.caption ?? [])
        : [];
  const runs = given ?? oldRuns;
  const level = (op.level ?? ("level" in b ? b.level : undefined)) as number | undefined;
  const conv = (what: string) =>
    new OpFailure(
      "invalid_type_change",
      `cannot turn ${b.type} "${b.id}" into ${to}${what}; use replace to swap the block`,
    );
  switch (to) {
    case "heading":
    case "paragraph":
    case "quote":
    case "bullet":
    case "number":
    case "todo": {
      if (b.type === "table") throw conv("");
      if (to === "heading") {
        const lv = op.level ?? (b.type === "heading" ? b.level : 1);
        return { id: b.id, type: "heading", level: lv as 1 | 2 | 3, runs };
      }
      if (to === "paragraph" || to === "quote") return { id: b.id, type: to, runs };
      const lv = (op.level ?? (isListBlock(b) ? b.level : 0)) as ListLevel;
      if (to === "todo")
        return {
          id: b.id,
          type: "todo",
          level: lv,
          checked: op.checked ?? (b.type === "todo" ? b.checked : false),
          runs,
        };
      return { id: b.id, type: to, level: lv, runs };
    }
    case "code": {
      if (b.type === "table" || b.type === "image") throw conv("");
      const text = codeText(op) ?? plainText(oldRuns);
      const language = op.language ?? (b.type === "code" ? b.language : undefined);
      return { id: b.id, type: "code", ...(language && { language }), text };
    }
    case "divider":
      if (b.type !== "divider" && oldRuns.length)
        throw conv(" while it has text (delete the text first)");
      if (b.type === "table") throw conv("");
      return { id: b.id, type: "divider" };
    case "table":
      if (b.type !== "table") throw conv("");
      return { ...b, header: op.header ?? b.header };
    case "image": {
      if (b.type === "table") throw conv("");
      const src = op.src ?? (b.type === "image" ? b.src : undefined);
      if (!src) throw new OpFailure("invalid_field", `turning "${b.id}" into an image needs "src"`);
      const alt = op.alt ?? (b.type === "image" ? b.alt : undefined);
      const caption =
        op.captionRuns !== undefined
          ? normalize(op.captionRuns)
          : op.caption !== undefined
            ? inline(op.caption)
            : b.type === "image"
              ? (b.caption ?? [])
              : oldRuns;
      void level;
      return {
        id: b.id,
        type: "image",
        src,
        ...(alt && { alt }),
        ...(caption.length && { caption }),
      };
    }
  }
}

/** Text containers searched by replaceText and mark. */
function searchPaths(
  tx: Tx,
  blockId: string | undefined,
): { block: Block; path: TextPath; runs: Run[] }[] {
  const blocks = blockId === undefined ? tx.state.blocks : [tx.state.blocks[need(tx, blockId)]!];
  return blocks.flatMap((block) => textPaths(block).map((p) => ({ block, ...p })));
}

/** A block with the runs at `path` replaced. */
export function withRuns(block: Block, path: TextPath, runs: Run[]): Block {
  if ("cell" in path) {
    if (block.type !== "table") return block;
    const [r, c] = path.cell;
    return {
      ...block,
      rows: block.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? runs : x)) : row)),
    };
  }
  if ("caption" in path) {
    if (block.type !== "image") return block;
    const { caption: _c, ...rest } = block;
    return runs.length ? { ...rest, caption: runs } : rest;
  }
  if (block.type === "code") return { ...block, text: plainText(runs) };
  if (isTextBlock(block)) return { ...block, runs } as TextBlock;
  return block;
}

function notFound(tx: Tx, find: string, scope: string | undefined, matchCase: boolean): OpFailure {
  const paths = searchPaths(tx, scope).map((p) => ({ id: p.block.id, text: plainText(p.runs) }));
  const near = suggestText(find, paths);
  const where = scope ? ` in "${scope}"` : "";
  return new OpFailure(
    "not_found",
    `"${find}" not found${where}.${near ? ` Closest: "${near.text}" in "${near.id}".` : ""}${matchCase ? " (matchCase is on)" : ""}`,
  );
}

function replaceBlock(tx: Tx, index: number, block: Block): void {
  if (tx.state.blocks[index] !== block) spliceBlocks(tx, index, 1, [block]);
}

type Hits = {
  index: number;
  block: Block;
  path: TextPath;
  runs: Run[];
  ranges: [number, number][];
}[];

function findHits(
  tx: Tx,
  find: string,
  scope: string | undefined,
  all: boolean,
  matchCase: boolean,
): Hits {
  const hits: Hits = [];
  for (const p of searchPaths(tx, scope)) {
    const ranges = findAll(plainText(p.runs), find, matchCase);
    if (ranges.length) hits.push({ index: blockIndex(tx, p.block.id), ...p, ranges });
  }
  if (!hits.length) throw notFound(tx, find, scope, matchCase);
  const total = hits.reduce((n, h) => n + h.ranges.length, 0);
  if (total > 1 && !all) {
    const ids = [...new Set(hits.map((h) => h.block.id))];
    throw new OpFailure(
      "ambiguous",
      `"${find}" matches ${total} times (in ${ids.slice(0, 8).join(", ")}${ids.length > 8 ? ", ..." : ""}); set "all": true${scope ? "" : ', give "block"'} or a longer "find"`,
    );
  }
  return hits;
}

/** Applies the hits' changes block by block (a block can have several paths). */
function applyHits(
  tx: Tx,
  hits: Hits,
  edit: (runs: Run[], ranges: [number, number][]) => Run[],
): void {
  for (const h of hits) {
    const index = blockIndex(tx, h.block.id);
    const current = tx.state.blocks[index]!;
    const now = textPaths(current).find((p) => JSON.stringify(p.path) === JSON.stringify(h.path))!;
    replaceBlock(tx, index, withRuns(current, h.path, edit(now.runs, h.ranges)));
  }
}

function table(tx: Tx, id: string): { index: number; block: Extract<Block, { type: "table" }> } {
  const index = need(tx, id);
  const block = tx.state.blocks[index]!;
  if (block.type !== "table")
    throw new OpFailure("not_a_table", `block "${id}" is a ${block.type}, not a table`);
  return { index, block };
}

/** Executes one validated op against the transaction's state. */
export function executeOp(tx: Tx, op: Op): void {
  switch (op.op) {
    case "insert": {
      const at = insertAt(tx, op);
      const blocks = contentBlocks(tx, op);
      spliceBlocks(tx, at, 0, blocks);
      return;
    }
    case "replace": {
      const at = need(tx, op.block);
      const blocks = contentBlocks(tx, op, op.block);
      spliceBlocks(tx, at, 1, blocks);
      return;
    }
    case "update": {
      const at = need(tx, op.block);
      replaceBlock(tx, at, updated(tx.state.blocks[at]!, op));
      return;
    }
    case "delete": {
      const [a, b] = rangeOf(tx, op);
      spliceBlocks(tx, a, b - a + 1, []);
      return;
    }
    case "move": {
      const [a, b] = rangeOf(tx, op);
      const target = (op.after ?? op.before)!;
      const t = need(tx, target);
      if (t >= a && t <= b) {
        if ((op.after !== undefined && t === b) || (op.before !== undefined && t === a)) return; // already there
        throw new OpFailure(
          "invalid_move",
          `cannot move blocks next to "${target}": it is one of the moved blocks`,
        );
      }
      const moved = tx.state.blocks.slice(a, b + 1);
      spliceBlocks(tx, a, moved.length, []);
      spliceBlocks(tx, insertAt(tx, op), 0, moved);
      return;
    }
    case "replaceText": {
      const hits = findHits(tx, op.find, op.block, op.all ?? false, op.matchCase ?? false);
      applyHits(tx, hits, (runs, ranges) => replaceRanges(runs, ranges, op.replace));
      return;
    }
    case "mark": {
      const scope = op.block;
      const hits =
        op.find === undefined
          ? searchPaths(tx, scope)
              .filter((p) => p.runs.length)
              .map((p) => ({
                index: 0,
                ...p,
                ranges: [[0, plainText(p.runs).length]] as [number, number][],
              }))
          : findHits(tx, op.find, scope, op.all ?? false, op.matchCase ?? false);
      const block = tx.state.blocks[need(tx, scope)]!;
      if (block.type === "code" || block.type === "divider")
        throw new OpFailure(
          "invalid_field",
          `block "${scope}" is a ${block.type}; marks apply to text, table and image caption text`,
        );
      applyHits(tx, hits, (runs, ranges) => {
        let out = runs;
        for (const [s, e] of ranges)
          for (const m of MARK_NAMES) if (op[m] !== undefined) out = setMark(out, s, e, m, op[m]);
        return out;
      });
      return;
    }
    case "setCell": {
      const { index, block } = table(tx, op.block);
      const rows = block.rows.length;
      const cols = block.rows[0]?.length ?? 0;
      if (op.row > rows || op.col > cols)
        throw new OpFailure(
          "out_of_range",
          `row ${op.row}, col ${op.col} is outside table "${op.block}" (${rows} rows × ${cols} cols); add rows or columns with tableRows/tableCols`,
        );
      const runs = op.runs ? normalize(op.runs) : inline(op.markdown!);
      replaceBlock(
        tx,
        index,
        withRuns(block, { block: block.id, cell: [op.row - 1, op.col - 1] }, runs),
      );
      return;
    }
    case "tableRows":
    case "tableCols": {
      const { index, block } = table(tx, op.block);
      const isRows = op.op === "tableRows";
      const size = isRows ? block.rows.length : (block.rows[0]?.length ?? 0);
      const what = isRows ? "rows" : "columns";
      const count = op.count ?? 1;
      const at = op.at - 1;
      if (op.action === "insert") {
        if (at > size)
          throw new OpFailure(
            "out_of_range",
            `"at" ${op.at} is past the end: table "${op.block}" has ${size} ${what}; use 1-${size + 1}`,
          );
      } else {
        if (at + count > size)
          throw new OpFailure(
            "out_of_range",
            `cannot delete ${what} ${op.at}-${op.at + count - 1}: table "${op.block}" has ${size} ${what}`,
          );
        if (count >= size)
          throw new OpFailure(
            "out_of_range",
            `cannot delete every ${isRows ? "row" : "column"}; delete the table block instead`,
          );
      }
      const cols = block.rows[0]?.length ?? 0;
      let rows: Run[][][];
      if (isRows)
        rows =
          op.action === "insert"
            ? [
                ...block.rows.slice(0, at),
                ...Array.from({ length: count }, () => Array.from({ length: cols }, () => [])),
                ...block.rows.slice(at),
              ]
            : block.rows.filter((_, i) => i < at || i >= at + count);
      else
        rows = block.rows.map((r) =>
          op.action === "insert"
            ? [
                ...r.slice(0, at),
                ...Array.from({ length: count }, () => [] as Run[]),
                ...r.slice(at),
              ]
            : r.filter((_, i) => i < at || i >= at + count),
        );
      replaceBlock(tx, index, { ...block, rows });
      return;
    }
    case "setTitle":
      setTitle(tx, op.title);
      return;
  }
}

export type { DocState };
