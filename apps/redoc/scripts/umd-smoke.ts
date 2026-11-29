// Loads dist/redoc.umd.js into a DOM with no other scripts (as in an artifact
// page), mounts it, drives it through the mounted handle like an agent script
// would, and checks the CSS injection, docx export and unmount.
// Run after `vp run build`.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import type * as RedocModule from "../src/umd.ts";

type Redoc = typeof RedocModule;

const window = new Window();
const { document } = window;
document.body.innerHTML = '<div id="app"></div>';
Object.assign(window, { structuredClone });
// Runs the bundle as a classic script would, inside the happy-dom window.
window.eval(readFileSync("dist/redoc.umd.js", "utf8"));

const Redoc = (window as unknown as { Redoc?: Redoc }).Redoc;
const fail = (msg: string): never => {
  console.error(`umd smoke: ${msg}`);
  process.exit(1);
};

if (!Redoc || typeof Redoc.mount !== "function") fail("global Redoc.mount missing");
const R = Redoc!;
const app = document.getElementById("app")!;
const doc = R.createDoc();
const editor = R.mount(app as unknown as Element, { doc, height: 400 });
if (!app.querySelector(".dc-root")) fail("component did not render");
if (!document.querySelector("style[data-redoc]")?.textContent?.includes(".dc-root"))
  fail("stylesheet was not injected");

// The plan's example batch, applied through the mounted component.
let result!: ReturnType<typeof editor.apply>;
try {
  result = editor.apply([
    { op: "setTitle", title: "Q3 review" },
    {
      op: "insert",
      markdown:
        "# Summary\n\nRevenue grew **12%** while costs stayed flat.\n\n## Next steps\n\n- [ ] Close the hiring plan\n- [ ] Send the board deck",
    },
    { op: "replaceText", find: "flat", replace: "flat (−0.4%)" },
    {
      op: "insert",
      after: "b3",
      blocks: [{ id: "risks", type: "heading", level: 2, markdown: "Risks" }],
    },
  ]);
} catch (e) {
  fail(`apply through the mounted handle threw: ${(e as Error).message}`);
}
if (!result.ok) fail(`apply failed: ${JSON.stringify(result)}`);
await new Promise((r) => setTimeout(r, 0));
if (!editor.read().includes("## Risks <!-- risks -->")) fail(`read() is wrong:\n${editor.read()}`);
if (editor.doc !== doc) fail("handle does not expose the mounted document");
if (app.querySelector("h2")?.textContent !== "Next steps") fail("headings did not render");
if (app.querySelectorAll(".dc-check").length !== 2) fail("to-do items did not render");
const docx = await doc.toDOCX();
if (docx[0] !== 0x50 || docx[1] !== 0x4b) fail("toDOCX did not return a zip");

editor.unmount();
if (app.innerHTML !== "") fail("unmount left content behind");

console.log(`umd smoke: ok (exports: ${Object.keys(R).join(", ")})`);
await window.happyDOM.close();
