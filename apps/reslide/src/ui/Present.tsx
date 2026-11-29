// Present mode: full screen, one slide at a time, hidden slides skipped.
// Arrow keys, Space, Page Up/Down and clicks move; Escape exits.

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CANVAS, type Slide } from "../core/model.ts";
import type { ThemeTokens } from "../core/themes.ts";
import { ScaledSlide } from "./render.tsx";

interface Props {
  slides: readonly Slide[];
  theme: ThemeTokens;
  /** Slide id to start at (a hidden one starts at the next shown slide). */
  start: string | null;
  onExit: (lastSlide: string | null) => void;
}

export function Present({ slides, theme, start, onExit }: Props) {
  const shown = slides.filter((s) => !s.hidden);
  const startIndex = (() => {
    const i = slides.findIndex((s) => s.id === start);
    if (i < 0) return 0;
    const next = slides.slice(i).find((s) => !s.hidden);
    return next ? shown.indexOf(next) : Math.max(0, shown.length - 1);
  })();
  const [index, setIndex] = useState(startIndex);
  const [size, setSize] = useState({ w: 1280, h: 720 });
  const ref = useRef<HTMLDivElement>(null);
  const slide = shown[Math.min(index, shown.length - 1)];
  const exit = () => onExit(slide?.id ?? null);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.focus();
    const fit = () =>
      setSize({ w: el.clientWidth || window.innerWidth, h: el.clientHeight || window.innerHeight });
    fit();
    window.addEventListener("resize", fit);
    // Full screen when the page allows it (artifacts may not); the overlay covers the window anyway.
    const req = el.requestFullscreen?.bind(el);
    let entered = false;
    if (req)
      req()
        .then(() => (entered = true))
        .catch(() => undefined);
    const onFs = () => {
      if (entered && !el.ownerDocument.fullscreenElement) exit();
    };
    el.ownerDocument.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("resize", fit);
      el.ownerDocument.removeEventListener("fullscreenchange", onFs);
      if (el.ownerDocument.fullscreenElement)
        el.ownerDocument.exitFullscreen?.().catch(() => undefined);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- mount only; exit reads the current slide when called
  }, []);

  useEffect(() => {
    if (!shown.length) exit();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- leave when the last shown slide goes away
  }, [shown.length]);

  const go = (d: number) => setIndex((i) => Math.max(0, Math.min(shown.length - 1, i + d)));
  const width = Math.min(size.w, (size.h * CANVAS.w) / CANVAS.h);

  return (
    <div
      ref={ref}
      class="sl-present"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Presentation"
      onKeyDown={(e) => {
        e.stopPropagation();
        const k = e.key;
        if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(k)) go(1);
        else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(k)) go(-1);
        else if (k === "Home") setIndex(0);
        else if (k === "End") setIndex(shown.length - 1);
        else if (k === "Escape") exit();
        else return;
        e.preventDefault();
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a")) return;
        go(e.clientX < (ref.current?.clientWidth ?? 0) / 5 ? -1 : 1);
      }}
    >
      {slide && <ScaledSlide slide={slide} theme={theme} mode="present" width={width} />}
      <div class="sl-sr" aria-live="polite">
        {slide ? `Slide ${index + 1} of ${shown.length}` : ""}
      </div>
    </div>
  );
}
