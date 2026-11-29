// oxlint-disable react/refs -- Editable hands its ref to h(); dom.ts owns the element's children
// Renders one block. Text containers are editable elements whose content is
// rendered from the model by dom.ts (Preact renders only the element itself).

import { Component, h } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Block, Run, TextPath } from "../core/model.ts";
import { pathKey, renderRuns } from "./dom.ts";
import type { Editor } from "./editor.ts";
import { GripVertical, Plus } from "./icons.tsx";
import { TableBar } from "./menus.tsx";

interface EditableProps {
  editor: Editor;
  tag: string;
  path: TextPath;
  content: readonly Run[] | string;
  readOnly: boolean;
  class?: string;
  placeholder?: string | undefined;
  spellcheck?: boolean;
  label?: string;
}

/** One text container. Its children belong to dom.ts, never to Preact. */
function Editable({
  editor,
  tag,
  path,
  content,
  readOnly,
  class: cls,
  placeholder,
  spellcheck,
  label,
}: EditableProps) {
  const ref = useRef<HTMLElement>(null);
  const key = pathKey(path);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    editor.containers.set(key, el);
    return () => {
      if (editor.containers.get(key) === el) editor.containers.delete(key);
    };
  }, [editor, key]);
  // Every render: renderRuns skips when the element already shows this content.
  useLayoutEffect(() => {
    if (ref.current) renderRuns(ref.current, content);
  });
  return h(tag, {
    ref,
    class: `dc-text${cls ? ` ${cls}` : ""}`,
    [`data-dc-path`]: pathKey(path),
    [`data-dc-block`]: path.block,
    contenteditable: readOnly ? "false" : "true",
    spellcheck: spellcheck ?? true,
    ...(placeholder && { "data-placeholder": placeholder }),
    ...(label && { "aria-label": label }),
  });
}

const BULLETS = ["•", "◦", "▪", "•"];
function numberLabel(n: number, level: number): string {
  if (level % 3 === 1) {
    let s = "";
    for (let x = n; x > 0; x = Math.floor((x - 1) / 26))
      s = String.fromCharCode(97 + ((x - 1) % 26)) + s;
    return `${s}.`;
  }
  if (level % 3 === 2) return `${roman(n)}.`;
  return `${n}.`;
}
function roman(n: number): string {
  const map: [number, string][] = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  for (const [v, s] of map)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return out;
}

export interface BlockProps {
  block: Block;
  /** Number shown on a numbered item. */
  num: number;
  selected: boolean;
  flash: boolean;
  readOnly: boolean;
  editor: Editor;
}

function Gutter({ editor, id }: { editor: Editor; id: string }) {
  return (
    <div class="dc-gutter" contenteditable="false">
      <button
        type="button"
        class="dc-gutter-btn"
        title="Add a block below"
        aria-label="Add a block below"
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          editor.insertParagraphAfter(id, "/");
          const sel = editor.ui.sel;
          if (sel?.kind === "text")
            editor.set({
              slash: {
                path: sel.path,
                at: 0,
                query: "",
                index: 0,
                rect: editor.rectOf(sel.path, 0, 1) ?? { top: 0, left: 0, bottom: 0, right: 0 },
              },
            });
        }}
      >
        <Plus size={16} />
      </button>
      <button
        type="button"
        class="dc-gutter-btn dc-grip"
        title="Drag to move; click to select"
        aria-label="Drag to move; click to select"
        tabIndex={-1}
        draggable
        onDragStart={(e) => editor.dragStart(e, id)}
        onClick={() => editor.select({ kind: "blocks", anchor: id, focus: id })}
      >
        <GripVertical size={16} />
      </button>
    </div>
  );
}

const PLACEHOLDERS: Record<string, string> = {
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  paragraph: "Type / for commands",
  bullet: "List",
  number: "List",
  todo: "To-do",
  quote: "Quote",
  code: "Code",
};

function BlockView({ block: b, num, selected, flash, readOnly, editor }: BlockProps) {
  const cls = `dc-block dc-${b.type}${selected ? " dc-selected" : ""}${flash ? " dc-flash" : ""}`;
  const path = { block: b.id };
  const gutter = readOnly ? null : <Gutter editor={editor} id={b.id} />;
  const common = { "data-block-id": b.id, key: b.id };
  switch (b.type) {
    case "heading": {
      const tag = `h${b.level}`;
      return (
        <div {...common} class={`${cls} dc-h${b.level}`}>
          {gutter}
          <Editable
            editor={editor}
            key={tag}
            tag={tag}
            path={path}
            content={b.runs}
            readOnly={readOnly}
            placeholder={PLACEHOLDERS[tag]}
          />
        </div>
      );
    }
    case "paragraph":
      return (
        <div {...common} class={cls}>
          {gutter}
          <Editable
            editor={editor}
            tag="p"
            path={path}
            content={b.runs}
            readOnly={readOnly}
            placeholder={PLACEHOLDERS.paragraph}
            class="dc-p"
          />
        </div>
      );
    case "quote":
      return (
        <blockquote {...common} class={cls}>
          {gutter}
          <Editable
            editor={editor}
            tag="p"
            path={path}
            content={b.runs}
            readOnly={readOnly}
            placeholder={PLACEHOLDERS.quote}
          />
        </blockquote>
      );
    case "bullet":
    case "number":
    case "todo": {
      const style = { "--dc-level": String(b.level) } as Record<string, string>;
      return (
        <li
          {...common}
          class={`${cls} dc-li${b.type === "todo" && b.checked ? " dc-checked" : ""}`}
          style={style}
          aria-level={b.level + 1}
        >
          {gutter}
          {b.type === "todo" ? (
            <span class="dc-marker" contenteditable="false">
              <input
                type="checkbox"
                class="dc-check"
                checked={b.checked}
                disabled={readOnly}
                aria-label={b.checked ? "Done" : "Not done"}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.preventDefault();
                  editor.toggleTodo(b.id);
                }}
              />
            </span>
          ) : (
            <span class="dc-marker" contenteditable="false" aria-hidden="true">
              {b.type === "number" ? numberLabel(num, b.level) : BULLETS[b.level]}
            </span>
          )}
          <Editable
            editor={editor}
            tag="div"
            path={path}
            content={b.runs}
            readOnly={readOnly}
            placeholder={PLACEHOLDERS[b.type]}
          />
        </li>
      );
    }
    case "code":
      return (
        <div {...common} class={cls}>
          {gutter}
          <Editable
            editor={editor}
            tag="pre"
            path={path}
            content={b.text}
            readOnly={readOnly}
            spellcheck={false}
            label="Code"
            placeholder={PLACEHOLDERS.code}
          />
          {readOnly ? (
            b.language && <span class="dc-lang">{b.language}</span>
          ) : (
            <input
              class="dc-lang"
              value={b.language ?? ""}
              placeholder="language"
              aria-label="Code language"
              spellcheck={false}
              onChange={(e) => {
                const language = (e.target as HTMLInputElement).value.trim();
                if (language !== (b.language ?? ""))
                  editor.apply([{ op: "update", block: b.id, language }]);
              }}
            />
          )}
        </div>
      );
    case "divider":
      return (
        <div {...common} class={cls} role="separator">
          {gutter}
          <hr />
        </div>
      );
    case "table": {
      const cols = b.rows[0]?.length ?? 0;
      return (
        <div {...common} class={cls}>
          {gutter}
          {!readOnly && <TableBar editor={editor} id={b.id} />}
          <div class="dc-table-scroll">
            <table>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {Array.from({ length: cols }, (_, c) => {
                      const Cell = b.header && r === 0 ? "th" : "td";
                      return (
                        <Cell key={c}>
                          <Editable
                            editor={editor}
                            tag="div"
                            path={{ block: b.id, cell: [r, c] }}
                            content={row[c] ?? []}
                            readOnly={readOnly}
                            class="dc-cell"
                          />
                        </Cell>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    case "image":
      return (
        <figure {...common} class={cls}>
          {gutter}
          <img src={b.src} alt={b.alt ?? ""} draggable={false} loading="lazy" />
          {(!readOnly || b.caption?.length) && (
            <Editable
              editor={editor}
              tag="figcaption"
              path={{ block: b.id, caption: true }}
              content={b.caption ?? []}
              readOnly={readOnly}
              placeholder="Write a caption"
              class="dc-caption"
            />
          )}
        </figure>
      );
  }
}

/** Re-renders only when the block object, its number or its state changed (memo without preact/compat). */
export class BlockItem extends Component<BlockProps> {
  override shouldComponentUpdate(n: BlockProps): boolean {
    const a = this.props;
    return !(
      a.block === n.block &&
      a.num === n.num &&
      a.selected === n.selected &&
      a.flash === n.flash &&
      a.readOnly === n.readOnly &&
      a.editor === n.editor
    );
  }
  render() {
    return BlockView(this.props);
  }
}
