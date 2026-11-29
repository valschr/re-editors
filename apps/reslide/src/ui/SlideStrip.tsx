// oxlint-disable react/immutability -- drag state and scroll position are refs/DOM updated by handlers
// Slide strip: numbered thumbnails (rendered by the shared renderer), drag to
// reorder, right-click menu. Only the thumbnails in view are rendered, so a
// 200-slide deck stays cheap.

import { memo } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Slide, slideTitle } from "../core/model.ts";
import type { ThemeTokens } from "../core/themes.ts";
import { EyeOff } from "./icons.tsx";
import { ScaledSlide } from "./render.tsx";

export const THUMB_W = 160;
const THUMB_H = (THUMB_W * 9) / 16;
/** Row height: thumbnail plus gap. */
export const ROW_H = Math.round(THUMB_H + 16);
const OVERSCAN = 4;

interface Props {
  slides: readonly Slide[];
  theme: ThemeTokens;
  current: string | null;
  onSelect: (id: string) => void;
  onMove: (id: string, index: number) => void;
  onContextMenu: (e: MouseEvent, id: string) => void;
  readOnly: boolean;
  flash: ReadonlySet<string>;
  onFocus: () => void;
}

const Thumb = memo(function Thumb(props: {
  slide: Slide;
  theme: ThemeTokens;
  index: number;
  selected: boolean;
  flash: boolean;
}) {
  const { slide, index } = props;
  const title = slideTitle(slide);
  return (
    <div
      class={`sl-thumb${props.selected ? " on" : ""}${slide.hidden ? " hidden" : ""}${props.flash ? " flash" : ""}`}
      role="option"
      id={`sl-opt-${slide.id}`}
      aria-selected={props.selected}
      aria-label={`Slide ${index + 1}${title ? `: ${title}` : ""}${slide.hidden ? " (hidden)" : ""}`}
      data-slide={slide.id}
      style={{ top: `${index * ROW_H}px` }}
    >
      <span class="sl-num">{index + 1}</span>
      <div class="sl-thumb-frame">
        <ScaledSlide slide={slide} theme={props.theme} mode="thumb" width={THUMB_W} />
        {slide.hidden && (
          <span class="sl-hidden-mark" title="Hidden in present mode">
            <EyeOff size={14} />
          </span>
        )}
      </div>
    </div>
  );
});

export function SlideStrip(props: Props) {
  const { slides, current } = props;
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const [dropAt, setDropAt] = useState<number | null>(null);
  const drag = useRef<{ id: string; from: number; y0: number; active: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = list.current!;
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight || 800 });
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the current slide in view.
  const currentIndex = slides.findIndex((s) => s.id === current);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || currentIndex < 0) return;
    const top = currentIndex * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight)
      el.scrollTop = top + ROW_H - el.clientHeight;
  }, [currentIndex]);

  const first = Math.max(0, Math.floor(view.top / ROW_H) - OVERSCAN);
  const last = Math.min(slides.length, Math.ceil((view.top + view.height) / ROW_H) + OVERSCAN);

  const rowAt = (clientY: number) => {
    const r = list.current!.getBoundingClientRect();
    return clientY - r.top + list.current!.scrollTop;
  };

  return (
    <div
      ref={list}
      class="sl-strip"
      role="listbox"
      aria-label="Slides"
      tabIndex={0}
      aria-activedescendant={current ? `sl-opt-${current}` : undefined}
      onFocus={props.onFocus}
      onScroll={(e) => {
        const el = e.currentTarget as HTMLElement;
        setView({ top: el.scrollTop, height: el.clientHeight || 800 });
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]")?.dataset.slide;
        if (!id) return;
        props.onSelect(id);
        props.onFocus();
        if (props.readOnly) return;
        drag.current = {
          id,
          from: slides.findIndex((s) => s.id === id),
          y0: e.clientY,
          active: false,
        };
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (!d.active && Math.abs(e.clientY - d.y0) < 4) return;
        d.active = true;
        const gap = Math.max(0, Math.min(slides.length, Math.round(rowAt(e.clientY) / ROW_H)));
        setDropAt(gap);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        const gap = dropAt;
        setDropAt(null);
        if (!d?.active || gap === null || gap === d.from || gap === d.from + 1) return;
        props.onMove(d.id, (gap > d.from ? gap - 1 : gap) + 1);
      }}
      onContextMenu={(e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]")?.dataset.slide;
        if (!id) return;
        e.preventDefault();
        props.onSelect(id);
        props.onContextMenu(e, id);
      }}
    >
      <div class="sl-strip-inner" style={{ height: `${slides.length * ROW_H + 8}px` }}>
        {slides.slice(first, last).map((s, k) => (
          <Thumb
            key={s.id}
            slide={s}
            theme={props.theme}
            index={first + k}
            selected={s.id === current}
            flash={props.flash.has(s.id)}
          />
        ))}
        {dropAt !== null && <div class="sl-drop" style={{ top: `${dropAt * ROW_H - 2}px` }} />}
      </div>
      {!slides.length && <div class="sl-strip-empty">No slides</div>}
    </div>
  );
}
