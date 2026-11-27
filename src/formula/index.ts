// STUB — replaced by the formula engine implementation.
// Public surface that core/ relies on. Keep these signatures.
import type { CreateEngine, StructuralEdit } from "./types.ts";

export type {
  CellKey,
  CreateEngine,
  EngineOptions,
  FormulaEngine,
  StructuralEdit,
} from "./types.ts";

/** Creates the formula engine over a live workbook state. */
export const createEngine: CreateEngine = () => ({
  rebuild: () => [],
  update: () => [],
  stats: { evaluations: 0 },
});

/** Rewrites references in formula text (with leading "=") for a structural edit. */
export function rewriteFormula(formula: string, _hostSheet: string, _edit: StructuralEdit): string {
  return formula;
}

/** Shifts relative references by dRow/dCol (paste). Off-sheet references become #REF!. */
export function shiftFormula(formula: string, _dRow: number, _dCol: number): string {
  return formula;
}
