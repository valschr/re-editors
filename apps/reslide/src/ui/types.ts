import type {
  ApplyOptions,
  ApplyResult,
  Deck,
  DeckOutline,
  ReadOptions,
  SlideView,
} from "../core/deck.ts";
import type { Warning } from "../core/lint.ts";
import type { Op, SlideRef } from "../core/ops.ts";
import type { DeckSnapshot } from "../core/snapshot.ts";

/**
 * Imperative handle exposed through the Reslide `ref` (the agent's and host's
 * channel). It is not limited by `readOnly`: apply, undo and redo here change
 * the deck even when people cannot edit it.
 */
export interface ReslideHandle {
  readonly deck: Deck;
  /** Applies ops; pass `{ origin: "agent" }` so change events can tell agent edits apart. */
  apply(ops: Op[] | Op, opts?: ApplyOptions): ApplyResult;
  snapshot(): DeckSnapshot;
  /** One slide with Markdown text, or the deck outline (see Deck.read). */
  read(slide?: SlideRef, opts?: ReadOptions): SlideView | DeckOutline;
  lint(slide?: SlideRef): Warning[];
  /** Starts present mode at a slide (default: the current one). */
  present(slide?: SlideRef): void;
  undo(): boolean;
  redo(): boolean;
  /** Shows a slide in the editor and optionally selects one of its elements. */
  select(slide: SlideRef, element?: string): void;
  /** Briefly highlights slides and elements, e.g. what an agent changed: `flash(result.changed)`. */
  flash(
    changed: { slides?: { id: string }[]; elements?: { slide: string; id: string }[] },
    opts?: { duration?: number },
  ): void;
  focus(): void;
}

export interface ReslideProps {
  /** A deck created with createDeck(); takes precedence over initialSnapshot. */
  deck?: Deck;
  /** Used to create a deck when `deck` is not given. */
  initialSnapshot?: DeckSnapshot;
  /**
   * Called after every change (apply, undo, redo) with a fresh snapshot, the
   * ops applied (if any), and what caused it: `origin` is "user" for edits
   * made in the UI, or the origin passed to `apply`.
   */
  onChange?: (
    snapshot: DeckSnapshot,
    ops: Op[] | undefined,
    info: { source: "apply" | "undo" | "redo" | "load"; origin?: string },
  ) => void;
  /** Blocks editing by people. It does not restrict the handle or the deck. */
  readOnly?: boolean;
  /** Pixel height (number) or any CSS length (default 560). */
  height?: number | string;
  /** Extra class on the root element. */
  class?: string;
  /** Show the toolbar (default true; hidden when readOnly). */
  toolbar?: boolean;
  /** Show the speaker notes panel (default true). */
  notes?: boolean;
}
