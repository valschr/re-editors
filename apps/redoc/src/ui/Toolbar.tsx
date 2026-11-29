// The top toolbar (Google Docs-like, calmer): history, block type, marks,
// lists, inserts, find. Buttons keep the editor's selection (mousedown is
// prevented) and act on the text selection or the selected blocks.

import type { JSX } from "preact";
import { type Editor, TYPE_CHOICES } from "./editor.ts";
import {
  Bold,
  Code,
  CodeXml,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Redo2,
  Search,
  Strikethrough,
  Table,
  TextQuote,
  Undo2,
} from "./icons.tsx";
import { useUi } from "./useUi.ts";

const keep = (e: Event) => e.preventDefault();

export function Toolbar({ editor }: { editor: Editor }) {
  const marks = useUi(editor, (u) => u.marks);
  const type = useUi(editor, (u) => u.blockType);
  const hasSel = useUi(editor, (u) => Boolean(u.sel));
  const canUndo = useUi(editor, (u) => u.canUndo);
  const canRedo = useUi(editor, (u) => u.canRedo);
  const inCode = type === "code";
  const btn = (
    label: string,
    shortcut: string,
    onClick: () => void,
    icon: JSX.Element,
    on = false,
    disabled = false,
  ) => (
    <button
      type="button"
      class={`dc-btn${on ? " dc-on" : ""}`}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onMouseDown={keep}
      onClick={onClick}
    >
      {icon}
    </button>
  );
  const m =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
      ? "⌘"
      : "Ctrl+";
  return (
    <div class="dc-toolbar" role="toolbar" aria-label="Formatting">
      {btn("Undo", `${m}Z`, () => editor.undo(), <Undo2 />, false, !canUndo)}
      {btn("Redo", `${m}Shift+Z`, () => editor.redo(), <Redo2 />, false, !canRedo)}
      <span class="dc-sep" />
      <select
        class="dc-type"
        aria-label="Block type"
        value={TYPE_CHOICES.some((c) => c.id === type) ? type : ""}
        disabled={!hasSel}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          if (v) editor.setType(v);
        }}
      >
        <option value="" disabled>
          {type === "table"
            ? "Table"
            : type === "image"
              ? "Image"
              : type === "divider"
                ? "Divider"
                : "Type"}
        </option>
        {TYPE_CHOICES.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <span class="dc-sep" />
      {btn("Bold", `${m}B`, () => editor.toggleMark("bold"), <Bold />, Boolean(marks.bold), inCode)}
      {btn(
        "Italic",
        `${m}I`,
        () => editor.toggleMark("italic"),
        <Italic />,
        Boolean(marks.italic),
        inCode,
      )}
      {btn(
        "Strikethrough",
        `${m}Shift+X`,
        () => editor.toggleMark("strike"),
        <Strikethrough />,
        Boolean(marks.strike),
        inCode,
      )}
      {btn(
        "Inline code",
        `${m}E`,
        () => editor.toggleMark("code"),
        <Code />,
        Boolean(marks.code),
        inCode,
      )}
      {btn("Link", `${m}K`, () => editor.openLink(), <Link />, false, inCode)}
      <span class="dc-sep" />
      {btn("Bulleted list", "- ", () => editor.setType("bullet"), <List />, type === "bullet")}
      {btn(
        "Numbered list",
        "1. ",
        () => editor.setType("number"),
        <ListOrdered />,
        type === "number",
      )}
      {btn("To-do list", "[] ", () => editor.setType("todo"), <ListTodo />, type === "todo")}
      {btn("Quote", "> ", () => editor.setType("quote"), <TextQuote />, type === "quote")}
      {btn("Code block", "```", () => editor.setType("code"), <CodeXml />, type === "code")}
      <span class="dc-sep" />
      {btn("Table", "", () => editor.insertBlock("table"), <Table />)}
      {btn("Image", "", () => editor.openImage(), <Image />)}
      {btn("Divider", "---", () => editor.insertBlock("divider"), <Minus />)}
      <span class="dc-sep" />
      {btn("Find and replace", `${m}F`, () => editor.openFind(false), <Search />)}
    </div>
  );
}
