<!--
  PageTurnLab — the page turn that follows the hand (tier 1), on its own page
  so the live Tome stays untouched. Spec and provenance: sumome
  compass/ideas.md § "dyllan.to — a page turn that follows the hand".

  One number drives everything: `q`, the turning leaf's progress, 0 = lying
  on the right, 1 = lying on the left. A drag sets q from the pointer; a
  release settles it with a duration scaled to the distance left; a key or tap
  plays it out. The leaf's angle, its sheen, and the shadow it casts on the
  page below all read q every frame — no CSS transitions, so a turn can be
  caught, carried, and let go anywhere.

  Still a stiff leaf (rotateY). If the fold is missed after living with this,
  tier 2 (clip-path flat fold) is the next experiment.
-->
<script lang="ts">
import { onMount } from "svelte";

type Face = { kicker?: string; title?: string; body: string[]; folio?: string };
type Leaf = { front: Face; back: Face };

const LEAVES: Leaf[] = [
  {
    front: {
      kicker: "dyllan.to · lab",
      title: "A page that follows the hand",
      body: [
        "Drag the page sideways and it comes with you. Let go past a third of the way, or flick, and it finishes the turn. Otherwise it settles back.",
        "Arrow keys, Space, and tapping the outer edge of a page still turn it the old way.",
      ],
    },
    back: {
      kicker: "why",
      title: "The turn is the interface",
      body: [
        "A turn that only plays an animation after you swipe is a button with a costume. A turn you can hold halfway, look under, and change your mind about is a page.",
        "This is the cheapest version of that: a stiff leaf, lit and shadowed by how far it has turned.",
      ],
      folio: "i",
    },
  },
  {
    front: {
      title: "The numbers",
      body: [
        "A drag is claimed after 14px, and only if it is 1.4× more sideways than up or down, so reading scroll keeps the vertical axis.",
        "Progress follows the pointer across 0.95 of a page width on a single page, 1.5 on a spread.",
        "Release commits past 0.32, or on a flick faster than 0.5 px per ms. The settle takes 0.16 s plus 0.4 s for each whole turn still left.",
      ],
      folio: "ii",
    },
    back: {
      title: "The light",
      body: [
        "The turning face catches a sheen near the spine and darkens toward its free edge, both at full strength when the leaf stands upright.",
        "Beneath it, the page it reveals sits in its shadow: dark under the leaf, fading just past its edge, so the edge reads as lifted.",
      ],
      folio: "iii",
    },
  },
  {
    front: {
      title: "Try",
      body: [
        "Pull a page halfway and hold it. Push it back. Flick it from the middle. Drag slowly past the threshold and let go.",
        "Open the tuning drawer (bottom corner) to change the threshold, the flick speed, the drag span, and how much light and shadow there is. Slow motion stretches every settle so you can watch it.",
      ],
      folio: "iv",
    },
    back: {
      title: "A long page",
      body: [
        "Fate is set in stone, but you hold the hammer and the chisel. A book is the same bargain: the words are fixed, and the reader decides the pace, the order, the pauses, the going back.",
        "That is why the turn matters. It is the reader's one gesture of authorship over a made thing, and a good one should feel like it belongs to the hand that makes it.",
        "Everything here is real DOM: select this text, zoom, use a screen reader. Nothing is painted.",
      ],
      folio: "v",
    },
  },
  {
    front: {
      title: "What it isn't",
      body: [
        "It doesn't curl. A real sheet bends around a cylinder and its fold runs at an angle; this one swings flat from the spine.",
        "If the fold is what's missing, the next experiment clips the page along a fold line and mirrors its back across it, the way turn.js does.",
      ],
      folio: "vi",
    },
    back: {
      title: "Where it came from",
      body: [
        "Studied from Liber Hæresium (blesswrong.com), which draws its book in WebGL. The mechanic didn't need the GPU; only the curl did.",
      ],
      folio: "vii",
    },
  },
  {
    front: {
      title: "The end",
      body: ["Turn back as fast as you like."],
      folio: "viii",
    },
    back: { kicker: "dyllan.to · lab", body: [] },
  },
];
const N = LEAVES.length;

/* ─── Tuning (defaults from the study) ─── */
let tune = $state({
  claimPx: 14,
  claimRatio: 1.4,
  commitAt: 0.32,
  flick: 0.5, // px/ms toward the turn
  span: 1, // × the layout's drag span (0.95 W single, 1.5 W spread)
  follow: "progress" as "progress" | "edge",
  shade: 1,
  cast: 1,
  slow: 1, // duration multiplier
});
const DEFAULTS = $state.snapshot(tune);

/* ─── Layout ─── */
const RATIO = 0.72; // page width / height
let W = $state(360);
let H = $state(500);
let spread = $state(false);

function relayout() {
  const vw = innerWidth;
  const vh = innerHeight;
  const m = Math.max(8, Math.min(vw, vh) * 0.035);
  spread = vw >= 860 && vw / vh >= 1.22;
  if (spread) {
    H = Math.min(vh - 2 * m, (vw - 2 * m) / (2 * RATIO));
    W = H * RATIO;
  } else if (vw / vh < RATIO) {
    W = vw - 2 * m;
    H = vh - 2 * m;
  } else {
    H = vh - 2 * m;
    W = Math.min(H * RATIO, vw - 2 * m);
  }
}

/* ─── Turn state ─── */
type Turn = {
  leaf: number;
  dir: 1 | -1; // 1 = forward (leaf goes right → left)
  q: number;
  mode: "drag" | "auto" | "settle";
  t0: number;
  dur: number; // seconds
  q0: number;
  q1: number;
  commit: boolean;
};
let flipped = $state(0);
let turn = $state<Turn | null>(null);
let reduced = false;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** A single page stops on the last leaf's front: turning it would show only
 *  the void (its back lands off the page). A spread can close the book. */
function canTurn(dir: 1 | -1) {
  return dir === 1 ? flipped < (spread ? N : N - 1) : flipped > 0;
}

function begin(dir: 1 | -1, mode: Turn["mode"]): Turn | null {
  if (turn || !canTurn(dir)) return null;
  const t: Turn = {
    leaf: dir === 1 ? flipped : flipped - 1,
    dir,
    q: dir === 1 ? 0 : 1,
    mode,
    t0: performance.now(),
    dur: (spread ? 0.72 : 0.62) * tune.slow,
    q0: dir === 1 ? 0 : 1,
    q1: dir === 1 ? 1 : 0,
    commit: true,
  };
  turn = t;
  return t;
}

function autoTurn(dir: 1 | -1) {
  const t = begin(dir, "auto");
  if (!t) return;
  if (reduced) return finish();
  loop();
}

function finish() {
  if (!turn) return;
  if (turn.commit) flipped += turn.dir;
  turn = null;
}

let raf = 0;
function loop() {
  cancelAnimationFrame(raf);
  const tick = () => {
    if (!turn || turn.mode === "drag") return;
    const k = clamp01((performance.now() - turn.t0) / 1000 / turn.dur);
    const e = turn.mode === "auto" ? easeInOut(k) : easeOut(k);
    turn.q = turn.q0 + (turn.q1 - turn.q0) * e;
    if (k >= 1) return finish();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

/* ─── Pointer ─── */
type Grab = { id: number; x: number; y: number; dragging: boolean; lastX: number; lastT: number; vx: number };
let grab: Grab | null = null;
let swallowClick = false;
let bookEl: HTMLElement;
let readout = $state({ q: 0, v: 0 });

function isControl(t: EventTarget | null) {
  return t instanceof Element && t.closest("a, button, input, select, summary, label, details") !== null;
}

function onDown(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0 || turn || isControl(e.target)) return;
  grab = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    dragging: false,
    lastX: e.clientX,
    lastT: performance.now(),
    vx: 0,
  };
}

function onMove(e: PointerEvent) {
  if (!grab || e.pointerId !== grab.id) return;
  const dx = e.clientX - grab.x;
  const dy = e.clientY - grab.y;
  if (!grab.dragging) {
    if (Math.abs(dx) < tune.claimPx || Math.abs(dx) < Math.abs(dy) * tune.claimRatio) return;
    const t = begin(dx < 0 ? 1 : -1, "drag");
    if (!t) {
      grab = null;
      return;
    }
    grab.dragging = true;
    bookEl.setPointerCapture(e.pointerId);
    window.getSelection()?.removeAllRanges();
  }
  const now = performance.now();
  const dt = now - grab.lastT;
  if (dt > 0) grab.vx = (e.clientX - grab.lastX) / dt;
  grab.lastX = e.clientX;
  grab.lastT = now;
  if (!turn) return;
  turn.q = qFromPointer(turn, dx, e.clientX);
  readout = { q: turn.q, v: grab.vx };
}

/** Where the drag puts the leaf. `progress`: linear in distance travelled
 *  (the study's mapping). `edge`: the leaf's projected edge sits under the
 *  pointer (cos θ = distance from the spine / W), truest on a spread. */
function qFromPointer(t: Turn, dx: number, x: number): number {
  if (tune.follow === "edge") {
    const spine = bookEl.getBoundingClientRect().left + (spread ? W : 0);
    const c = Math.max(-1, Math.min(1, (x - spine) / W));
    return Math.acos(c) / Math.PI;
  }
  const span = W * (spread ? 1.5 : 0.95) * tune.span;
  const p = clamp01((-t.dir * dx - tune.claimPx) / span);
  return t.dir === 1 ? p : 1 - p;
}

function onUp(e: PointerEvent) {
  if (!grab || e.pointerId !== grab.id) return;
  const g = grab;
  grab = null;
  if (!g.dragging) {
    if (e.type === "pointerup") tapTurn(e);
    return;
  }
  swallowClick = true;
  setTimeout(() => (swallowClick = false), 50);
  if (!turn || turn.mode !== "drag") return;
  // A pointer that stopped before lifting has no flick left in it.
  const v = performance.now() - g.lastT > 100 ? 0 : g.vx;
  const progress = turn.dir === 1 ? turn.q : 1 - turn.q;
  const toward = -turn.dir * v; // px/ms in the turn's direction
  turn.commit = e.type !== "pointercancel" && (progress > tune.commitAt || toward > tune.flick);
  turn.mode = "settle";
  turn.t0 = performance.now();
  turn.q0 = turn.q;
  turn.q1 = turn.commit === (turn.dir === 1) ? 1 : 0;
  turn.dur = (0.16 + 0.4 * Math.abs(turn.q1 - turn.q0)) * tune.slow;
  readout = { q: turn.q, v };
  if (reduced) return finish();
  loop();
}

/** A tap on the outer third of a page turns it, the old way. */
function tapTurn(e: PointerEvent) {
  if (isControl(e.target) || window.getSelection()?.toString()) return;
  const r = bookEl.getBoundingClientRect();
  const x = e.clientX - r.left;
  if (x > r.width - W / 3) autoTurn(1);
  else if (x < W / 3) autoTurn(-1);
}

function onClickCapture(e: MouseEvent) {
  if (swallowClick) {
    e.stopPropagation();
    e.preventDefault();
  }
}

function onKey(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey || isControl(e.target)) return;
  if (e.key === "ArrowRight" || e.key === " ") {
    e.preventDefault();
    autoTurn(1);
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    autoTurn(-1);
  }
}

onMount(() => {
  relayout();
  const mql = matchMedia("(prefers-reduced-motion: reduce)");
  reduced = mql.matches;
  const onReduce = () => (reduced = mql.matches);
  mql.addEventListener("change", onReduce);
  addEventListener("resize", relayout);
  return () => {
    cancelAnimationFrame(raf);
    mql.removeEventListener("change", onReduce);
    removeEventListener("resize", relayout);
  };
});

/* ─── Drawing ─── */
const DZ = 0.4; // px of depth per leaf

function leafTransform(i: number): string {
  if (turn && i === turn.leaf) return `translateZ(${(N + 3) * DZ}px) rotateY(${-180 * turn.q}deg)`;
  const left = i < flipped;
  return `translateZ(${(left ? i : N - i) * DZ}px) rotateY(${left ? -180 : 0}deg)`;
}

/** Single page: a leaf at rest on the left is off the page; hide it. */
function leafHidden(i: number): boolean {
  return !spread && i < flipped && !(turn && i === turn.leaf);
}

const lift = $derived(turn ? Math.sin(Math.PI * turn.q) : 0);
const cosT = $derived(turn ? Math.cos(Math.PI * turn.q) : 1);

// The turning face: a sheen by the spine, dusk at the free edge, both
// strongest with the leaf upright. The back face is mirrored (its free edge
// is on its own left).
function faceShade(side: "front" | "back"): string {
  const a = 0.2 * tune.shade * lift;
  const d = 0.34 * tune.shade * lift;
  const dirn = side === "front" ? "to right" : "to left";
  return `linear-gradient(${dirn}, rgba(255,247,226,${a}) 0%, rgba(255,247,226,0) 32%, rgba(38,24,10,0) 55%, rgba(38,24,10,${d}) 100%)`;
}

// The shadow the leaf throws on the page it uncovers: dark under the leaf,
// fading a little past its edge — the edge as the eye sees it. A lifted
// leaf looks wider than W·|cos θ| under perspective, so project the edge
// (x = W cos θ, z = W sin θ) through the same perspective the book uses,
// or the whole shadow hides beneath the leaf.
const PERSPECTIVE = $derived(spread ? 2400 : 1500);
function castShade(): string {
  const origin = spread ? 0 : W / 2; // perspective-origin, from the spine
  const x = W * cosT;
  const z = W * lift;
  const edge = Math.abs(origin + (x - origin) * (PERSPECTIVE / (PERSPECTIVE - z)));
  const fade = W * 0.18 * lift + 8;
  const a = 0.5 * tune.cast * lift;
  return `linear-gradient(to right, rgba(20,12,5,${a}) 0px, rgba(20,12,5,${a * 0.65}) ${edge}px, rgba(20,12,5,0) ${edge + fade}px)`;
}

const castRight = $derived(turn !== null && cosT > 0);
const castLeft = $derived(turn !== null && cosT < 0 && spread);
const pageLabel = $derived(
  flipped === 0
    ? "Opening page"
    : flipped === N
      ? "Book closed"
      : `${spread ? "Spread" : "Page"} ${flipped + (spread ? 0 : 1)} of ${spread ? N - 1 : N}`,
);
</script>

<svelte:window onkeydown={onKey}/>

<main class="lab">
  <div class="sr-only" aria-live="polite">{pageLabel}</div>

  <div
    class="book"
    class:spread
    class:dragging={turn?.mode === "drag"}
    bind:this={bookEl}
    style:width="{spread ? 2 * W : W}px"
    style:height="{H}px"
    style:perspective="{PERSPECTIVE}px"
    onpointerdown={onDown}
    onpointermove={onMove}
    onpointerup={onUp}
    onpointercancel={onUp}
    onclickcapture={onClickCapture}
    role="presentation"
  >
    <div class="slot" style:left="{spread ? W : 0}px" style:width="{W}px">
      {#each LEAVES as leaf, i (i)}
        {@const turning = turn?.leaf === i}
        <div
          class="leaf"
          class:hidden={leafHidden(i)}
          style:transform={leafTransform(i)}
          inert={!turning && i !== flipped && !(spread && i === flipped - 1)}
        >
          {#each [["front", leaf.front], ["back", leaf.back]] as [side, face] (side)}
            {@const f = face as Face}
            <section class="face {side}">
              <div class="content">
                {#if f.kicker}<p class="kicker">{f.kicker}</p>{/if}
                {#if f.title}<h2>{f.title}</h2>{/if}
                {#each f.body as para}<p>{para}</p>{/each}
              </div>
              {#if f.folio}<p class="folio">❦ {f.folio} ❦</p>{/if}
              {#if turning}
                <div class="shade" style:background={faceShade(side as "front" | "back")}></div>
              {/if}
            </section>
          {/each}
        </div>
      {/each}

      {#if castRight}
        <div class="cast" style:transform="translateZ({(N + 1) * DZ}px)" style:background={castShade()}></div>
      {/if}
    </div>

    {#if castLeft}
      <div
        class="cast left"
        style:width="{W}px"
        style:transform="translateZ({(N + 1) * DZ}px) scaleX(-1)"
        style:background={castShade()}
      ></div>
    {/if}
  </div>

  <details class="tune">
    <summary>tune</summary>
    <div class="rows">
      <label>commit at <output>{tune.commitAt.toFixed(2)}</output>
        <input type="range" min="0.1" max="0.6" step="0.01" bind:value={tune.commitAt}/></label>
      <label>flick px/ms <output>{tune.flick.toFixed(2)}</output>
        <input type="range" min="0.1" max="1.5" step="0.05" bind:value={tune.flick}/></label>
      <label>drag span × <output>{tune.span.toFixed(2)}</output>
        <input type="range" min="0.5" max="2" step="0.05" bind:value={tune.span}/></label>
      <label>claim px <output>{tune.claimPx}</output>
        <input type="range" min="4" max="40" step="1" bind:value={tune.claimPx}/></label>
      <label>face light <output>{tune.shade.toFixed(2)}</output>
        <input type="range" min="0" max="2" step="0.05" bind:value={tune.shade}/></label>
      <label>cast shadow <output>{tune.cast.toFixed(2)}</output>
        <input type="range" min="0" max="2" step="0.05" bind:value={tune.cast}/></label>
      <label>slow motion × <output>{tune.slow}</output>
        <input type="range" min="1" max="6" step="1" bind:value={tune.slow}/></label>
      <label class="pick">follow
        <select bind:value={tune.follow}>
          <option value="progress">distance (study)</option>
          <option value="edge">edge under finger</option>
        </select></label>
      <p class="readout">q {readout.q.toFixed(2)} · v {readout.v.toFixed(2)} px/ms</p>
      <button type="button" onclick={() => Object.assign(tune, DEFAULTS)}>reset</button>
    </div>
  </details>
</main>

<style>
  .lab {
    position: fixed; inset: 0;
    display: grid; place-items: center;
    overflow: hidden;
    background: var(--tome-bg-void);
    color: var(--tome-ink, #2a2018);
  }

  .book {
    position: relative;
    transform-style: preserve-3d;
    /* Vertical pans stay the browser's (reading); sideways drags are ours. */
    touch-action: pan-y;
  }
  .book.dragging { cursor: grabbing; user-select: none; -webkit-user-select: none; }

  /* The spread's left page: the void until a leaf lands there. */
  .slot {
    position: absolute; top: 0; height: 100%;
    transform-style: preserve-3d;
  }

  .leaf {
    position: absolute; inset: 0;
    transform-origin: left center;
    transform-style: preserve-3d;
    will-change: transform;
  }
  .leaf.hidden { visibility: hidden; }

  .face {
    position: absolute; inset: 0;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
    background: var(--tome-bg-paper);
    box-shadow: inset 0 0 0 1px rgba(90, 70, 40, 0.18);
    display: flex; flex-direction: column;
    padding: 56px 32px 52px;
    box-sizing: border-box;
    overflow: hidden;
  }
  .face.back { transform: rotateY(180deg); }

  /* The gutter: every face darkens toward the spine it's bound to. */
  .face::before {
    content: ""; position: absolute; top: 0; bottom: 0; width: 28px;
    pointer-events: none;
  }
  .face.front::before { left: 0; background: linear-gradient(to right, rgba(40, 25, 10, 0.16), transparent); }
  .face.back::before { right: 0; background: linear-gradient(to left, rgba(40, 25, 10, 0.16), transparent); }

  .content {
    flex: 1; min-height: 0; overflow-y: auto;
    font-family: var(--tome-font-body);
    font-size: var(--tome-text-title);
    line-height: 1.6;
    color: var(--tome-ink, #2a2018);
  }
  .kicker {
    font-family: var(--tome-font-mono);
    font-size: var(--tome-text-caption);
    letter-spacing: 0.08em;
    color: var(--tome-term-green, #2d6b3f);
    margin: 0 0 12px;
  }
  h2 {
    font-family: var(--tome-font-heading);
    font-size: var(--tome-text-display);
    font-weight: 500;
    margin: 0 0 16px;
  }
  .content p:not(.kicker) { margin: 0 0 14px; }

  .folio {
    position: absolute; bottom: 16px; left: 0; right: 0; margin: 0;
    text-align: center;
    font-family: var(--tome-font-heading);
    font-size: var(--tome-text-caption);
    color: var(--tome-copper, #9a6a3a);
    opacity: 0.8;
  }

  .shade, .cast {
    position: absolute; inset: 0;
    pointer-events: none;
  }
  .cast.left { left: 0; right: auto; transform-origin: center; }

  /* ─── Tuning drawer ─── */
  .tune {
    position: fixed; right: max(10px, env(safe-area-inset-right)); bottom: max(10px, env(safe-area-inset-bottom));
    z-index: 10;
    font-family: var(--tome-font-mono);
    font-size: var(--tome-text-caption);
    color: #e9dcc0;
    background: rgba(12, 10, 20, 0.82);
    border: 1px solid rgba(232, 194, 106, 0.3);
    border-radius: 6px;
    max-width: min(300px, calc(100vw - 20px));
  }
  .tune summary { cursor: pointer; padding: 8px 14px; list-style: none; }
  .tune summary::-webkit-details-marker { display: none; }
  .tune[open] summary { border-bottom: 1px solid rgba(232, 194, 106, 0.2); }
  .rows { display: grid; gap: 8px; padding: 10px 14px 12px; }
  .rows label { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; }
  .rows input[type="range"] { grid-column: 1 / -1; width: 100%; }
  .rows output { color: #e8c26a; }
  .pick select { font: inherit; }
  .readout { margin: 2px 0; opacity: 0.8; }
  .rows button {
    font: inherit; color: inherit; background: rgba(60, 32, 14, 0.9);
    border: 1px solid rgba(232, 194, 106, 0.45); border-radius: 4px;
    padding: 6px 10px; min-height: 32px; cursor: pointer;
  }
</style>
