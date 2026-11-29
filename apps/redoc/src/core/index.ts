// `@valschr/redoc/core`: the headless document (no DOM, no Preact).

export {
  createDoc,
  type ApplyOptions,
  type ApplyResult,
  type ChangeEvent,
  type Doc,
  type DocOptions,
  type Listener,
  type OutlineItem,
  type ReadOptions,
} from "./document.ts";
export type { BlockRef } from "./fluent.ts";
export {
  BLOCK_TYPES,
  blockText,
  listNumbers,
  plainText,
  type Block,
  type BlockOf,
  type BlockType,
  type DocState,
  type HeadingLevel,
  type ListLevel,
  type MarkName,
  type Marks,
  type Run,
  type TextBlock,
  type TextPath,
} from "./model.ts";
export {
  OP_NAMES,
  validateOps,
  type ApplyError,
  type BlockSpec,
  type Op,
  type OpName,
} from "./ops.ts";
export { blocksToMarkdown, inlineToMarkdown, parseInline, parseMarkdown } from "./markdown.ts";
export { blocksToHtml, htmlToBlocks, runsToHtml } from "./html.ts";
export { DOCX_TYPE, DocxError, toDOCX, type DocxOptions } from "./docx.ts";
export { type DocSnapshot, fromSnapshot, toSnapshot } from "./snapshot.ts";
export { AGENT_GUIDE } from "./guide.ts";
export { opsSchema, opsToolSchema } from "./schema.ts";
