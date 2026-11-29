// Icons copied from Lucide (https://lucide.dev), inlined as Preact components.
//
// ISC License
//
// Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part
// of Feather (MIT). All other copyright (c) for Lucide are held by Lucide
// Contributors 2022.
//
// Permission to use, copy, modify, and/or distribute this software for any
// purpose with or without fee is hereby granted, provided that the above
// copyright notice and this permission notice appear in all copies.
//
// THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
// WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
// MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
// SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER
// RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF
// CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
// CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

export interface IconProps {
  size?: number;
  class?: string;
}

/**
 * Builds a 24x24 stroke icon from one path. Lucide's separate <path>, <line>,
 * <circle> and <rect> elements are merged into subpaths of a single `d`
 * (lines as M/L, circles as two arcs, rects as rounded paths); with fill="none"
 * and a stroke-only style this renders the same and keeps the bundle small.
 */
function icon(d: string) {
  return ({ size = 16, class: cls }: IconProps) => (
    <svg
      class={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

const BOX = "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z";
/** A dot of radius r at (x, y), as two arcs. */
const dot = (x: number, y: number, r = 1) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0`;

export const Undo2 = icon("M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11");
export const Redo2 = icon("m15 14 5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13");
export const Bold = icon("M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8");
export const Italic = icon("M19 4h-9M14 20H5M15 4 9 20");
export const Strikethrough = icon("M16 4H9a3 3 0 0 0-2.83 4M14 12a4 4 0 0 1 0 8H6M4 12h16");
export const Code = icon("m16 18 6-6-6-6M8 6l-6 6 6 6");
export const CodeXml = icon("m18 16 4-4-4-4M6 8l-4 4 4 4M14.5 4l-5 16");
export const Link = icon(
  "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
);
export const Unlink = icon(
  "m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07a5.006 5.006 0 0 0-6.95 0l-1.72 1.71M5.17 11.75l-1.71 1.71a5.004 5.004 0 0 0 .12 7.07a5.006 5.006 0 0 0 6.95 0l1.71-1.71M8 2v3M2 8h3M16 19v3M19 16h3",
);
export const ExternalLink = icon(
  "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
);
export const List = icon("M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13");
export const ListOrdered = icon(
  "M10 12h11M10 18h11M10 6h11M4 10h2M4 6h1v4M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
);
/** Lucide "square-check-big". */
export const ListTodo = icon(
  "M21 10.656V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12.344M9 11l3 3L22 4",
);
export const TextQuote = icon("M17 6H3M21 12H8M21 18H8M3 12v6");
export const Table = icon(`${BOX}M12 3v18M3 9h18M3 15h18`);
export const Image = icon(`${BOX}${dot(9, 9, 2)}m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21`);
export const Minus = icon("M5 12h14");
export const Plus = icon("M5 12h14M12 5v14");
export const X = icon("M18 6 6 18M6 6l12 12");
export const Search = icon("m21 21-4.34-4.34" + dot(11, 11, 8));
export const ChevronDown = icon("m6 9 6 6 6-6");
export const ChevronUp = icon("m18 15-6-6-6 6");
export const Trash2 = icon(
  "M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6",
);
export const GripVertical = icon(
  dot(9, 12) + dot(9, 5) + dot(9, 19) + dot(15, 12) + dot(15, 5) + dot(15, 19),
);
export const Upload = icon("M12 3v12m5-7-5-5-5 5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4");
