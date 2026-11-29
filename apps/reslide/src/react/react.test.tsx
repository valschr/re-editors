import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vite-plus/test";
import { createDeck, Reslide, type ReslideHandle } from "./index.tsx";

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

function mount(props: Parameters<typeof Reslide>[0]) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Reslide, props)));
}

test("mounts the Preact editor and forwards the handle", async () => {
  const ref = createRef<ReslideHandle>();
  const deck = createDeck();
  mount({ deck, height: 320, ref, className: "mine" });

  const wrapper = host.querySelector("[data-reslide-react]");
  expect(wrapper?.querySelector(".sl-root.mine")).not.toBeNull();
  const handle = ref.current!;
  expect(handle.deck).toBe(deck);
  let ok = false;
  act(() => {
    ok = handle.apply({ op: "addSlide", id: "a", layout: "title", content: { title: "Hello" } }).ok;
  });
  expect(ok).toBe(true);
  // The Preact tree re-renders on its own schedule; give it a few turns.
  for (let i = 0; i < 5 && !host.querySelector(".sl-canvas .sl-slide"); i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  expect(host.querySelector(".sl-canvas .sl-slide")?.textContent).toContain("Hello");
  expect(handle.read()).toMatchObject({ slides: [{ id: "a", title: "Hello" }] });
});

test("unmounting React unmounts the Preact tree", () => {
  mount({});
  expect(host.querySelector(".sl-root")).not.toBeNull();
  act(() => root!.unmount());
  root = undefined;
  expect(host.querySelector(".sl-root")).toBeNull();
});
