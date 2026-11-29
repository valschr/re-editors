// Loads dist/reslide.umd.js into a DOM with no other scripts (as in an artifact
// page), mounts it, drives it through the mounted handle like an agent script
// would, and checks the CSS injection, pptx export and unmount.
// Run after `vp run build`.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import type * as ReslideModule from "../src/umd.ts";

type Reslide = typeof ReslideModule;

const window = new Window();
const { document } = window;
document.body.innerHTML = '<div id="app"></div>';
Object.assign(window, { structuredClone });
// Runs the bundle as a classic script would, inside the happy-dom window.
window.eval(readFileSync("dist/reslide.umd.js", "utf8"));

const Reslide = (window as unknown as { Reslide?: Reslide }).Reslide;
const fail = (msg: string): never => {
  console.error(`umd smoke: ${msg}`);
  process.exit(1);
};

if (!Reslide || typeof Reslide.mount !== "function") fail("global Reslide.mount missing");
const R = Reslide!;
const app = document.getElementById("app")!;
const deck = R.createDeck();
const editor = R.mount(app as unknown as Element, { deck, height: 480 });
if (!app.querySelector(".sl-root")) fail("component did not render");
if (!document.querySelector("style[data-reslide]")?.textContent?.includes(".sl-root"))
  fail("stylesheet was not injected");

// The plan's example batch, applied through the mounted component.
let result!: ReturnType<typeof editor.apply>;
try {
  result = editor.apply(
    [
      { op: "setTheme", theme: "slate" },
      {
        op: "addSlide",
        id: "cover",
        layout: "title",
        content: { title: "Q3 review", subtitle: "Finance · Oct 2026" },
      },
      {
        op: "addSlide",
        id: "numbers",
        layout: "title-body",
        content: {
          title: "Highlights",
          body: "- Revenue **+12%**\n- Costs flat\n  - Hiring paused",
        },
      },
      {
        op: "addElement",
        slide: "numbers",
        type: "shape",
        id: "badge",
        shape: "rounded",
        x: 1500,
        y: 80,
        w: 320,
        h: 96,
        fill: "accent",
        text: "On track",
      },
      { op: "setNotes", slide: "numbers", text: "Mention the hiring pause." },
    ],
    { origin: "agent" },
  );
} catch (e) {
  fail(`apply through the mounted handle threw: ${(e as Error).message}`);
}
if (!result.ok) fail(`apply failed: ${JSON.stringify(result)}`);
await window.happyDOM.waitUntilComplete();
const outline = editor.read();
if (!("slides" in outline) || outline.slides.map((s) => s.id).join() !== "cover,numbers")
  fail(`read() is wrong: ${JSON.stringify(outline)}`);
if (editor.deck !== deck) fail("handle does not expose the mounted deck");
if (app.querySelectorAll(".sl-thumb").length !== 2)
  fail("slide strip did not render two thumbnails");
if (!app.querySelector(".sl-canvas .sl-slide")?.textContent?.includes("Q3 review"))
  fail(
    `canvas did not render the first slide: ${app.querySelector(".sl-main")?.innerHTML.slice(0, 600)}`,
  );
editor.select("numbers", "badge");
await window.happyDOM.waitUntilComplete();
if (!app.querySelector(".sl-canvas .sl-slide")?.textContent?.includes("Highlights"))
  fail("select() did not show the slide");
if (!app.querySelector(".sl-box.sel")) fail("select() did not select the element");
const pptx = await deck.toPPTX();
if (pptx[0] !== 0x50 || pptx[1] !== 0x4b) fail("toPPTX did not return a zip");

editor.unmount();
if (app.innerHTML !== "") fail("unmount left content behind");

console.log(`umd smoke: ok (exports: ${Object.keys(R).join(", ")})`);
await window.happyDOM.close();
