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
/** A rounded rectangle as one path. */
const rect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}z`;

export const Undo2 = icon("M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11");
export const Redo2 = icon("m15 14 5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13");
export const Bold = icon("M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8");
export const Italic = icon("M19 4h-9M14 20H5M15 4 9 20");
export const Link = icon(
  "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
);
export const List = icon("M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13");
export const ListOrdered = icon(
  "M10 12h11M10 18h11M10 6h11M4 10h2M4 6h1v4M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
);
export const AlignLeft = icon("M21 5H3M15 12H3M17 19H3");
export const AlignCenter = icon("M21 5H3M17 12H7M19 19H5");
export const AlignRight = icon("M21 5H3M21 12H9M21 19H7");
export const Type = icon("M12 4v16M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2M9 20h6");
export const Square = icon(BOX);
export const Circle = icon(dot(12, 12, 10));
export const Shapes = icon(
  `${rect(3, 13, 8, 8, 1)}${dot(17.5, 17.5, 3.5)}M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z`,
);
export const Table = icon(`${BOX}M12 3v18M3 9h18M3 15h18`);
export const Image = icon(`${BOX}${dot(9, 9, 2)}m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21`);
export const Minus = icon("M5 12h14");
export const Plus = icon("M5 12h14M12 5v14");
export const X = icon("M18 6 6 18M6 6l12 12");
export const ChevronDown = icon("m6 9 6 6 6-6");
export const Trash2 = icon(
  "M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6",
);
export const Copy = icon(
  `${rect(8, 8, 14, 14, 2)}M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2`,
);
export const Play = icon(
  "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
);
export const Palette = icon(
  `${dot(13.5, 6.5, 0.5)}${dot(17.5, 10.5, 0.5)}${dot(8.5, 7.5, 0.5)}${dot(6.5, 12.5, 0.5)}M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 11.979 2z`,
);
export const EyeOff = icon(
  "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49M14.084 14.158a3 3 0 0 1-4.242-4.242M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143M2 2l20 20",
);
export const ArrowUp = icon("m5 12 7-7 7 7M12 19V5");
export const ArrowDown = icon("M12 5v14m7-7-7 7-7-7");
export const MoreHorizontal = icon(dot(12, 12) + dot(19, 12) + dot(5, 12));
export const LayoutTemplate = icon(
  `${rect(3, 3, 18, 7, 1)}${rect(3, 14, 9, 7, 1)}${rect(16, 14, 5, 7, 1)}`,
);
export const PaintBucket = icon(
  "m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11ZM5 2l5 5M2 13h15M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z",
);
export const StickyNote = icon(
  "M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8ZM15 3v4a2 2 0 0 0 2 2h4",
);
