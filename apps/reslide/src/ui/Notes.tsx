// oxlint-disable react/immutability -- refs track focus and the last text this field sent
// Speaker notes for the current slide, edited as Markdown text.

import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { paragraphsToMarkdown, parseParagraphs } from "../core/markdown.ts";
import type { Slide } from "../core/model.ts";

interface Props {
  slide: Slide;
  readOnly: boolean;
  onChange: (text: string) => void;
}

export function Notes({ slide, readOnly, onChange }: Props) {
  const model = paragraphsToMarkdown(slide.notes ?? []);
  const [text, setText] = useState(model);
  const [open, setOpen] = useState(true);
  const last = useRef(model);
  const focused = useRef(false);

  // Follow changes from elsewhere (undo, an agent, another slide) unless they are our own typing.
  useLayoutEffect(() => {
    if (model !== last.current || !focused.current) {
      last.current = model;
      setText(model);
    }
  }, [model, slide.id]);

  return (
    <div class={`sl-notes${open ? "" : " closed"}`}>
      <button
        type="button"
        class="sl-notes-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Speaker notes
      </button>
      {open && (
        <textarea
          aria-label="Speaker notes"
          placeholder={readOnly ? "" : "Click to add speaker notes"}
          readOnly={readOnly}
          value={text}
          onFocus={() => (focused.current = true)}
          onBlur={() => {
            focused.current = false;
            setText(model);
          }}
          onKeyDown={(e) => e.stopPropagation()}
          onInput={(e) => {
            const v = (e.target as HTMLTextAreaElement).value;
            setText(v);
            onChange(v);
            // What the model will hold for this text (it drops blank lines), so our own
            // edit is not mistaken for a change from elsewhere.
            last.current = paragraphsToMarkdown(parseParagraphs(v));
          }}
        />
      )}
    </div>
  );
}
