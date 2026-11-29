import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vite-plus/test";
import { createDoc, Redoc, type RedocHandle } from "./index.tsx";

let root: Root | undefined;
let host: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host?.remove();
});

function mount(props: Parameters<typeof Redoc>[0]) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Redoc, props)));
}

test("mounts the Preact editor and forwards the handle", async () => {
  const ref = createRef<RedocHandle>();
  const doc = createDoc();
  mount({ doc, height: 320, ref, className: "mine" });

  const wrapper = host.querySelector("[data-redoc-react]");
  expect(wrapper?.querySelector(".dc-root.mine")).not.toBeNull();
  const handle = ref.current!;
  expect(handle.doc).toBe(doc);
  let ok = false;
  act(() => {
    ok = handle.apply({ op: "insert", markdown: "# Hello\n\n- one" }).ok;
  });
  expect(ok).toBe(true);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(host.querySelector("h1")?.textContent).toBe("Hello");
  expect(handle.read()).toBe("# Hello <!-- b1 -->\n\n- one <!-- b2 -->");
});

test("unmounting React unmounts the Preact tree", () => {
  mount({});
  expect(host.querySelector(".dc-root")).not.toBeNull();
  act(() => root!.unmount());
  root = undefined;
  expect(host.querySelector(".dc-root")).toBeNull();
});
