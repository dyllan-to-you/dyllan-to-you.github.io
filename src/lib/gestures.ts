/**
 * Gesture table — which input means which `BookEvent` (see `book.ts`).
 *
 * The rule: the hinge sets the turn axis, and reading takes the other one.
 * The book is hinged on the left in every layout, so pages turn sideways and
 * long pages scroll up/down. The two never share an axis.
 *
 *   input                          event
 *   ─────────────────────────────  ─────────────────────────────────────
 *   swipe ← (touch, pen)           NEXT      (page pulled leftward)
 *   swipe →                        PREV
 *   mouse drag                     — (selects text; mice have the edges)
 *   wheel / trackpad sideways      NEXT (→) · PREV (←)
 *   wheel / trackpad up/down       — (scrolls the page; never turns)
 *   → · ← keys                     NEXT · PREV, everywhere
 *   ↓ · ↑ · Space                  NEXT · PREV · NEXT, except inside a long
 *                                  page, where they scroll natively (and
 *                                  Space on a focused button presses it)
 *   any key + Alt/Ctrl/Meta/Shift  — (browser shortcuts: Alt+← is Back)
 *   Esc                            CLOSE_CONTENTS (when contents are open)
 *   edge strip / dogear click      NEXT · PREV (wired in the template;
 *                                  edge strips only for fine pointers)
 *   cover click                    OPEN (wired in the template)
 *
 * Layout (spread vs single page) follows the window's shape; affordances
 * follow what the device can do. Nothing here reads the orientation.
 */

import type { BookEvent } from "./book";

/** A finished drag. Horizontal and clearly dominant, or it's not a turn. */
export function dragIntent(dx: number, dy: number, threshold: number): BookEvent | null {
  if (Math.abs(dx) < threshold) return null;
  if (Math.abs(dy) > Math.abs(dx)) return null;
  return dx < 0 ? { type: "NEXT" } : { type: "PREV" };
}

// Trackpads emit small sideways deltas during vertical scrolls; a naive
// |dx|>|dy| check misreads that jitter as a turn mid-read. Require deltaX to
// be substantial and clearly dominant.
const WHEEL_X_MIN = 10;
const WHEEL_X_RATIO = 2;

/** A wheel tick. Only a clearly sideways scroll turns. */
export function wheelIntent(dx: number, dy: number): BookEvent | null {
  if (Math.abs(dx) < WHEEL_X_MIN) return null;
  if (Math.abs(dx) < Math.abs(dy) * WHEEL_X_RATIO) return null;
  return dx > 0 ? { type: "NEXT" } : { type: "PREV" };
}

export interface KeyContext {
  /** Alt/Ctrl/Meta/Shift held: the chord is the browser's (Alt+← is Back). */
  modified: boolean;
  /** Focus is in a long page's scroll-area: vertical keys belong to scroll. */
  inScrollArea: boolean;
  /** Focus is on a link or form field: arrows belong to it. */
  onControl: boolean;
  /** Focus is on a button: Space presses it. */
  onButton: boolean;
  contentsOpen: boolean;
}

/** A keypress. */
export function keyIntent(key: string, ctx: KeyContext): BookEvent | null {
  if (key === "Escape") return ctx.contentsOpen ? { type: "CLOSE_CONTENTS" } : null;
  if (ctx.modified || ctx.onControl) return null;
  if (key === "ArrowRight") return { type: "NEXT" };
  if (key === "ArrowLeft") return { type: "PREV" };
  if (key === " " && ctx.onButton) return null;
  if (ctx.inScrollArea) return null;
  if (key === "ArrowDown" || key === " ") return { type: "NEXT" };
  if (key === "ArrowUp") return { type: "PREV" };
  return null;
}
