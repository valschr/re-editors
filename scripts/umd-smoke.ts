// Loads dist/resheet.umd.js into a DOM with no other scripts (as in an
// artifact page) and checks that it mounts, injects its CSS and unmounts.
// Run after `vp run build`.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

const window = new Window();
const { document } = window;
document.body.innerHTML = '<div id="app"></div>';
// Runs the bundle as a classic script would, inside the happy-dom window.
window.eval(readFileSync("dist/resheet.umd.js", "utf8"));

const Resheet = (window as unknown as { Resheet: Record<string, unknown> }).Resheet;
const fail = (msg: string): never => {
  console.error(`umd smoke: ${msg}`);
  process.exit(1);
};

if (!Resheet || typeof Resheet.mount !== "function") fail("global Resheet.mount missing");
const app = document.getElementById("app")!;
const unmount = (Resheet.mount as (el: unknown, p: object) => () => void)(app, { height: 200 });
if (!app.querySelector(".ss-root[role=grid]")) fail("component did not render");
if (!document.querySelector("style[data-resheet]")?.textContent?.includes(".ss-root"))
  fail("stylesheet was not injected");
unmount();
if (app.innerHTML !== "") fail("unmount left content behind");

console.log(`umd smoke: ok (exports: ${Object.keys(Resheet).join(", ")})`);
await window.happyDOM.close();
