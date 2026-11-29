// The document editor component. Pass `ref` (Preact 11 forwards it as a prop)
// to get a RedocHandle for driving the document from code.

import type { JSX, Ref } from "preact";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "preact/hooks";
import { createDoc, type Doc } from "../core/document.ts";
import { type Block, isListBlock, listNumbers } from "../core/model.ts";
import { BlockItem } from "./Block.tsx";
import { type BlockSel, Editor } from "./editor.ts";
import { FindBar, FloatingToolbar, ImagePopover, LinkPopover, SlashMenu } from "./menus.tsx";
import { Toolbar } from "./Toolbar.tsx";
import type { RedocHandle, RedocProps } from "./types.ts";
import { useUi } from "./useUi.ts";

const sameBlockSel = (a: BlockSel | null, b: BlockSel | null) =>
  a === b || (a?.anchor === b?.anchor && a?.focus === b?.focus);

function TitleField({
  doc,
  editor,
  readOnly,
  placeholder,
}: {
  doc: Doc;
  editor: Editor;
  readOnly: boolean;
  placeholder: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Fits the height to the text. Measured again when the width changes: the
  // first measure can run before the stylesheet applies (narrow, wrapped).
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(fit);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = 0;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0;
      if (w !== width) {
        width = w;
        fit();
      }
    });
    ro.observe(el);
    void el.ownerDocument.fonts?.ready.then(fit);
    return () => ro.disconnect();
  }, []);
  return (
    <textarea
      ref={ref}
      class="dc-title"
      rows={1}
      value={doc.title}
      placeholder={placeholder}
      aria-label="Title"
      readOnly={readOnly}
      spellcheck
      onInput={(e) => {
        const title = (e.target as HTMLTextAreaElement).value.replace(/\n/g, " ");
        editor.apply([{ op: "setTitle", title }], { mergeKey: "title" });
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || (e.key === "ArrowDown" && !e.shiftKey)) {
          e.preventDefault();
          const first = doc.blocks[0];
          if (first) editor.editBlock(first.id, false);
          else editor.focusEnd();
        }
      }}
    />
  );
}

/** Marks the block under a drag with a before/after line. */
function DropIndicator({ editor, root }: { editor: Editor; root: HTMLElement | null }) {
  const drop = useUi(editor, (u) => u.drop);
  useLayoutEffect(() => {
    if (!root || !drop) return;
    const el = root.querySelector(`[data-block-id="${drop.id.replace(/"/g, '\\"')}"]`);
    const cls = drop.side === "before" ? "dc-drop-before" : "dc-drop-after";
    el?.classList.add(cls);
    return () => el?.classList.remove(cls);
  }, [drop, root]);
  return null;
}

const NONE: ReadonlySet<string> = new Set();
const listTag = (b: Block) => (b.type === "number" ? "ol" : "ul");

export function Redoc(props: RedocProps & { ref?: Ref<RedocHandle> }) {
  const { doc: given, initialSnapshot } = props;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- initialSnapshot is read once
  const doc = useMemo(() => given ?? createDoc(initialSnapshot), [given]);
  const readOnly = Boolean(props.readOnly);
  const editor = useMemo(() => new Editor(doc, { readOnly }), []); // oxlint-disable-line react-hooks/exhaustive-deps
  editor.setDoc(doc);
  editor.readOnly = readOnly;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useLayoutEffect(() => {
    editor.attach(rootRef.current!);
    const off = doc.subscribe((e) => {
      bump(0);
      propsRef.current.onChange?.(doc.snapshot(), e.ops, {
        source: e.source,
        ...(e.origin !== undefined && { origin: e.origin }),
      });
    });
    return () => {
      off();
      editor.detach();
    };
  }, [editor, doc]);

  useLayoutEffect(() => editor.afterRender());

  useEffect(() => {
    const d = rootRef.current!.ownerDocument;
    const onSel = () => editor.syncFromDom();
    const onDown = (e: MouseEvent) => {
      const root = rootRef.current;
      const t = e.target as Node;
      if (!root || root.contains(t) || (t as Element).closest?.(".dc-pop, .dc-toolbar, .dc-find"))
        return;
      if (editor.ui.sel?.kind === "blocks") editor.set({ sel: null });
      if (editor.ui.image) editor.set({ image: null });
      if (editor.ui.link?.mode === "edit") editor.set({ link: null });
    };
    d.addEventListener("selectionchange", onSel);
    d.addEventListener("mousedown", onDown);
    const pending = timers.current;
    return () => {
      d.removeEventListener("selectionchange", onSel);
      d.removeEventListener("mousedown", onDown);
      for (const t of pending) clearTimeout(t);
      pending.clear();
    };
  }, [editor]);

  useImperativeHandle(
    props.ref ?? null,
    (): RedocHandle => ({
      get doc() {
        return doc;
      },
      apply: (ops, o) => doc.apply(ops, o),
      snapshot: () => doc.snapshot(),
      read: (o) => doc.read(o),
      outline: () => doc.outline(),
      undo: () => doc.undo(),
      redo: () => doc.redo(),
      flash(ids, o = {}) {
        const list = typeof ids === "string" ? [ids] : [...ids];
        if (!list.length) return;
        rootRef.current?.style.setProperty("--dc-flash-ms", `${o.duration ?? 1500}ms`);
        setFlashing((prev) => new Set([...prev, ...list]));
        const t = setTimeout(() => {
          timers.current.delete(t);
          setFlashing((prev) => new Set([...prev].filter((id) => !list.includes(id))));
        }, o.duration ?? 1500);
        timers.current.add(t);
      },
      select: (id) => editor.editBlock(id),
      focus: () => {
        const s = editor.ui.sel;
        if (s) editor.select(s);
        else if (doc.blocks[0]) editor.editBlock(doc.blocks[0].id, false);
        else rootRef.current?.focus();
      },
    }),
    [doc, editor],
  );

  const blockSel = useUi(editor, (u) => (u.sel?.kind === "blocks" ? u.sel : null), sameBlockSel);
  const selected: ReadonlySet<string> = blockSel ? new Set(editor.selectedIds(blockSel)) : NONE;

  const blocks = doc.blocks;
  const nums = listNumbers(blocks);
  const item = (b: Block, i: number) => (
    <BlockItem
      key={b.id}
      block={b}
      num={nums[i]!}
      selected={selected.has(b.id)}
      flash={flashing.has(b.id)}
      readOnly={readOnly}
      editor={editor}
    />
  );
  const children: JSX.Element[] = [];
  for (let i = 0; i < blocks.length;) {
    const b = blocks[i]!;
    if (!isListBlock(b)) {
      children.push(item(b, i));
      i++;
      continue;
    }
    const tag = listTag(b);
    const start = i;
    const group: JSX.Element[] = [];
    while (i < blocks.length && isListBlock(blocks[i]!) && listTag(blocks[i]!) === tag) {
      group.push(item(blocks[i]!, i));
      i++;
    }
    const List = tag;
    children.push(
      <List key={`g:${blocks[start]!.id}`} class="dc-list">
        {group}
      </List>,
    );
  }

  const h = props.height ?? "auto";
  const showToolbar = props.toolbar !== false && !readOnly;
  return (
    <div
      class={`dc-root${props.class ? ` ${props.class}` : ""}${readOnly ? " dc-ro" : ""}${h === "auto" ? " dc-auto" : ""}`}
      style={h === "auto" ? undefined : { height: typeof h === "number" ? `${h}px` : h }}
    >
      {showToolbar && <Toolbar editor={editor} />}
      <FindBar editor={editor} />
      <div class="dc-scroll">
        <div class="dc-page">
          <TitleField
            doc={doc}
            editor={editor}
            readOnly={readOnly}
            placeholder={props.titlePlaceholder ?? "Untitled"}
          />
          <div
            ref={rootRef}
            class="dc-doc"
            role="textbox"
            aria-multiline="true"
            aria-label={doc.title || "Document"}
            aria-readonly={readOnly}
            tabIndex={-1}
            onBeforeInput={(e) => editor.onBeforeInput(e as unknown as InputEvent)}
            onKeyDown={(e) => editor.onKeyDown(e)}
            onCompositionStart={(e) => editor.onCompositionStart(e)}
            onCompositionEnd={() => editor.onCompositionEnd()}
            onPaste={(e) => editor.onPaste(e)}
            onCopy={(e) => editor.onCopy(e)}
            onCut={(e) => editor.onCut(e)}
            onMouseDown={(e) => editor.onMouseDown(e)}
            onDragOver={(e) => editor.dragOver(e)}
            onDragLeave={(e) => {
              if (!rootRef.current?.contains(e.relatedTarget as Node)) editor.set({ drop: null });
            }}
            onDrop={(e) => editor.drop(e)}
            onClick={(e) => {
              // Links open with Cmd/Ctrl+click while editing, with a plain click when read-only.
              const a = (e.target as HTMLElement).closest("a");
              if (!a) return;
              e.preventDefault();
              if (readOnly || e.metaKey || e.ctrlKey)
                window.open(a.href, "_blank", "noopener,noreferrer");
            }}
          >
            {children}
            {!blocks.length && !readOnly && (
              <div
                class="dc-empty-doc"
                onMouseDown={(e) => {
                  e.preventDefault();
                  editor.focusEnd();
                }}
              >
                Start writing, or press / for commands
              </div>
            )}
          </div>
          {!readOnly && (
            <div
              class="dc-blocks-end"
              aria-hidden="true"
              onMouseDown={(e) => {
                e.preventDefault();
                editor.focusEnd();
              }}
            />
          )}
          <SlashMenu editor={editor} />
          <FloatingToolbar editor={editor} />
          <LinkPopover editor={editor} />
          <ImagePopover editor={editor} />
          <DropIndicator editor={editor} root={rootRef.current} />
        </div>
      </div>
    </div>
  );
}
