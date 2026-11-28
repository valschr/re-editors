import { render, type ComponentType, type Ref } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  AGENT_GUIDE,
  createWorkbook,
  diffSnapshots,
  Spreadsheet,
  type ApplyResult,
  type Op,
  type Workbook,
} from "../../src/index.ts";
import type { SpreadsheetHandle, SpreadsheetProps } from "../../src/ui/types.ts";
// Like an app importing "@valschr/resheet/styles.css" (a production build drops CSS
// imported only for side effects by src/index.ts).
import "../../src/ui/styles.css";
import "../../src/ui/chrome.css";
import "./demo.css";
import { SEED } from "./seed.ts";

// Typed against the UI contract (src/ui/types.ts), which includes the ref handle.
const Sheet = Spreadsheet as unknown as ComponentType<
  SpreadsheetProps & { ref?: Ref<SpreadsheetHandle> }
>;

const EXAMPLES: Record<string, Op[]> = {
  "Add tab": [
    { op: "addTab", name: "Q3" },
    {
      op: "set",
      range: "A1",
      values: [
        ["Month", "Revenue", "Spend", "Net"],
        ["Jul", 12000, 8000, "=B2-C2"],
        ["Aug", 13500, 8800, "=B3-C3"],
        ["Sep", 12800, 9100, "=B4-C4"],
        ["Total", "=SUM(B2:B4)", "=SUM(C2:C4)", "=SUM(D2:D4)"],
      ],
    },
    { op: "format", range: "A1:D1", bold: true },
  ],
  "Set values": [
    {
      op: "set",
      range: "Tasks!A10:H10",
      values: [
        ["Signage", "Lee", { tags: ["open"] }, { tags: ["print"] }, 2, 65, "=E10*F10", false],
      ],
    },
  ],
  "Filter open": [{ op: "filter", tab: "Tasks", column: "C", hasTag: "open" }],
  "Sort by cost": [{ op: "sort", tab: "Tasks", column: "G", dir: "desc" }],
  "Clear view": [
    { op: "clearFilter", tab: "Tasks" },
    { op: "sort", tab: "Tasks", column: null },
  ],
  "Formula error": [{ op: "set", range: "Budget!B12", values: [["=B2/0"], ["=SUMM(B2:B6)"]] }],
  "Invalid op": [{ op: "set", range: "Budgte!A1", values: [[1]] }],
};

function seededWorkbook(): Workbook {
  const wb = createWorkbook();
  const result = wb.apply(SEED);
  if (!result.ok) console.error("seed failed", result.errors);
  wb.setActiveTab("Tasks");
  return wb;
}

// ------------------------------------------------ browser persistence
// The workbook is saved as a snapshot in localStorage after every change, so
// the hosted demo keeps edits across reloads. Nothing leaves the browser.

const STORE = "resheet-demo:workbook:v1";
const THEME = "resheet-demo:theme";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // blocked (private mode, sandboxed frame)
  }
}

function initialWorkbook(): { wb: Workbook; restored: boolean } {
  const saved = storage()?.getItem(STORE);
  if (saved) {
    try {
      return { wb: createWorkbook(saved), restored: true };
    } catch (e) {
      console.warn("Saved workbook could not be loaded; starting fresh.", e);
    }
  }
  return { wb: seededWorkbook(), restored: false };
}

type SaveState = "restored" | "fresh" | "saved" | "too-large" | "unavailable";

/**
 * Above this many cells autosave pauses: serialising millions of cells after
 * every edit stalls the page, and browsers cap localStorage at about 5 MB.
 */
const SAVE_MAX_CELLS = 100_000;

function cellCount(wb: Workbook): number {
  let n = 0;
  for (const sheet of wb.state.sheets) for (const row of sheet.rows.values()) n += row.size;
  return n;
}

const SAVE_TEXT: Record<SaveState, string> = {
  restored: "Restored from this browser",
  fresh: "Changes are saved in this browser",
  saved: "Saved in this browser",
  "too-large": "Too large to save: changes are not kept",
  unavailable: "Browser storage is unavailable",
};

/** Saves a snapshot shortly after each change; stops when storage is full. */
function useAutosave(wb: Workbook, initial: SaveState): SaveState {
  const [state, setState] = useState<SaveState>(storage() ? initial : "unavailable");
  useEffect(() => {
    const store = storage();
    if (!store) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let full = false;
    const save = () => {
      if (cellCount(wb) > SAVE_MAX_CELLS) {
        full = true;
        setState("too-large");
        return;
      }
      try {
        store.setItem(STORE, JSON.stringify(wb.snapshot()));
        full = false;
        setState("saved");
      } catch {
        // Quota exceeded: the last good copy stays; retried after the next change.
        full = true;
        setState("too-large");
      }
    };
    const off = wb.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(save, full ? 2000 : 400);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [wb]);
  return state;
}

const REPO_URL = import.meta.env.VITE_REPO_URL ?? "";

const json = (v: unknown, max = 20_000) => {
  const text = JSON.stringify(v, null, 2) ?? "undefined";
  return text.length > max
    ? `${text.slice(0, max)}\n… (${text.length - max} more characters)`
    : text;
};

function App() {
  const init = useMemo(initialWorkbook, []);
  const wb = init.wb;
  const saveState = useAutosave(wb, init.restored ? "restored" : "fresh");
  const ref = useRef<SpreadsheetHandle>(null);
  // The ref is the agent surface; the workbook is the same object underneath.
  const target = () => ref.current ?? wb;

  const [ops, setOps] = useState(json(EXAMPLES["Set values"]));
  const [output, setOutput] = useState<{ text: string; error: boolean } | null>(null);
  const [range, setRange] = useState("Budget!A1:F7");
  const [dark, setDark] = useState(() => {
    const t = storage()?.getItem(THEME);
    const on = t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.classList.toggle("dark", on);
    return on;
  });

  const show = (value: unknown, error = false) => setOutput({ text: json(value), error });
  const run = (list: Op[]) => {
    let result: ApplyResult;
    try {
      const before = target().snapshot();
      // Tagged "agent": the sheet's own Ctrl+Z (undoScope "user") leaves these edits alone.
      result = target().apply(list, { origin: "agent" });
      if (result.ok) {
        const t = target();
        if ("flash" in t) t.flash(result.changed);
        const d = diffSnapshots(before, target().snapshot());
        const diff = {
          cells: d.cells.length,
          ...(d.addedTabs.length && { addedTabs: d.addedTabs }),
          ...(d.removedTabs.length && { removedTabs: d.removedTabs }),
          ...(d.renamedTabs.length && { renamedTabs: d.renamedTabs }),
          ...(d.settings.length && { settings: d.settings }),
        };
        return show({ ...result, diff }, result.formulaErrors.length > 0);
      }
    } catch (e) {
      return show({ thrown: (e as Error).message }, true);
    }
    show(result, true);
  };
  const apply = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(ops);
    } catch (e) {
      return show({ parseError: (e as Error).message }, true);
    }
    run(parsed as Op[]);
  };
  const read = () => {
    try {
      show(target().read(range));
    } catch (e) {
      show({ thrown: (e as Error).message }, true);
    }
  };
  const loadBig = () => {
    show("Building 50,000 × 50 cells…");
    setTimeout(() => {
      const values: (string | number)[][] = [];
      for (let r = 0; r < 50_000; r++) {
        const row: (string | number)[] = [];
        for (let c = 0; c < 50; c++) row.push(c === 0 ? `Row ${r + 1}` : (r * 7 + c * 13) % 1000);
        values.push(row);
      }
      const name = wb.getSheet("Big") ? `Big${wb.state.sheets.length}` : "Big";
      const t0 = performance.now();
      // applyAsync works in 5 ms slices, so the page keeps responding while it runs.
      show("Applying 2,500,000 cells in slices (the page stays responsive)…");
      void target()
        .applyAsync(
          [
            { op: "addTab", name },
            { op: "set", range: "A1", values },
          ],
          { origin: "agent" },
        )
        .then((result) => {
          const ms = Math.round(performance.now() - t0);
          show({ ok: result.ok, tab: name, cells: 2_500_000, applyMs: ms }, !result.ok);
        });
    }, 30);
  };
  const toggleDark = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try {
      storage()?.setItem(THEME, next ? "dark" : "light");
    } catch {
      // ignore
    }
    setDark(next);
  };
  const reset = () => {
    if (!confirm("Discard your changes and restore the example workbook?")) return;
    try {
      storage()?.removeItem(STORE);
    } catch {
      // ignore
    }
    location.reload();
  };

  return (
    <div class="demo">
      <header class="demo-header">
        <strong>resheet</strong>
        <span class="muted">playground</span>
        <span
          class={`demo-save${saveState === "too-large" || saveState === "unavailable" ? " warn" : ""}`}
          role="status"
          title="The workbook is stored in this browser's localStorage. Nothing is uploaded."
        >
          {SAVE_TEXT[saveState]}
        </span>
        <span class="spacer" />
        <button class="btn" onClick={reset} title="Discard changes and restore the example">
          Reset
        </button>
        <button class="btn" onClick={toggleDark}>
          {dark ? "Light mode" : "Dark mode"}
        </button>
        {REPO_URL && (
          <a class="btn" href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        )}
      </header>
      <main class="demo-main">
        <section class="demo-sheet">
          <Sheet workbook={wb} height="100%" ref={ref} undoScope="user" />
        </section>
        <aside class="demo-panel">
          <h2>Agent console</h2>
          <label for="ops">Operations (JSON array)</label>
          <textarea
            id="ops"
            value={ops}
            onInput={(e) => setOps(e.currentTarget.value)}
            spellcheck={false}
          />
          <div class="row">
            <button class="btn primary" onClick={apply}>
              Apply
            </button>
            <button
              class="btn"
              onClick={() => show({ undone: target().undo({ origin: "agent" }) })}
            >
              Undo
            </button>
            <button
              class="btn"
              onClick={() => show({ redone: target().redo({ origin: "agent" }) })}
            >
              Redo
            </button>
          </div>
          <div class="row wrap">
            {Object.entries(EXAMPLES).map(([label, list]) => (
              <button
                key={label}
                class="btn small"
                title="Load into the editor and apply"
                onClick={() => {
                  setOps(json(list));
                  run(list);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <label for="range">Read range</label>
          <div class="row">
            <input id="range" value={range} onInput={(e) => setRange(e.currentTarget.value)} />
            <button class="btn" onClick={read}>
              Read
            </button>
            <button class="btn" onClick={() => show(target().snapshot())}>
              Snapshot
            </button>
          </div>
          <button class="btn" onClick={loadBig}>
            Load 50,000 rows
          </button>
          <pre class={output?.error ? "out error" : "out"}>
            {output?.text ?? "Results appear here."}
          </pre>
          <details>
            <summary>AGENT_GUIDE (paste into a system prompt)</summary>
            <pre class="out">{AGENT_GUIDE}</pre>
          </details>
        </aside>
      </main>
    </div>
  );
}

render(<App />, document.getElementById("app")!);
