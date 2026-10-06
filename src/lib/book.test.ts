import { describe, expect, it } from "vitest";
import { type BookState, initialBook, phase, position, step } from "./book";
import { dragIntent, keyIntent, wheelIntent } from "./gestures";

const TOTAL = 8;
const MS = 600;
const at = (flipped: number, extra: Partial<BookState> = {}): BookState => ({
  ...initialBook,
  flipped,
  ...extra,
});
const settle = (s: BookState) => step(s, { type: "TURN_DONE" }, TOTAL, MS);

describe("phase", () => {
  it("names the four states", () => {
    expect(phase(at(0), TOTAL)).toBe("closed-front");
    expect(phase(at(3), TOTAL)).toBe("open");
    expect(phase(at(TOTAL), TOTAL)).toBe("closed-back");
    expect(phase(step(at(3), { type: "NEXT" }, TOTAL, MS), TOTAL)).toBe("turning");
  });
});

describe("position", () => {
  it("is where the book is headed, even mid-turn", () => {
    const s = step(at(TOTAL - 1), { type: "NEXT" }, TOTAL, MS);
    expect(phase(s, TOTAL)).toBe("turning");
    expect(position(s, TOTAL)).toBe("closed-back");
  });
});

describe("step", () => {
  it("OPEN from the front cover turns to the first leaf", () => {
    const s = settle(step(at(0), { type: "OPEN" }, TOTAL, MS));
    expect(s).toEqual(at(1));
  });

  it("OPEN from the back cover turns back to the last leaf", () => {
    const s = settle(step(at(TOTAL), { type: "OPEN" }, TOTAL, MS));
    expect(s.flipped).toBe(TOTAL - 1);
  });

  it("OPEN on an open book is a no-op (same object)", () => {
    const s = at(3);
    expect(step(s, { type: "OPEN" }, TOTAL, MS)).toBe(s);
  });

  it("NEXT and PREV turn one leaf without stagger", () => {
    const s = step(at(3), { type: "NEXT" }, TOTAL, MS);
    expect(s.flipped).toBe(4);
    expect(s.turning).toEqual({ from: 3, to: 3, forward: true, startFlipped: 3, staggerMs: 0 });
    const b = step(at(3), { type: "PREV" }, TOTAL, MS);
    expect(b.turning).toEqual({ from: 2, to: 2, forward: false, startFlipped: 3, staggerMs: 0 });
  });

  it("GOTO across several leaves cascades with a stagger", () => {
    const s = step(at(1), { type: "GOTO", to: 4 }, TOTAL, MS);
    expect(s.turning).toEqual({ from: 1, to: 3, forward: true, startFlipped: 1, staggerMs: MS * 0.35 });
  });

  it("can't turn past either cover", () => {
    const front = at(0);
    const back = at(TOTAL);
    expect(step(front, { type: "PREV" }, TOTAL, MS)).toBe(front);
    expect(step(back, { type: "NEXT" }, TOTAL, MS)).toBe(back);
    expect(step(front, { type: "GOTO", to: TOTAL + 1 }, TOTAL, MS)).toBe(front);
  });

  it("ignores turns while turning, until TURN_DONE", () => {
    const turning = step(at(3), { type: "NEXT" }, TOTAL, MS);
    expect(step(turning, { type: "NEXT" }, TOTAL, MS)).toBe(turning);
    expect(step(settle(turning), { type: "NEXT" }, TOTAL, MS).flipped).toBe(5);
  });

  it("a turn closes the contents", () => {
    const s = step(at(3, { contents: true }), { type: "GOTO", to: 6 }, TOTAL, MS);
    expect(s.contents).toBe(false);
  });

  it("contents toggle only once the book is open", () => {
    const closed = at(0);
    expect(step(closed, { type: "TOGGLE_CONTENTS" }, TOTAL, MS)).toBe(closed);
    expect(step(at(2), { type: "TOGGLE_CONTENTS" }, TOTAL, MS).contents).toBe(true);
  });

  it("RESET drops a turn in flight and closes the contents", () => {
    const turning = step(at(3, { contents: true }), { type: "NEXT" }, TOTAL, MS);
    expect(step(turning, { type: "RESET" }, TOTAL, MS)).toEqual(at(4));
  });
});

describe("gestures", () => {
  it("a leftward drag pulls the next page; rightward goes back", () => {
    expect(dragIntent(-80, 5, 50)).toEqual({ type: "NEXT" });
    expect(dragIntent(80, 5, 50)).toEqual({ type: "PREV" });
  });

  it("a short or mostly-vertical drag is reading, not turning", () => {
    expect(dragIntent(-30, 0, 50)).toBeNull();
    expect(dragIntent(-60, 120, 50)).toBeNull();
  });

  it("only a clearly sideways wheel turns", () => {
    expect(wheelIntent(40, 5)).toEqual({ type: "NEXT" });
    expect(wheelIntent(-40, 5)).toEqual({ type: "PREV" });
    expect(wheelIntent(0, 120)).toBeNull();
    expect(wheelIntent(30, 20)).toBeNull();
  });

  const ctx = { modified: false, inScrollArea: false, onControl: false, onButton: false, contentsOpen: false };

  it("horizontal arrows turn everywhere, vertical keys only outside a long page", () => {
    expect(keyIntent("ArrowRight", { ...ctx, inScrollArea: true })).toEqual({ type: "NEXT" });
    expect(keyIntent("ArrowDown", { ...ctx, inScrollArea: true })).toBeNull();
    expect(keyIntent("ArrowDown", ctx)).toEqual({ type: "NEXT" });
    expect(keyIntent("ArrowUp", ctx)).toEqual({ type: "PREV" });
  });

  it("modified chords belong to the browser; Space presses a focused button", () => {
    expect(keyIntent("ArrowLeft", { ...ctx, modified: true })).toBeNull();
    expect(keyIntent(" ", { ...ctx, onButton: true })).toBeNull();
    expect(keyIntent("ArrowRight", { ...ctx, onButton: true })).toEqual({ type: "NEXT" });
  });

  it("keys on a link or field belong to it; Esc closes the contents", () => {
    expect(keyIntent("ArrowRight", { ...ctx, onControl: true })).toBeNull();
    expect(keyIntent("Escape", { ...ctx, contentsOpen: true })).toEqual({ type: "CLOSE_CONTENTS" });
    expect(keyIntent("Escape", ctx)).toBeNull();
  });
});
