// Element renderers shared by the canvas, the slide strip and present mode, so
// they never disagree. A slide always renders at its 1920×1080 canvas size;
// callers scale it with a CSS transform.

import { memo } from "preact/compat";
import type { CSSProperties, JSX } from "preact";
import { LAYOUTS } from "../core/layouts.ts";
import { TEXT_LAYOUT } from "../core/lint.ts";
import { listNumbers } from "../core/markdown.ts";
import {
  CANVAS,
  type Element,
  isEmptyPlaceholder,
  type Paragraph,
  type Run,
  type Slide,
} from "../core/model.ts";
import { shapeLook, slideBackground, textLook } from "../core/style.ts";
import type { ThemeTokens } from "../core/themes.ts";
import { Image as ImageIcon } from "./icons.tsx";

export type RenderMode = "edit" | "thumb" | "present";

const SAFE_URL = /^(https?:|mailto:|tel:|#|\/)/i;

function runNode(r: Run, key: number): JSX.Element | string {
  let node: JSX.Element | string = r.text;
  if (r.code) node = <code>{node}</code>;
  if (r.strike) node = <s>{node}</s>;
  if (r.italic) node = <em>{node}</em>;
  if (r.bold) node = <strong>{node}</strong>;
  if (r.link)
    node = (
      <a {...(SAFE_URL.test(r.link) && { href: r.link })} target="_blank" rel="noreferrer noopener">
        {node}
      </a>
    );
  return typeof node === "string" ? node : { ...node, key };
}

/** Paragraph elements (the same structure textdom.ts writes for editing). */
export function ParagraphsView({ ps }: { ps: readonly Paragraph[] }) {
  const numbers = listNumbers(ps);
  return (
    <>
      {ps.map((p, i) => (
        <div
          key={i}
          class="sl-p"
          data-list={p.list}
          data-n={p.list === "number" ? numbers[i] : undefined}
          data-lvl={p.list ? (p.level ?? 0) : undefined}
          style={p.list ? { "--lvl": p.level ?? 0 } : undefined}
        >
          {p.runs.length ? p.runs.map(runNode) : <br />}
        </div>
      ))}
    </>
  );
}

const JUSTIFY = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

/** Text box style (padding, font, colour, alignment) for an element under a theme. */
export function textStyle(el: Element, theme: ThemeTokens): CSSProperties {
  const look = textLook(el, theme);
  return {
    padding: `${TEXT_LAYOUT.padY}px ${TEXT_LAYOUT.padX}px`,
    fontFamily: look.font.css,
    fontSize: `${look.size}px`,
    lineHeight: TEXT_LAYOUT.lineHeight,
    color: look.color,
    textAlign: look.align,
    justifyContent: JUSTIFY[look.valign],
  };
}

function placeholderPrompt(slide: Slide, el: Element): string {
  return LAYOUTS[slide.layout].placeholders.find((p) => p.role === el.placeholder)?.prompt ?? "";
}

interface ElementProps {
  slide: Slide;
  el: Element;
  theme: ThemeTokens;
  mode: RenderMode;
  /** Hide the content (the in-place editor draws it instead). */
  editing?: boolean;
}

function ElementContent({ slide, el, theme, mode, editing }: ElementProps) {
  const empty = isEmptyPlaceholder(el);
  if (empty && mode === "present") return null;
  switch (el.type) {
    case "text": {
      if (editing) return null;
      if (empty)
        return mode === "edit" ? (
          <div class="sl-text sl-prompt" style={textStyle(el, theme)}>
            <div class="sl-flow">
              <div class="sl-p">{placeholderPrompt(slide, el)}</div>
            </div>
          </div>
        ) : null;
      return (
        <div class="sl-text" style={textStyle(el, theme)}>
          <div class="sl-flow">
            <ParagraphsView ps={el.paragraphs} />
          </div>
        </div>
      );
    }
    case "image":
      if (!el.src)
        return mode === "edit" ? (
          <div class="sl-img-empty">
            <ImageIcon size={96} />
            <span>Double-click to add an image</span>
          </div>
        ) : (
          <div class="sl-img-empty" />
        );
      return (
        <img
          class="sl-img"
          src={el.src}
          alt={el.alt ?? ""}
          style={{ objectFit: el.fit }}
          draggable={false}
        />
      );
    case "shape": {
      const look = shapeLook(el, theme);
      if (el.shape === "line")
        return (
          <svg
            class="sl-line"
            width={Math.max(1, el.w)}
            height={Math.max(1, el.h)}
            aria-hidden="true"
          >
            <line
              x1={0}
              y1={0}
              x2={el.w}
              y2={el.h}
              stroke={look.stroke ?? "none"}
              stroke-width={look.strokeWidth}
              stroke-linecap="round"
            />
            {mode === "edit" && (
              <line
                class="sl-hit"
                x1={0}
                y1={0}
                x2={el.w}
                y2={el.h}
                stroke="transparent"
                stroke-width={28}
              />
            )}
          </svg>
        );
      const radius =
        el.shape === "ellipse"
          ? "50%"
          : el.shape === "rounded"
            ? `${Math.round(Math.min(el.w, el.h) * 0.1667)}px`
            : undefined;
      return (
        <div
          class="sl-shape"
          style={{
            background: look.fill ?? "transparent",
            border: look.stroke ? `${look.strokeWidth}px solid ${look.stroke}` : undefined,
            borderRadius: radius,
          }}
        >
          {!editing && el.text?.length ? (
            <div class="sl-text" style={textStyle(el, theme)}>
              <div class="sl-flow">
                <ParagraphsView ps={el.text} />
              </div>
            </div>
          ) : null}
        </div>
      );
    }
    case "table": {
      const look = textLook(el, theme);
      const header = el.header !== false;
      const st = textStyle(el, theme);
      return (
        <table
          class="sl-table"
          style={{
            fontFamily: st.fontFamily,
            fontSize: st.fontSize,
            lineHeight: st.lineHeight,
            color: look.color,
            "--sl-rule": theme.colors.muted,
            "--sl-head": theme.colors.surface,
          }}
        >
          <tbody>
            {el.cells.map((row, r) => (
              <tr key={r} class={header && r === 0 ? "sl-th" : undefined}>
                {row.map((cell, c) => (
                  <td
                    key={c}
                    data-cell={`${r}:${c}`}
                    style={{
                      padding: `${TEXT_LAYOUT.cellPadY}px ${TEXT_LAYOUT.cellPadX}px`,
                      textAlign: look.align,
                      verticalAlign: look.valign,
                    }}
                  >
                    <ParagraphsView ps={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
  }
}

export const ElementView = memo(function ElementView(
  props: ElementProps & { style?: CSSProperties | undefined },
) {
  const { el, mode } = props;
  return (
    <div
      class={`sl-el sl-${el.type}${el.type === "shape" ? ` sl-${el.shape}` : ""}${mode === "edit" && isEmptyPlaceholder(el) ? " sl-empty" : ""}`}
      data-id={el.id}
      style={Object.assign(
        { left: `${el.x}px`, top: `${el.y}px`, width: `${el.w}px`, height: `${el.h}px` },
        props.style,
      )}
    >
      <ElementContent {...props} />
    </div>
  );
});

interface SlideProps {
  slide: Slide;
  theme: ThemeTokens;
  mode: RenderMode;
  /** Element being edited in place (rendered without its text). */
  editing?: string | undefined;
  /** Per-element style overrides (drag and resize previews). */
  preview?: ReadonlyMap<string, CSSProperties> | undefined;
}

/** A whole slide at 1920×1080. */
export const SlideView = memo(function SlideView({
  slide,
  theme,
  mode,
  editing,
  preview,
}: SlideProps) {
  return (
    <div
      class={`sl-slide sl-mode-${mode}`}
      style={{
        width: `${CANVAS.w}px`,
        height: `${CANVAS.h}px`,
        background: slideBackground(slide, theme),
        color: theme.colors.text,
        fontFamily: theme.body.css,
      }}
    >
      {slide.elements.map((el) => (
        <ElementView
          key={el.id}
          slide={slide}
          el={el}
          theme={theme}
          mode={mode}
          editing={editing === el.id}
          style={preview?.get(el.id)}
        />
      ))}
    </div>
  );
});

/** A slide scaled to `width` px (thumbnails, present mode). */
export function ScaledSlide({ width, ...props }: SlideProps & { width: number }) {
  const scale = width / CANVAS.w;
  return (
    <div class="sl-scaled" style={{ width: `${width}px`, height: `${CANVAS.h * scale}px` }}>
      <div class="sl-scaler" style={{ transform: `scale(${scale})` }}>
        <SlideView {...props} />
      </div>
    </div>
  );
}
