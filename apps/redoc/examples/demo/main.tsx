import { render, type ComponentType, type Ref } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AGENT_GUIDE, createDoc, DOCX_TYPE, Redoc, type Doc, type Op } from "../../src/index.ts";
import type { RedocHandle, RedocProps } from "../../src/ui/types.ts";
// Like an app importing "@valschr/redoc/styles.css".
import "../../src/ui/styles.css";
import "./demo.css";
import { SEED } from "./seed.ts";

const Editor = Redoc as unknown as ComponentType<RedocProps & { ref?: Ref<RedocHandle> }>;

const EXAMPLES: Record<string, Op[]> = {
  "Add a section": [
    {
      op: "insert",
      after: "goals-list-3",
      markdown:
        "## Risks\n\n| Risk | Owner | Status |\n|---|---|---|\n| Supplier delay | Sam | Open |\n| Hiring | Ana | **Watch** |",
    },
  ],
  "Fix a typo": [{ op: "replaceText", find: "recieve", replace: "receive" }],
  "Bold a phrase": [{ op: "mark", block: "intro", find: "JSON operations", bold: true }],
  "Turn into to-dos": [
    { op: "update", block: "goals-list-1", type: "todo" },
    { op: "update", block: "goals-list-2", type: "todo", checked: true },
    { op: "update", block: "goals-list-3", type: "todo" },
  ],
  "Move a block": [{ op: "move", block: "quote", before: "intro" }],
  "Invalid op": [{ op: "replaceText", find: "Revenu grow", replace: "x" }],
};

// ------------------------------------------------ browser persistence
// The document is saved as a snapshot in localStorage after every change, so
// the hosted demo keeps edits across reloads. Nothing leaves the browser.

const STORE = "redoc-demo:doc:v1";
const THEME = "redoc-demo:theme";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // blocked (private mode, sandboxed frame)
  }
}

/** The example document, loaded from a snapshot so Cmd/Ctrl+Z cannot undo it away. */
function seededDoc(): Doc {
  const draft = createDoc();
  const res = draft.apply(SEED);
  if (!res.ok) console.error("seed failed", res.errors);
  return createDoc(draft.snapshot());
}

function initialDoc(): { doc: Doc; restored: boolean } {
  const saved = storage()?.getItem(STORE);
  if (saved) {
    try {
      return { doc: createDoc(JSON.parse(saved)), restored: true };
    } catch (e) {
      console.warn("Saved document could not be loaded; starting fresh.", e);
    }
  }
  return { doc: seededDoc(), restored: false };
}

type SaveState = "restored" | "fresh" | "saved" | "too-large" | "unavailable";
const SAVE_TEXT: Record<SaveState, string> = {
  restored: "Restored from this browser",
  fresh: "Changes are saved in this browser",
  saved: "Saved in this browser",
  "too-large": "Too large to save: changes are not kept",
  unavailable: "Browser storage is unavailable",
};

function useAutosave(doc: Doc, initial: SaveState): SaveState {
  const [state, setState] = useState<SaveState>(storage() ? initial : "unavailable");
  useEffect(() => {
    const store = storage();
    if (!store) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      try {
        store.setItem(STORE, JSON.stringify(doc.snapshot()));
        setState("saved");
      } catch {
        setState("too-large"); // quota exceeded (large images); the last good copy stays
      }
    };
    const off = doc.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [doc]);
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
  const init = useMemo(initialDoc, []);
  const [doc, setDoc] = useState(init.doc);
  const saveState = useAutosave(doc, init.restored ? "restored" : "fresh");
  const ref = useRef<RedocHandle>(null);
  const [ops, setOps] = useState(json(EXAMPLES["Add a section"]));
  const [output, setOutput] = useState<{ text: string; error: boolean } | null>(null);
  const [dark, setDark] = useState(() => {
    const t = storage()?.getItem(THEME);
    const on = t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.classList.toggle("dark", on);
    return on;
  });

  const run = (list: Op[]) => {
    const handle = ref.current;
    if (!handle) return;
    const result = handle.apply(list, { origin: "agent" });
    if (result.ok) handle.flash(result.changed);
    setOutput({ text: json(result), error: !result.ok });
  };
  const runText = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(ops);
    } catch (e) {
      return setOutput({ text: `Invalid JSON: ${(e as Error).message}`, error: true });
    }
    run((Array.isArray(parsed) ? parsed : [parsed]) as Op[]);
  };
  const exportDocx = async () => {
    try {
      const bytes = await doc.toDOCX();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: DOCX_TYPE }));
      a.download = `${doc.title || "document"}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      setOutput({ text: (e as Error).message, error: true });
    }
  };
  const toggleTheme = () => {
    const on = !dark;
    setDark(on);
    document.documentElement.classList.toggle("dark", on);
    storage()?.setItem(THEME, on ? "dark" : "light");
  };
  const reset = () => {
    if (!confirm("Replace the document with the example? Your changes in this browser are lost."))
      return;
    storage()?.removeItem(STORE);
    setDoc(seededDoc());
    setOutput(null);
  };

  return (
    <div class="demo">
      <header class="demo-header">
        <strong>re/doc</strong>
        <span class="muted">agent-first document editor</span>
        <span
          class={`demo-save${saveState === "too-large" || saveState === "unavailable" ? " warn" : ""}`}
        >
          {SAVE_TEXT[saveState]}
        </span>
        <span class="spacer" />
        <button type="button" class="btn" onClick={exportDocx}>
          Export .docx
        </button>
        <button type="button" class="btn" onClick={reset}>
          Reset
        </button>
        <button type="button" class="btn" onClick={toggleTheme} aria-pressed={dark}>
          {dark ? "Light" : "Dark"}
        </button>
        {REPO_URL && (
          <a class="btn" href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        )}
      </header>
      <main class="demo-main">
        <div class="demo-editor">
          <Editor key={doc.id} doc={doc} ref={ref} height="100%" />
        </div>
        <aside class="demo-panel" aria-label="Agent console">
          <h2>Agent console</h2>
          <label for="ops">Operations (JSON), applied with origin "agent"</label>
          <div class="row wrap">
            {Object.keys(EXAMPLES).map((name) => (
              <button
                type="button"
                key={name}
                class="btn small"
                onClick={() => setOps(json(EXAMPLES[name]))}
              >
                {name}
              </button>
            ))}
          </div>
          <textarea
            id="ops"
            value={ops}
            spellcheck={false}
            onInput={(e) => setOps((e.target as HTMLTextAreaElement).value)}
          />
          <div class="row wrap">
            <button type="button" class="btn primary" onClick={runText}>
              Apply
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => setOutput({ text: ref.current?.read() ?? "", error: false })}
            >
              read()
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => setOutput({ text: json(ref.current?.outline()), error: false })}
            >
              outline()
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => setOutput({ text: doc.toMarkdown(), error: false })}
            >
              Markdown
            </button>
            <button type="button" class="btn" onClick={() => ref.current?.undo()}>
              Undo
            </button>
          </div>
          {output && <pre class={`out${output.error ? " error" : ""}`}>{output.text}</pre>}
          <details>
            <summary>AGENT_GUIDE (system prompt)</summary>
            <pre class="out">{AGENT_GUIDE}</pre>
          </details>
        </aside>
      </main>
    </div>
  );
}

render(<App />, document.getElementById("app")!);
