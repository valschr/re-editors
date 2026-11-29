// Floating UI: slash menu, selection toolbar, link and image popovers, find
// bar, and the table bar. Each subscribes to the slice of editor state it shows.

import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { safeHref } from "../core/html.ts";
import type { Editor, Rect, UiState } from "./editor.ts";
import { filterSlash, readDataUrl } from "./editor.ts";
import {
  Bold,
  ChevronDown,
  ChevronUp,
  Code,
  ExternalLink,
  Italic,
  Link,
  Strikethrough,
  Trash2,
  Unlink,
  Upload,
  X,
} from "./icons.tsx";
import { useUi } from "./useUi.ts";

const keep = (e: Event) => e.preventDefault();

/** Absolute position under (or above) a rect, inside the page. */
function below(r: Rect, offset = 6): Record<string, string> {
  return { top: `${r.bottom + offset}px`, left: `${Math.max(0, r.left)}px` };
}

export function SlashMenu({ editor }: { editor: Editor }) {
  const slash = useUi(editor, (u) => u.slash);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".dc-active")?.scrollIntoView?.({ block: "nearest" });
  }, [slash?.index]);
  if (!slash) return null;
  const items = filterSlash(slash.query);
  return (
    <div
      class="dc-pop dc-slash"
      style={below(slash.rect)}
      role="listbox"
      aria-label="Block types"
      ref={list}
      onMouseDown={keep}
    >
      {items.length ? (
        items.map((item, i) => (
          <button
            type="button"
            key={item.id}
            role="option"
            aria-selected={i === slash.index}
            class={`dc-item${i === slash.index ? " dc-active" : ""}`}
            onMouseEnter={() => editor.set({ slash: { ...slash, index: i } })}
            onClick={() => editor.runSlash(item)}
          >
            <span>{item.label}</span>
            {item.hint && <kbd>{item.hint}</kbd>}
          </button>
        ))
      ) : (
        <div class="dc-empty-note">No matches</div>
      )}
    </div>
  );
}

export function FloatingToolbar({ editor }: { editor: Editor }) {
  const floating = useUi(editor, (u) => u.floating);
  const marks = useUi(editor, (u) => u.marks);
  const hidden = useUi(editor, (u) => Boolean(u.link?.mode === "edit" || u.slash));
  if (!floating || hidden || editor.readOnly) return null;
  const btn = (label: string, on: boolean | undefined, onClick: () => void, icon: JSX.Element) => (
    <button
      type="button"
      class={`dc-btn${on ? " dc-on" : ""}`}
      title={label}
      aria-label={label}
      aria-pressed={Boolean(on)}
      onMouseDown={keep}
      onClick={onClick}
    >
      {icon}
    </button>
  );
  const style = {
    top: `${Math.max(0, floating.top - 42)}px`,
    left: `${Math.max(0, floating.left)}px`,
  };
  return (
    <div class="dc-pop dc-float" style={style} role="toolbar" aria-label="Text formatting">
      {btn("Bold", marks.bold, () => editor.toggleMark("bold"), <Bold />)}
      {btn("Italic", marks.italic, () => editor.toggleMark("italic"), <Italic />)}
      {btn("Strikethrough", marks.strike, () => editor.toggleMark("strike"), <Strikethrough />)}
      {btn("Code", marks.code, () => editor.toggleMark("code"), <Code />)}
      {btn("Link", false, () => editor.openLink(), <Link />)}
    </div>
  );
}

export function LinkPopover({ editor }: { editor: Editor }) {
  const link = useUi(editor, (u) => u.link);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (link?.mode === "edit") {
      setValue(link.href);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [link?.mode, link?.start, link?.end, link?.href]);
  if (!link) return null;
  if (link.mode === "view") {
    const href = safeHref(link.href);
    return (
      <div class="dc-pop dc-link" style={below(link.rect)} onMouseDown={keep}>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" class="dc-link-url">
            {link.href}
          </a>
        ) : (
          <span class="dc-link-url">{link.href}</span>
        )}
        {!editor.readOnly && (
          <>
            <button
              type="button"
              class="dc-btn"
              title="Edit link"
              aria-label="Edit link"
              onClick={() => editor.set({ link: { ...link, mode: "edit" } })}
            >
              <Link />
            </button>
            <button
              type="button"
              class="dc-btn"
              title="Remove link"
              aria-label="Remove link"
              onClick={() => editor.setLink(link.path, link.start, link.end, null)}
            >
              <Unlink />
            </button>
          </>
        )}
      </div>
    );
  }
  const submit = (e: Event) => {
    e.preventDefault();
    const href = normalizeUrl(value);
    editor.setLink(link.path, link.start, link.end, href || null);
  };
  const close = () => {
    editor.set({ link: null });
    editor.select({ kind: "text", path: link.path, anchor: link.end, focus: link.end });
  };
  return (
    <form class="dc-pop dc-link dc-link-edit" style={below(link.rect)} onSubmit={submit}>
      <input
        ref={input}
        type="text"
        value={value}
        placeholder="Paste or type a link"
        aria-label="Link URL"
        onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      />
      <button type="submit" class="dc-text-btn">
        Apply
      </button>
      {link.href && (
        <>
          <a
            class="dc-btn"
            href={safeHref(link.href) ?? "#"}
            target="_blank"
            rel="noopener noreferrer"
            title="Open link"
            aria-label="Open link"
          >
            <ExternalLink />
          </a>
          <button
            type="button"
            class="dc-btn"
            title="Remove link"
            aria-label="Remove link"
            onClick={() => editor.setLink(link.path, link.start, link.end, null)}
          >
            <Unlink />
          </button>
        </>
      )}
    </form>
  );
}

/** Adds https:// to bare domains; keeps mailto:, tel:, # and relative links. */
export function normalizeUrl(s: string): string {
  const v = s.trim();
  if (!v) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith("#") || v.startsWith("/"))
    return safeHref(v) ?? "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  return `https://${v}`;
}

export function ImagePopover({ editor }: { editor: Editor }) {
  const image = useUi(editor, (u) => u.image);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  if (!image) return null;
  const close = () => {
    editor.set({ image: null });
    setError("");
  };
  return (
    <form
      class="dc-pop dc-image-pop"
      style={below(image.rect)}
      onSubmit={(e) => {
        e.preventDefault();
        const src = url.trim();
        if (!/^(https?:\/\/|data:image\/)/i.test(src)) return setError("Use an http(s) image URL");
        editor.insertImage(src);
        setUrl("");
        setError("");
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <button type="button" class="dc-text-btn dc-upload" onClick={() => file.current?.click()}>
        <Upload /> Upload image
      </button>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        hidden
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f)
            void readDataUrl(f).then((src) =>
              editor.insertImage(src, f.name.replace(/\.[^.]+$/, "")),
            );
        }}
      />
      <div class="dc-row">
        <input
          type="text"
          value={url}
          placeholder="or paste an image URL"
          aria-label="Image URL"
          onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
        />
        <button type="submit" class="dc-text-btn">
          Insert
        </button>
        <button type="button" class="dc-btn" aria-label="Close" title="Close" onClick={close}>
          <X />
        </button>
      </div>
      {error && <div class="dc-error">{error}</div>}
    </form>
  );
}

export function FindBar({ editor }: { editor: Editor }) {
  const find = useUi(editor, (u) => u.find);
  const [replacement, setReplacement] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const open = Boolean(find);
  useEffect(() => {
    if (open) input.current?.select();
  }, [open, find?.replace]);
  if (!find) return null;
  const count = find.matches.length;
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      editor.closeFind();
    } else if (e.key === "Enter" && e.target === input.current) {
      e.preventDefault();
      editor.findStep(e.shiftKey ? -1 : 1);
    }
  };
  return (
    <div class="dc-find" role="search" onKeyDown={keys}>
      <div class="dc-row">
        <input
          ref={input}
          type="text"
          value={find.query}
          placeholder="Find"
          aria-label="Find"
          onInput={(e) => editor.setFind({ query: (e.target as HTMLInputElement).value })}
        />
        <span class="dc-count" aria-live="polite">
          {find.query ? (count ? `${find.current + 1} of ${count}` : "No results") : ""}
        </span>
        <button
          type="button"
          class={`dc-btn dc-case${find.matchCase ? " dc-on" : ""}`}
          title="Match case"
          aria-label="Match case"
          aria-pressed={find.matchCase}
          onClick={() => editor.setFind({ matchCase: !find.matchCase })}
        >
          Aa
        </button>
        <button
          type="button"
          class="dc-btn"
          title="Previous (Shift+Enter)"
          aria-label="Previous match"
          disabled={!count}
          onClick={() => editor.findStep(-1)}
        >
          <ChevronUp />
        </button>
        <button
          type="button"
          class="dc-btn"
          title="Next (Enter)"
          aria-label="Next match"
          disabled={!count}
          onClick={() => editor.findStep(1)}
        >
          <ChevronDown />
        </button>
        {!editor.readOnly && (
          <button
            type="button"
            class="dc-text-btn"
            onClick={() => editor.setFind({ replace: !find.replace })}
            aria-expanded={find.replace}
          >
            Replace
          </button>
        )}
        <button
          type="button"
          class="dc-btn"
          title="Close (Esc)"
          aria-label="Close find"
          onClick={() => editor.closeFind()}
        >
          <X />
        </button>
      </div>
      {find.replace && !editor.readOnly && (
        <div class="dc-row">
          <input
            type="text"
            value={replacement}
            placeholder="Replace with"
            aria-label="Replace with"
            onInput={(e) => setReplacement((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                editor.replaceCurrent(replacement);
              }
            }}
          />
          <button
            type="button"
            class="dc-text-btn"
            disabled={!count}
            onClick={() => editor.replaceCurrent(replacement)}
          >
            Replace
          </button>
          <button
            type="button"
            class="dc-text-btn"
            disabled={!count}
            onClick={() => editor.replaceAll(replacement)}
          >
            Replace all
          </button>
        </div>
      )}
    </div>
  );
}

/** Row and column controls shown above a table while a cell has the caret. */
export function TableBar({ editor, id }: { editor: Editor; id: string }) {
  const active = useUi(
    editor,
    (u: UiState) => u.sel?.kind === "text" && u.sel.path.block === id && "cell" in u.sel.path,
  );
  const header = useUi(editor, () => {
    const b = editor.doc.getBlock(id);
    return b?.type === "table" && b.header;
  });
  if (!active) return null;
  const btn = (
    label: string,
    what: Parameters<Editor["tableEdit"]>[1],
    body: JSX.Element | string,
    on?: boolean,
  ) => (
    <button
      type="button"
      class={`dc-text-btn${on ? " dc-on" : ""}`}
      title={label}
      aria-label={label}
      onMouseDown={keep}
      onClick={() => editor.tableEdit(id, what)}
    >
      {body}
    </button>
  );
  return (
    <div class="dc-tablebar" contenteditable="false" role="toolbar" aria-label="Table">
      {btn("Insert row above", "rowAbove", "+ Row above")}
      {btn("Insert row below", "rowBelow", "+ Row below")}
      {btn("Insert column left", "colLeft", "+ Col left")}
      {btn("Insert column right", "colRight", "+ Col right")}
      {btn("Delete row", "deleteRow", "− Row")}
      {btn("Delete column", "deleteCol", "− Col")}
      {btn("Header row", "header", "Header", Boolean(header))}
      {btn("Delete table", "delete", <Trash2 />)}
    </div>
  );
}
