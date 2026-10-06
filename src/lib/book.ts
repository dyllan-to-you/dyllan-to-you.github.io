/**
 * How a book works — the tome's statechart, as the code that drives it.
 *
 * `Tome.svelte` holds one `BookState` and changes it only through `step`.
 * Inputs never move the book directly: `gestures.ts` turns a wheel, drag,
 * key, or click into a `BookEvent`, and `step` decides what that event means
 * in the current state. Rendering (`geometry.ts`) reads the state; effects
 * (URL, title, focus, the turn timer) react to the transition.
 *
 *                 OPEN / NEXT                      NEXT (last leaf)
 *   ┌────────────┐ ──────────► ┌─────────┐ ───────────────► ┌───────────┐
 *   │closed-front│             │ open(n) │                  │closed-back│
 *   └────────────┘ ◄────────── └─────────┘ ◄─────────────── └───────────┘
 *                   PREV (n=1)   ▲  │ NEXT / PREV / GOTO     OPEN / PREV
 *                                │  ▼
 *                             turning ── TURN_DONE ──► (target state)
 *
 *   Every move between leaves passes through `turning`; while turning, the
 *   book ignores further turns (a hand mid-turn can't start another).
 *
 *   Orthogonal region — contents: closed ⇄ open (TOGGLE_CONTENTS,
 *   CLOSE_CONTENTS). Any turn closes the contents. RESET (the layout changed
 *   under the book) drops a turn in flight and closes the contents.
 *
 * Pure: no Svelte, no DOM. `flipMs` is passed in so the stagger can derive
 * from the turn duration without importing the component's tokens.
 */

import type { Animation } from "./geometry";

export interface BookState {
  /** How many leaves have been turned: 0 = front cover, `total` = back cover. */
  flipped: number;
  /** The turn in progress, or null at rest. */
  turning: Animation | null;
  /** The contents drawer (portrait) is open. */
  contents: boolean;
}

export type BookEvent =
  | { type: "NEXT" }
  | { type: "PREV" }
  | { type: "GOTO"; to: number }
  | { type: "OPEN" }
  | { type: "TURN_DONE" }
  | { type: "TOGGLE_CONTENTS" }
  | { type: "CLOSE_CONTENTS" }
  | { type: "RESET" };

export type Phase = "closed-front" | "open" | "turning" | "closed-back";

export const initialBook: BookState = { flipped: 0, turning: null, contents: false };

export type Position = Exclude<Phase, "turning">;

/** Where the book is, or is headed mid-turn — what layout keys on, since a
 *  turn's target is already in `flipped` while the leaves are still moving. */
export function position(s: BookState, total: number): Position {
  if (s.flipped === 0) return "closed-front";
  if (s.flipped >= total) return "closed-back";
  return "open";
}

/** Which state of the chart the book is in. `turning` wins over position. */
export function phase(s: BookState, total: number): Phase {
  return s.turning ? "turning" : position(s, total);
}

/**
 * The transition function. Returns the SAME object when the event doesn't
 * apply, so callers can detect a no-op with `===`.
 */
export function step(s: BookState, e: BookEvent, total: number, flipMs: number): BookState {
  switch (e.type) {
    case "TURN_DONE":
      return s.turning ? { ...s, turning: null } : s;
    case "RESET":
      return s.turning || s.contents ? { ...s, turning: null, contents: false } : s;
    case "TOGGLE_CONTENTS":
      return s.flipped > 0 ? { ...s, contents: !s.contents } : s;
    case "CLOSE_CONTENTS":
      return s.contents ? { ...s, contents: false } : s;
    case "NEXT":
      return turnTo(s, s.flipped + 1, total, flipMs);
    case "PREV":
      return turnTo(s, s.flipped - 1, total, flipMs);
    case "GOTO":
      return turnTo(s, e.to, total, flipMs);
    case "OPEN":
      if (s.flipped === 0) return turnTo(s, 1, total, flipMs);
      if (s.flipped >= total) return turnTo(s, total - 1, total, flipMs);
      return s;
  }
}

/** Start a turn from the current leaf to `target`, turning every leaf between
 *  together (a cascade, staggered when more than one leaf moves). */
function turnTo(s: BookState, target: number, total: number, flipMs: number): BookState {
  if (s.turning) return s;
  if (target === s.flipped || target < 0 || target > total) return s;
  const forward = target > s.flipped;
  const from = Math.min(s.flipped, target);
  const to = Math.max(s.flipped, target) - 1;
  const staggerMs = to - from + 1 > 1 ? flipMs * 0.35 : 0;
  return {
    flipped: target,
    turning: { from, to, forward, startFlipped: s.flipped, staggerMs },
    contents: false,
  };
}

/** How long a turn takes to settle, cascade included. */
export function turnDuration(turning: Animation, flipMs: number): number {
  return flipMs + turning.staggerMs;
}
