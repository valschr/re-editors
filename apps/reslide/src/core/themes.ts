// Preset deck themes: colours, fonts and the text size scale. Slide content
// uses the deck theme, not the host page's theme, so a deck looks the same
// everywhere. Fonts are system stacks only (nothing is fetched).

import {
  type ColorKey,
  COLOR_KEYS,
  type DeckState,
  type TextSize,
  type ThemeName,
  type ThemeOverrides,
} from "./model.ts";

/** Character width classes for the overflow estimate (see lint.ts). */
export type FontClass = "sans" | "serif";

export interface ThemeFont {
  /** CSS font-family stack. */
  css: string;
  /** Typeface written to pptx (PowerPoint falls back when it is missing). */
  pptx: string;
  metrics: FontClass;
}

export interface ThemeTokens {
  name: ThemeName;
  label: string;
  colors: Record<ColorKey, string>;
  heading: ThemeFont;
  body: ThemeFont;
  /** px on the 1920×1080 canvas for each size step (1 pt = 2 px). */
  sizes: Record<TextSize, number>;
}

const SANS: ThemeFont = {
  css: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  pptx: "Arial",
  metrics: "sans",
};
const SERIF: ThemeFont = {
  css: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
  pptx: "Georgia",
  metrics: "serif",
};

/** 12, 14, 18, 24, 32, 40, 48 pt. */
const SIZES: Record<TextSize, number> = {
  xs: 24,
  sm: 28,
  md: 36,
  lg: 48,
  xl: 64,
  "2xl": 80,
  title: 96,
};

export const THEMES: Record<ThemeName, ThemeTokens> = {
  light: {
    name: "light",
    label: "Light",
    colors: {
      text: "#18181b",
      muted: "#71717a",
      accent: "#2563eb",
      background: "#ffffff",
      surface: "#f4f4f5",
    },
    heading: SANS,
    body: SANS,
    sizes: SIZES,
  },
  dark: {
    name: "dark",
    label: "Dark",
    colors: {
      text: "#fafafa",
      muted: "#a1a1aa",
      accent: "#60a5fa",
      background: "#09090b",
      surface: "#27272a",
    },
    heading: SANS,
    body: SANS,
    sizes: SIZES,
  },
  slate: {
    name: "slate",
    label: "Slate",
    colors: {
      text: "#f1f5f9",
      muted: "#94a3b8",
      accent: "#2dd4bf",
      background: "#1e293b",
      surface: "#334155",
    },
    heading: SANS,
    body: SANS,
    sizes: SIZES,
  },
  warm: {
    name: "warm",
    label: "Warm",
    colors: {
      text: "#292524",
      muted: "#78716c",
      accent: "#c2410c",
      background: "#faf7f2",
      surface: "#f0e9df",
    },
    heading: SERIF,
    body: SANS,
    sizes: SIZES,
  },
};

/** The deck's theme with its overrides applied. */
export function themeOf(deck: Pick<DeckState, "theme" | "themeOverrides">): ThemeTokens {
  const base = THEMES[deck.theme] ?? THEMES.light;
  const o = deck.themeOverrides;
  if (!o) return base;
  const colors = { ...base.colors };
  for (const k of COLOR_KEYS) if (o[k as keyof ThemeOverrides]) colors[k] = o[k]!;
  return { ...base, colors };
}

/** A colour value (theme key or #rrggbb) as #rrggbb; `fallback` when unset or "none". */
export function resolveColor(
  theme: ThemeTokens,
  value: string | undefined,
  fallback: string,
): string {
  if (!value || value === "none") return fallback;
  if (value.startsWith("#")) return value.toLowerCase();
  return theme.colors[value as ColorKey] ?? fallback;
}

/** Relative luminance of #rrggbb (WCAG). */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** Black or white, whichever reads better on `bg` (text on filled shapes). */
export const contrastText = (bg: string): string => (luminance(bg) > 0.35 ? "#18181b" : "#ffffff");
