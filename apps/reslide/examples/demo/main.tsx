import { render, type ComponentType, type Ref } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  AGENT_GUIDE,
  createDeck,
  PPTX_TYPE,
  Reslide,
  type Deck,
  type Op,
} from "../../src/index.ts";
import type { ReslideHandle, ReslideProps } from "../../src/ui/types.ts";
// Like an app importing "@valschr/reslide/styles.css".
import "../../src/ui/styles.css";
import "./demo.css";
import { SEED } from "./seed.ts";

const Editor = Reslide as unknown as ComponentType<ReslideProps & { ref?: Ref<ReslideHandle> }>;

const EXAMPLES: Record<string, Op[]> = {
  "Add a slide": [
    {
      op: "addSlide",
      id: "risks",
      layout: "title-body",
      index: 3,
      content: {
        title: "Risks",
        body: "- Supplier delay in the **South** region\n- Hiring freeze may slow Q1\n  - Mitigation: contractors",
      },
    },
    { op: "setNotes", slide: "risks", text: "Keep this short." },
  ],
  "Restyle the badge": [
    {
      op: "updateElement",
      slide: "numbers",
      element: "badge",
      fill: "#16a34a",
      style: { size: "lg" },
    },
    { op: "setText", slide: "numbers", element: "badge", text: "**Ahead**" },
  ],
  "Change layout": [{ op: "setLayout", slide: "regions", layout: "title-body" }],
  "Dark theme": [{ op: "setTheme", theme: "slate" }],
  "Overflow warning": [
    {
      op: "setText",
      slide: "cover",
      element: "subtitle",
      text: "A subtitle that is far too long for its box, so the result carries an overflow warning the agent can act on",
    },
  ],
  "Invalid op": [{ op: "setText", slide: "numbers", element: "titel", text: "x" }],
};

// ------------------------------------------------ browser persistence
// The deck is saved as a snapshot in localStorage after every change, so the
// hosted demo keeps edits across reloads. Nothing leaves the browser.

const STORE = "reslide-demo:deck:v1";
const THEME = "reslide-demo:theme";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // blocked (private mode, sandboxed frame)
  }
}

/** The example deck, loaded from a snapshot so Cmd/Ctrl+Z cannot undo it away. */
function seededDeck(): Deck {
  const draft = createDeck();
  const res = draft.apply(SEED);
  if (!res.ok) console.error("seed failed", res.errors);
  return createDeck(draft.snapshot());
}

function initialDeck(): { deck: Deck; restored: boolean } {
  const saved = storage()?.getItem(STORE);
  if (saved) {
    try {
      return { deck: createDeck(JSON.parse(saved)), restored: true };
    } catch (e) {
      console.warn("Saved deck could not be loaded; starting fresh.", e);
    }
  }
  return { deck: seededDeck(), restored: false };
}

type SaveState = "restored" | "fresh" | "saved" | "too-large" | "unavailable";
const SAVE_TEXT: Record<SaveState, string> = {
  restored: "Restored from this browser",
  fresh: "Changes are saved in this browser",
  saved: "Saved in this browser",
  "too-large": "Too large to save: changes are not kept",
  unavailable: "Browser storage is unavailable",
};

function useAutosave(deck: Deck, initial: SaveState): SaveState {
  const [state, setState] = useState<SaveState>(storage() ? initial : "unavailable");
  useEffect(() => {
    const store = storage();
    if (!store) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      try {
        store.setItem(STORE, JSON.stringify(deck.snapshot()));
        setState("saved");
      } catch {
        setState("too-large"); // quota exceeded (large images); the last good copy stays
      }
    };
    const off = deck.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [deck]);
  return state;
}

const REPO_URL = import.meta.env.VITE_REPO_URL ?? "";

const json = (v: unknown, max = 20_000) => {
  const text = JSON.stringify(v, null, 2) ?? "undefined";
  return text.length > max
    ? `${text.slice(0, max)}\n… (${text.length - max} more characters)`
    : text;
};

/** Loads http(s) images for pptx export (the browser fetch; CORS permitting). */
const loadImage = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());

function App() {
  const init = useMemo(initialDeck, []);
  const [deck, setDeck] = useState(init.deck);
  const saveState = useAutosave(deck, init.restored ? "restored" : "fresh");
  const ref = useRef<ReslideHandle>(null);
  const [ops, setOps] = useState(json(EXAMPLES["Add a slide"]));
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
    if (result.ok) {
      handle.flash(result.changed);
      const first = result.changed.slides[0];
      if (first) handle.select(first.id);
    }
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
  const exportPptx = async () => {
    try {
      const bytes = await deck.toPPTX({ loadImage });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: PPTX_TYPE }));
      a.download = `${deck.title || "deck"}.pptx`;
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
    if (!confirm("Replace the deck with the example? Your changes in this browser are lost."))
      return;
    storage()?.removeItem(STORE);
    setDeck(seededDeck());
    setOutput(null);
  };

  return (
    <div class="demo">
      <header class="demo-header">
        <strong>re/slide</strong>
        <span class="muted">agent-first slide editor</span>
        <span
          class={`demo-save${saveState === "too-large" || saveState === "unavailable" ? " warn" : ""}`}
        >
          {SAVE_TEXT[saveState]}
        </span>
        <span class="spacer" />
        <button type="button" class="btn" onClick={exportPptx}>
          Export .pptx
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
          <Editor key={deck.id} deck={deck} ref={ref} height="100%" />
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
              onClick={() => setOutput({ text: json(ref.current?.read()), error: false })}
            >
              read()
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => {
                const id = deck.read().slides[0]?.id;
                setOutput({ text: json(id ? ref.current?.read(id) : null), error: false });
              }}
            >
              read(slide 1)
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => setOutput({ text: json(ref.current?.lint()), error: false })}
            >
              lint()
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
