// Loads dist/resheet.umd.js into a DOM with no other scripts (as in an
// artifact page), mounts it, drives it through the mounted handle like an
// agent script would, and checks the CSS injection and unmount.
// Run after `vp run build`.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import type * as ResheetModule from "../src/umd.ts";

type Resheet = typeof ResheetModule;

const window = new Window();
const { document } = window;
document.body.innerHTML = '<div id="app"></div>';
// happy-dom's window lacks structuredClone (every target browser has it).
Object.assign(window, { structuredClone });
// Runs the bundle as a classic script would, inside the happy-dom window.
window.eval(readFileSync("dist/resheet.umd.js", "utf8"));

const Resheet = (window as unknown as { Resheet?: Resheet }).Resheet;
const fail = (msg: string): never => {
  console.error(`umd smoke: ${msg}`);
  process.exit(1);
};

if (!Resheet || typeof Resheet.mount !== "function") fail("global Resheet.mount missing");
const R = Resheet!;
const app = document.getElementById("app")!;
const workbook = R.createWorkbook();
const sheet = R.mount(app as unknown as Element, { workbook, height: 200 });
if (!app.querySelector(".ss-root")) fail("component did not render");
if (!document.querySelector("style[data-resheet]")?.textContent?.includes(".ss-root"))
  fail("stylesheet was not injected");

// The plan's example batch, applied through the mounted component.
const applyExample = () =>
  sheet.apply([
    { op: "addTab", name: "Budget" },
    {
      op: "set",
      range: "A1",
      values: [
        ["Item", "Cost", "Status"],
        ["Rent", 1200, { tags: ["paid"] }],
        ["Food", 450, { tags: ["open", "urgent"] }],
      ],
    },
    { op: "set", range: "B4", values: [["=SUM(B2:B3)"]] },
    { op: "format", range: "A1:C1", bold: true },
    { op: "filter", column: "C", hasTag: "open" },
  ]);
let result!: ReturnType<typeof applyExample>;
try {
  result = applyExample();
} catch (e) {
  fail(`apply through the mounted handle threw: ${(e as Error).message}`);
}
if (!result.ok) fail(`apply failed: ${JSON.stringify(result)}`);
const total = sheet.read("B4", { tab: "Budget" }).values[0]?.[0];
if (total !== 1650) fail(`B4 should be 1650, got ${JSON.stringify(total)}`);
if (sheet.workbook !== workbook) fail("handle does not expose the mounted workbook");
if (workbook.read("A1", { tab: "Budget" }).styles.A1?.bold !== true) fail("format not applied");

sheet.unmount();
if (app.innerHTML !== "") fail("unmount left content behind");

console.log(`umd smoke: ok (exports: ${Object.keys(R).join(", ")})`);
await window.happyDOM.close();
