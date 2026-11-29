// `@valschr/reslide/core`: the headless deck (no DOM, no Preact).

export {
  createDeck,
  type ApplyOptions,
  type ApplyResult,
  type ChangeEvent,
  type Changed,
  type Deck,
  type DeckOptions,
  type DeckOutline,
  type ElementView,
  type Listener,
  type ReadOptions,
  type SlideView,
} from "./deck.ts";
export type { ElementHandle, SlideHandle } from "./fluent.ts";
export {
  CANVAS,
  COLOR_KEYS,
  ELEMENT_TYPES,
  LAYOUT_NAMES,
  ROLES,
  SHAPE_KINDS,
  TEXT_SIZES,
  THEME_NAMES,
  type Align,
  type Box,
  type ColorKey,
  type Element,
  type ElementType,
  type ImageEl,
  type LayoutName,
  type ListLevel,
  type Marks,
  type Paragraph,
  type PlaceholderRole,
  type Run,
  type ShapeEl,
  type ShapeKind,
  type Slide,
  type TableEl,
  type TextBox,
  type TextSize,
  type TextStyle,
  type ThemeName,
  type ThemeOverrides,
  type VAlign,
} from "./model.ts";
export {
  LIMITS,
  OP_NAMES,
  validateOps,
  type ApplyError,
  type CellInput,
  type ElementFields,
  type Op,
  type OpName,
  type SlideRef,
  type StyleInput,
  type ZMove,
} from "./ops.ts";
export { LAYOUTS, type LayoutDef, type PlaceholderDef } from "./layouts.ts";
export { THEMES, themeOf, type ThemeTokens } from "./themes.ts";
export {
  estimateTextHeight,
  lintSlide,
  MAX_WORDS,
  type Warning,
  type WarningCode,
} from "./lint.ts";
export {
  inlineToMarkdown,
  paragraphsToMarkdown,
  parseInline,
  parseParagraphs,
} from "./markdown.ts";
export { PPTX_TYPE, PptxError, toPPTX, type PptxOptions } from "./pptx.ts";
export { type DeckSnapshot, fromSnapshot, toSnapshot } from "./snapshot.ts";
export { AGENT_GUIDE } from "./guide.ts";
export { opsSchema, opsToolSchema } from "./schema.ts";
