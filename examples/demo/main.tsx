import { render, type ComponentType, type Ref } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import {
  AGENT_GUIDE,
  createWorkbook,
  Spreadsheet,
  type ApplyResult,
  type Op,
  type Workbook,
} from "../../src/index.ts";
import type { SpreadsheetHandle, SpreadsheetProps } from "../../src/ui/types.ts";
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

const json = (v: unknown, max = 20_000) => {
  const text = JSON.stringify(v, null, 2) ?? "undefined";
  return text.length > max
    ? `${text.slice(0, max)}\n… (${text.length - max} more characters)`
    : text;
};

function App() {
  const wb = useMemo(seededWorkbook, []);
  const ref = useRef<SpreadsheetHandle>(null);
  // The ref is the agent surface; the workbook is the same object underneath.
  const target = () => ref.current ?? wb;

  const [ops, setOps] = useState(json(EXAMPLES["Set values"]));
  const [output, setOutput] = useState<{ text: string; error: boolean } | null>(null);
  const [range, setRange] = useState("Budget!A1:F7");
  const [dark, setDark] = useState(false);

  const show = (value: unknown, error = false) => setOutput({ text: json(value), error });
  const run = (list: Op[]) => {
    let result: ApplyResult;
    try {
      result = target().apply(list);
    } catch (e) {
      return show({ thrown: (e as Error).message }, true);
    }
    show(result, !result.ok || result.formulaErrors.length > 0);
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
      const result = target().apply([
        { op: "addTab", name },
        { op: "set", range: "A1", values },
      ]);
      const ms = Math.round(performance.now() - t0);
      show({ ok: result.ok, tab: name, cells: 2_500_000, applyMs: ms }, !result.ok);
    }, 30);
  };
  const toggleDark = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    setDark(next);
  };

  return (
    <div class="demo">
      <header class="demo-header">
        <strong>resheet</strong>
        <span class="muted">playground</span>
        <button class="btn" onClick={toggleDark}>
          {dark ? "Light mode" : "Dark mode"}
        </button>
      </header>
      <main class="demo-main">
        <section class="demo-sheet">
          <Sheet workbook={wb} height="100%" ref={ref} />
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
            <button class="btn" onClick={() => show({ undone: target().undo() })}>
              Undo
            </button>
            <button class="btn" onClick={() => show({ redone: target().redo() })}>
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
