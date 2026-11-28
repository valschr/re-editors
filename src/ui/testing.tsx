// Test helper for chrome components: a minimal UiController over a real
// workbook, and a harness that re-renders on every workbook change.

import { type ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { vi } from "vite-plus/test";
import { createWorkbook, formatCellAddress, indexToCol, type Workbook } from "../core/index.ts";
import type { ChromeProps, Selection, UiController } from "./types.ts";

export interface FakeUi extends UiController {
  selection: Selection;
  readOnly: boolean;
  focusGrid: ReturnType<typeof vi.fn<() => void>>;
  openFilterMenu: ReturnType<typeof vi.fn<(col: number, anchor: DOMRect) => void>>;
  startEdit: ReturnType<typeof vi.fn<(initialText?: string) => void>>;
}

export function fakeUi(wb: Workbook = createWorkbook(), readOnly = false): FakeUi {
  const ui: FakeUi = {
    wb,
    readOnly,
    selection: { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } },
    selectedRange() {
      const { anchor, focus, mode } = ui.selection;
      const r1 = Math.min(anchor.row, focus.row);
      const r2 = Math.max(anchor.row, focus.row);
      const c1 = Math.min(anchor.col, focus.col);
      const c2 = Math.max(anchor.col, focus.col);
      if (mode === "all") return `A:${indexToCol(wb.activeSheet.colCount - 1)}`;
      if (mode === "cols") return `${indexToCol(c1)}:${indexToCol(c2)}`;
      if (mode === "rows") return `${r1 + 1}:${r2 + 1}`;
      const a = formatCellAddress({ row: r1, col: c1 });
      const b = formatCellAddress({ row: r2, col: c2 });
      return a === b ? a : `${a}:${b}`;
    },
    apply(ops) {
      if (ui.readOnly)
        return {
          ok: false,
          errors: [{ index: -1, op: null, code: "read_only", message: "read only" }],
        };
      return wb.apply(ops);
    },
    focusGrid: vi.fn<() => void>(),
    openFilterMenu: vi.fn<(col: number, anchor: DOMRect) => void>(),
    startEdit: vi.fn<(initialText?: string) => void>(),
    undo: () => !ui.readOnly && wb.undo(),
    redo: () => !ui.readOnly && wb.redo(),
    canUndo: () => wb.canUndo(),
    canRedo: () => wb.canRedo(),
    activateTab(id) {
      wb.setActiveTab(id);
      ui.focusGrid();
    },
  };
  return ui;
}

/** Selects a cell range by 0-based coordinates. */
export function select(
  ui: FakeUi,
  r1: number,
  c1: number,
  r2 = r1,
  c2 = c1,
  mode?: Selection["mode"],
) {
  ui.selection = {
    anchor: { row: r1, col: c1 },
    focus: { row: r2, col: c2 },
    ...(mode && { mode }),
  };
}

/** Renders a chrome component and re-renders it on every workbook change. */
export function Harness({ ui, C }: { ui: UiController; C: ComponentType<ChromeProps> }) {
  const [version, setVersion] = useState(ui.wb.version);
  useEffect(() => ui.wb.subscribe(() => setVersion(ui.wb.version)), [ui]);
  return <C ui={ui} version={version} />;
}
