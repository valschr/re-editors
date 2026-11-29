// Toolbar: everything an agent can do with operations, by hand.

import { LAYOUTS } from "../core/layouts.ts";
import {
  type Align,
  type Element,
  LAYOUT_NAMES,
  type LayoutName,
  SHAPE_KINDS,
  type ShapeKind,
  type Slide,
  TEXT_SIZES,
  type TextSize,
  THEME_NAMES,
  type ThemeName,
  type VAlign,
  type ZMove,
} from "../core/index.ts";
import { THEMES, type ThemeTokens } from "../core/themes.ts";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Circle,
  Image,
  Italic,
  LayoutTemplate,
  Link,
  List,
  ListOrdered,
  Minus,
  PaintBucket,
  Palette,
  Play,
  Plus,
  Redo2,
  Shapes,
  Square,
  Table,
  Trash2,
  Type,
  Undo2,
} from "./icons.tsx";
import { ColorPicker, Dropdown, MenuItem } from "./menus.tsx";

export interface ToolbarActions {
  undo: () => void;
  redo: () => void;
  addSlide: (layout: LayoutName) => void;
  insertText: () => void;
  insertShape: (shape: ShapeKind) => void;
  insertImage: () => void;
  insertTable: () => void;
  mark: (mark: "bold" | "italic") => void;
  list: (kind: "bullet" | "number") => void;
  link: () => void;
  style: (style: {
    align?: Align;
    valign?: VAlign;
    size?: TextSize;
    color?: string | null;
  }) => void;
  fill: (color: string | null) => void;
  stroke: (color: string | null) => void;
  order: (z: ZMove) => void;
  deleteSelection: () => void;
  setLayout: (layout: LayoutName) => void;
  setBackground: (color: string | null) => void;
  setTheme: (theme: ThemeName) => void;
  present: () => void;
}

interface Props {
  actions: ToolbarActions;
  theme: ThemeTokens;
  themeName: ThemeName;
  slide: Slide | undefined;
  selected: readonly Element[];
  editing: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

const SHAPE_LABEL: Record<ShapeKind, string> = {
  rect: "Rectangle",
  rounded: "Rounded rectangle",
  ellipse: "Ellipse",
  line: "Line",
};
const SIZE_LABEL: Record<TextSize, string> = {
  xs: "Extra small",
  sm: "Small",
  md: "Medium",
  lg: "Large",
  xl: "Extra large",
  "2xl": "Huge",
  title: "Title",
};

function Btn(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: preact.ComponentChildren;
}) {
  return (
    <button
      type="button"
      class="sl-btn"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

export function Toolbar(props: Props) {
  const { actions: a, selected, slide, theme } = props;
  const texty =
    props.editing ||
    selected.some((e) => e.type === "text" || e.type === "shape" || e.type === "table");
  const shapes = selected.filter((e) => e.type === "shape");
  const one =
    selected.length === 1
      ? (selected[0] as Element & { style?: { size?: TextSize; color?: string; align?: Align } })
      : undefined;
  return (
    <div class="sl-toolbar" role="toolbar" aria-label="Slide tools">
      <Btn label="Undo" onClick={a.undo} disabled={!props.canUndo}>
        <Undo2 />
      </Btn>
      <Btn label="Redo" onClick={a.redo} disabled={!props.canRedo}>
        <Redo2 />
      </Btn>
      <span class="sl-sep" />
      <Dropdown label="New slide" button={<Plus />} chevron>
        {(close) =>
          LAYOUT_NAMES.map((l) => (
            <MenuItem
              key={l}
              onSelect={() => {
                close();
                a.addSlide(l);
              }}
            >
              {LAYOUTS[l].label}
            </MenuItem>
          ))
        }
      </Dropdown>
      <Btn label="Text box" onClick={a.insertText} disabled={!slide}>
        <Type />
      </Btn>
      <Dropdown label="Shape" button={<Shapes />} chevron disabled={!slide}>
        {(close) =>
          SHAPE_KINDS.map((s) => (
            <MenuItem
              key={s}
              onSelect={() => {
                close();
                a.insertShape(s);
              }}
            >
              {s === "ellipse" ? (
                <Circle size={14} />
              ) : s === "line" ? (
                <Minus size={14} />
              ) : (
                <Square size={14} />
              )}
              {SHAPE_LABEL[s]}
            </MenuItem>
          ))
        }
      </Dropdown>
      <Btn label="Image" onClick={a.insertImage} disabled={!slide}>
        <Image />
      </Btn>
      <Btn label="Table" onClick={a.insertTable} disabled={!slide}>
        <Table />
      </Btn>
      <span class="sl-sep" />
      <Btn label="Bold" onClick={() => a.mark("bold")} disabled={!texty}>
        <Bold />
      </Btn>
      <Btn label="Italic" onClick={() => a.mark("italic")} disabled={!texty}>
        <Italic />
      </Btn>
      <Btn label="Link" onClick={a.link} disabled={!props.editing}>
        <Link />
      </Btn>
      <Btn label="Bulleted list" onClick={() => a.list("bullet")} disabled={!texty}>
        <List />
      </Btn>
      <Btn label="Numbered list" onClick={() => a.list("number")} disabled={!texty}>
        <ListOrdered />
      </Btn>
      <Dropdown
        label="Alignment"
        button={
          one?.style?.align === "center" ? (
            <AlignCenter />
          ) : one?.style?.align === "right" ? (
            <AlignRight />
          ) : (
            <AlignLeft />
          )
        }
        chevron
        disabled={!texty}
      >
        {(close) => (
          <>
            {(["left", "center", "right"] as Align[]).map((x) => (
              <MenuItem
                key={x}
                checked={one?.style?.align === x}
                onSelect={() => (close(), a.style({ align: x }))}
              >
                {x === "left" ? (
                  <AlignLeft size={14} />
                ) : x === "center" ? (
                  <AlignCenter size={14} />
                ) : (
                  <AlignRight size={14} />
                )}
                Align {x}
              </MenuItem>
            ))}
            <div class="sl-pop-sep" />
            {(["top", "middle", "bottom"] as VAlign[]).map((x) => (
              <MenuItem key={x} onSelect={() => (close(), a.style({ valign: x }))}>
                {x[0]!.toUpperCase() + x.slice(1)}
              </MenuItem>
            ))}
          </>
        )}
      </Dropdown>
      <Dropdown
        label="Text size"
        button={
          <span class="sl-size">{one?.style?.size ? SIZE_LABEL[one.style.size] : "Size"}</span>
        }
        chevron
        disabled={!texty}
      >
        {(close) =>
          TEXT_SIZES.map((s) => (
            <MenuItem
              key={s}
              checked={one?.style?.size === s}
              onSelect={() => (close(), a.style({ size: s }))}
            >
              {SIZE_LABEL[s]} <span class="sl-muted">{theme.sizes[s] / 2} pt</span>
            </MenuItem>
          ))
        }
      </Dropdown>
      <Dropdown
        label="Text colour"
        button={
          <span
            class="sl-a"
            style={{
              borderColor: one?.style?.color
                ? one.style.color.startsWith("#")
                  ? one.style.color
                  : theme.colors[one.style.color as "text"]
                : theme.colors.text,
            }}
          >
            A
          </span>
        }
        chevron
        disabled={!texty}
      >
        {(close) => (
          <ColorPicker
            theme={theme}
            value={one?.style?.color}
            onPick={(c) => (close(), a.style({ color: c }))}
          />
        )}
      </Dropdown>
      <Dropdown label="Fill" button={<PaintBucket />} chevron disabled={!shapes.length}>
        {(close) => (
          <ColorPicker
            theme={theme}
            allowNone
            value={(shapes[0] as { fill?: string })?.fill}
            onPick={(c) => (close(), a.fill(c))}
          />
        )}
      </Dropdown>
      <Dropdown label="Border" button={<Square />} chevron disabled={!shapes.length}>
        {(close) => (
          <ColorPicker
            theme={theme}
            allowNone
            value={(shapes[0] as { stroke?: string })?.stroke}
            onPick={(c) => (close(), a.stroke(c))}
          />
        )}
      </Dropdown>
      <Dropdown label="Arrange" button={<ArrowUp />} chevron disabled={!selected.length}>
        {(close) => (
          <>
            <MenuItem onSelect={() => (close(), a.order("front"))}>Bring to front</MenuItem>
            <MenuItem onSelect={() => (close(), a.order("forward"))}>Bring forward</MenuItem>
            <MenuItem onSelect={() => (close(), a.order("backward"))}>
              <ArrowDown size={14} /> Send backward
            </MenuItem>
            <MenuItem onSelect={() => (close(), a.order("back"))}>Send to back</MenuItem>
            <div class="sl-pop-sep" />
            <MenuItem danger onSelect={() => (close(), a.deleteSelection())}>
              <Trash2 size={14} /> Delete
            </MenuItem>
          </>
        )}
      </Dropdown>
      <span class="sl-sep" />
      <Dropdown label="Layout" button={<LayoutTemplate />} chevron disabled={!slide}>
        {(close) =>
          LAYOUT_NAMES.map((l) => (
            <MenuItem
              key={l}
              checked={slide?.layout === l}
              onSelect={() => (close(), a.setLayout(l))}
            >
              {LAYOUTS[l].label}
            </MenuItem>
          ))
        }
      </Dropdown>
      <Dropdown
        label="Background"
        button={
          <span
            class="sl-bg-chip"
            style={{
              background: slide?.background
                ? slide.background.startsWith("#")
                  ? slide.background
                  : theme.colors[slide.background as "surface"]
                : theme.colors.background,
            }}
          />
        }
        chevron
        disabled={!slide}
      >
        {(close) => (
          <ColorPicker
            theme={theme}
            value={slide?.background}
            onPick={(c) => (close(), a.setBackground(c))}
          />
        )}
      </Dropdown>
      <Dropdown label="Theme" button={<Palette />} chevron>
        {(close) =>
          THEME_NAMES.map((t) => (
            <MenuItem
              key={t}
              checked={props.themeName === t}
              onSelect={() => (close(), a.setTheme(t))}
            >
              <span
                class="sl-theme-chip"
                style={{
                  background: THEMES[t].colors.background,
                  color: THEMES[t].colors.text,
                  borderColor: THEMES[t].colors.accent,
                }}
              >
                Aa
              </span>
              {THEMES[t].label}
            </MenuItem>
          ))
        }
      </Dropdown>
      <span class="sl-spacer" />
      <button
        type="button"
        class="sl-btn sl-present-btn"
        title="Present (Cmd/Ctrl+Enter)"
        onClick={a.present}
        disabled={!slide}
      >
        <Play size={14} /> Present
      </button>
    </div>
  );
}
