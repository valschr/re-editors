// Formula engine public surface. core/ relies on createEngine, rewriteFormula
// and shiftFormula; the rest serves the UI (highlighting, autocomplete) and docs.

export type {
  CellKey,
  CreateEngine,
  EngineOptions,
  FormulaEngine,
  StructuralEdit,
} from "./types.ts";
export { createEngine } from "./engine.ts";
export { referencedRanges, rewriteFormula, shiftFormula, type RangeRef } from "./rewrite.ts";
export { tokenize, type Token, type TokenType } from "./tokenizer.ts";
export { parseFormula, type Node as FormulaNode } from "./parser.ts";
export { FUNCTION_NAMES } from "./functions.ts";
