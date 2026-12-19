<!--
  §7 — Book Engine

  Manages flip state, 3D transforms, depth ordering, and input handling.
  Receives page data as a prop from the Astro layout (content collection).

  Renders in two modes based on viewport orientation:
    Landscape: two-page spread, rotateY around left edge. TOC on verso.
    Portrait:  single page, rotateY around the left edge. TOC in a bottom
               sheet, opened from the folio or the running head.

  Mental model: a stack of leaves. `flipped` is how many have been turned.
  The statechart in src/lib/book.ts owns every change of state; inputs map
  to its events through src/lib/gestures.ts and reach it via dispatch().

  Depth ordering: translateZ within a preserve-3d context. No z-index on
  leaves. Depth transitions with the flip for natural cascading.
-->
<script lang="ts">
import { onDestroy, onMount, untrack } from "svelte";
import { type BookEvent, type BookState, initialBook, position, step, turnDuration } from "../../lib/book";
import {
  DEPTH,
  isFlippedFor as geomIsFlippedFor,
  transformFor as geomTransformFor,
  transitionFor as geomTransitionFor,
} from "../../lib/geometry";
import { dragIntent, keyIntent, wheelIntent } from "../../lib/gestures";
import type { TomePage } from "../../lib/page";
import { indexForPath as routeIndexForPath, pathForIndex as routePathForIndex } from "../../lib/routing";
import ContentPage from "./ContentPage.svelte";
import CoverPage from "./CoverPage.svelte";
import Dogear from "./Dogear.svelte";
import TocPage from "./TocPage.svelte";
import { interaction, layout, timing } from "./tokens.ts";

type Section = NonNullable<TomePage["sections"]>[number];

let { pages }: { pages: TomePage[] } = $props();

let isPortrait = $state(false);

/* ═══════════════════════════════════════════════
     Derived page data
     (wrapped in $derived so Svelte 5 doesn't warn about
     top-level $props reads capturing the initial value)
  ═══════════════════════════════════════════════ */

/* Lowercase Roman numeral for a 1-based page index. Unbounded — the book
   is additively-evolving, so a fixed lookup table rots at leaf 11 (parent
   tenet: fail visibly, never silently). */
function toRoman(n: number): string {
  const table: [number, string][] = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  let rem = n;
  for (const [value, symbol] of table) {
    while (rem >= value) {
      out += symbol;
      rem -= value;
    }
  }
  return out;
}

/* Top-level TOC entries with optional children.
   A child page declares its container via the `parent` connection (set at
   compose time in BookLayout — e.g. injected writings carry parent:"writings").
   It nests under the top-level entry whose `slug` equals that parent. This
   replaces the old `slug.startsWith("writings/")` prefix-sniffing (tenet 7:
   group on a typed field, not a magic string). Single level by design — the
   tome's TOC is index → leaf, not an N-deep tree. */
let tocEntries = $derived.by(() => {
  const withIndex = pages.map((p, i) => ({ ...p, index: i }));
  // Bucket every child page by the parent slug it names.
  const childrenByParent = new Map<string, typeof withIndex>();
  for (const p of withIndex) {
    if (p.toc && p.parent) {
      const bucket = childrenByParent.get(p.parent) ?? [];
      bucket.push(p);
      childrenByParent.set(p.parent, bucket);
    }
  }
  const toChild = (p: (typeof withIndex)[number]) => ({
    index: p.index,
    toc: p.toc as string,
    slug: p.slug,
    meta: p.meta,
    draft: p.draft,
  });
  return withIndex
    .filter((p) => p.toc && !p.parent) // top-level = no parent connection
    .map((p) => {
      const base = toChild(p);
      const kids = p.slug ? childrenByParent.get(p.slug) : undefined;
      if (kids && kids.length > 0) {
        return { ...base, children: kids.map(toChild) };
      }
      return base;
    });
});

/* Set of page indices that are child-pages (nested under a parent) — used to
   know when a child is active so its parent's TOC branch stays expanded. */
let writingIndices = $derived(
  new Set(pages.flatMap((p, i) => (p.parent ? [i] : []))),
);

/* Map page index → section list for TOC nesting */
let pageSections: Map<number, Section[]> = $derived.by(() => {
  const map = new Map<number, Section[]>();
  pages.forEach((p, i) => {
    if (p.sections && p.sections.length > 0) {
      map.set(i, p.sections);
    }
  });
  return map;
});

/* Refs to content page scroll-areas for scroll-to-section */
let contentRefs: Map<number, HTMLElement> = new Map();

let pageNumbers = $derived.by(() => {
  let idx = 0;
  return pages.map((p) => (p.pageLayout !== "cover" ? toRoman(++idx) : null));
});

let vineSide = $derived(
  pages.map((_, i) => (i % 2 === 1 ? "right" : "left")),
);

/* ═══════════════════════════════════════════════
     Constants (total is derived since it depends on pages)
  ═══════════════════════════════════════════════ */

/* DEPTH (px per leaf in the preserve-3d stack) is single-sourced from
   src/lib/geometry.ts so the extracted transform math and these overlay/UI
   depths can't drift apart. */
let total = $derived(pages.length);
let DEPTH_OVERLAY = $derived((total + 1) * DEPTH);
let DEPTH_UI = $derived((total + 2) * DEPTH);

/* ═══════════════════════════════════════════════
     Engine state
     One BookState (src/lib/book.ts), changed only by dispatch(). The
     names the template and geometry read are derived from it.
  ═══════════════════════════════════════════════ */

// raw: BookState is an immutable value, replaced whole by every dispatch.
let book = $state.raw<BookState>(initialBook);
let flipped = $derived(book.flipped);
let animation = $derived(book.turning);
// The contents sheet (single-page layout): a modal <dialog>, opened from the
// folio or the running head. UI state, not book state — it never moves a
// leaf, and any turn closes it (onTurn).
let contentsSheet = $state<HTMLDialogElement | null>(null);
let sheetOpen = $state(false);
// Focus timeout — distinct from the turn-settle timer ($effect below). Tracked so
// an interleaving nav can cancel a focus() aimed at a now-superseded target.
let focusTimer: ReturnType<typeof setTimeout> | undefined;
let wrapperEl = $state<HTMLElement | null>(null);
let prefersReducedMotion = $state(false);

/* ─── Derived ─── */

let bookPosition = $derived(position(book, total));
let bookOpen = $derived(!isPortrait && bookPosition === "open");
let busy = $derived(animation !== null);

/* Closed books slide so the cover that faces you is centred. Landscape: half
   a page either way. Portrait: the closed back cover is the last leaf's verso,
   swung left of the hinge, so the whole book slides one page right. */
let bookOffset = $derived.by(() => {
  if (bookPosition === "closed-front") return isPortrait ? "0px" : "-25%";
  if (bookPosition === "closed-back") return isPortrait ? "100%" : "25%";
  return "0px";
});

let currentPageLabel = $derived.by(() => {
  if (isPortrait) {
    const idx = Math.min(flipped, total - 1);
    return `Page ${flipped + 1} of ${total}: ${pages[idx]?.label ?? `Page ${flipped + 1}`}`;
  }
  if (bookPosition === "closed-back") return "Book closed (back)";
  if (bookPosition === "closed-front") return "Front Cover";
  return pages[flipped]?.label || `Page ${flipped}`;
});

/* ─── Orientation ─── */

$effect(() => {
  const check = () => {
    isPortrait = window.innerWidth < window.innerHeight;
  };
  check();
  window.addEventListener("resize", check);
  return () => window.removeEventListener("resize", check);
});

/* ─── Reduced motion ─── */

$effect(() => {
  const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sync = () => { prefersReducedMotion = mql.matches; };
  sync();
  mql.addEventListener("change", sync);
  return () => mql.removeEventListener("change", sync);
});

/* ─── Active leaf detection ─── */
/* A leaf contributes visible content when its front (recto) or back (verso)
   face is facing the user. Everything else lives in DOM only as 3D-rotated
   geometry; mark inert so SR doesn't linearize the entire vault. */
function isActiveLeaf(i: number): boolean {
  if (bookPosition === "closed-back") return i === total - 1; // back cover (verso of last leaf)
  if (i === flipped) return true; // current recto
  if (!isPortrait && i === flipped - 1) return true; // companion verso (TOC)
  return false;
}

/* Track orientation flips: drop any turn in flight and land on the leaf the
   URL names; the sheet is single-page only, so it closes. previousPortrait
   stays non-reactive (we only want to snapshot the last value the effect saw). */
let previousPortrait: boolean | undefined;

$effect(() => {
  const current = isPortrait;
  if (previousPortrait === undefined) {
    previousPortrait = current;
    return;
  }
  if (previousPortrait === current) return;
  previousPortrait = current;
  // untrack: dispatch reads `book`; this effect must follow orientation only.
  untrack(() => {
    closeContents();
    dispatch({ type: "RELAYOUT", at: Math.max(0, indexForPath(window.location.pathname)) });
  });
});

/* ═══════════════════════════════════════════════
     URL routing
  ═══════════════════════════════════════════════ */

let slugs = $derived(pages.map((p) => p.slug ?? ""));

// Thin component-side wrappers over the PURE routing fns (src/lib/routing.ts).
// They close over the reactive `slugs`/`total` so every call sees current
// state; the pure fns themselves take that state as explicit args (testable
// in isolation). `indexForPath` still returns -1 for an unknown path so
// callers can fail visibly; the virtual "back" slug lives in the module.
function indexForPath(pathname: string): number {
  return routeIndexForPath(pathname, slugs, total);
}

function pathForIndex(i: number): string {
  return routePathForIndex(i, slugs, total);
}

onMount(() => {
  // Initial sync: if the URL points past the cover, animate the
  // cascading flip from cover to target. goTo's stagger logic
  // showcases each leaf as it turns. pushState is skipped because
  // the URL already matches the target. Focus is skipped because
  // the user hasn't navigated in-app — they typed/refreshed/followed
  // a link, and grabbing scroll-area focus would surface :focus-visible
  // as an unwanted green ring on first paint.
  // unknown direct-nav URL: deliberate cover fallback (clamp -1 → 0) so a bad
  // typed/shared URL still lands somewhere sane rather than rejecting the nav.
  const initialIdx = Math.max(0, indexForPath(window.location.pathname));
  if (initialIdx !== flipped) {
    goTo(initialIdx, { source: "mount" });
  }

  const onPop = () => {
    // unknown direct-nav URL: deliberate cover fallback (clamp -1 → 0).
    const idx = Math.max(0, indexForPath(window.location.pathname));
    if (idx !== flipped) {
      // Browser back/forward — same reasoning as initial mount: no pushState,
      // no focus.
      goTo(idx, { source: "popstate" });
    }
  };
  window.addEventListener("popstate", onPop);
  return () => window.removeEventListener("popstate", onPop);
});

/* ═══════════════════════════════════════════════
     Navigation
  ═══════════════════════════════════════════════ */

/** Where a navigation originated. Drives URL sync + focus, replacing the
    old `suppressPush` temporal-coupling flag with an explicit, per-call param:
      - 'user'     — in-app intent (dogear/swipe/keyboard/card): pushState +
                     focus the target's scroll-area.
      - 'popstate' — browser back/forward: URL already matches → no pushState,
                     no focus (avoids an unwanted :focus-visible ring).
      - 'mount'    — initial sync from a typed/refreshed URL: same as popstate. */
type NavSource = "user" | "popstate" | "mount";

/** The only way the book changes. The statechart decides what the event
    means; when it starts a turn, the turn's effects run here. */
function dispatch(event: BookEvent, { source = "user" }: { source?: NavSource } = {}) {
  const prev = book;
  const next = step(prev, event, total, timing.flipMs);
  if (next === prev) return;
  book = next;
  if (next.turning && next.turning !== prev.turning) onTurn(next.flipped, source);
}

function goTo(target: number, opts: { source?: NavSource } = {}) {
  dispatch({ type: "GOTO", to: target }, opts);
}

/** Effects of a turn that has just begun: URL, title, focus. */
function onTurn(target: number, source: NavSource) {
  // Clear any pending focus from a prior nav first — if a second nav
  // interleaves, the earlier setTimeout(0) must not focus a superseded target.
  clearTimeout(focusTimer);
  closeContents();
  const focusContent = source === "user";

  // Sync URL — only user-intent navigation pushes history. mount/popstate
  // already reflect the URL, so pushing would loop or pollute the stack.
  if (typeof window !== "undefined") {
    if (source === "user") {
      const newPath = pathForIndex(target);
      if (window.location.pathname !== newPath) {
        history.pushState(null, "", newPath);
      }
    }
    // Keep document.title in sync with the visible page so the browser tab,
    // share titles, and SR page-changed announcements reflect the current leaf.
    if (target === 0) {
      document.title = "Justice — Builder · Musician · Architect";
    } else if (target >= total) {
      document.title = "Back Cover — Justice";
    } else {
      const label = pages[target]?.label ?? "Page";
      document.title = `${label} — Justice`;
    }
  }

  // Move focus into the new page's scroll-area so keyboard users land in the
  // content rather than orphaned on the dogear they just activated.
  // setTimeout(0) lets Svelte's inert-attribute reactivity settle first;
  // focus() on a still-inert subtree silently no-ops.
  // Skipped on initial mount and popstate — the user hasn't intent-navigated
  // within the app, so the green :focus-visible ring would be unwanted noise.
  if (focusContent) {
    focusTimer = setTimeout(() => {
      const scrollArea = contentRefs.get(target);
      if (scrollArea) {
        if (!scrollArea.hasAttribute("tabindex")) scrollArea.setAttribute("tabindex", "-1");
        scrollArea.focus({ preventScroll: true });
      }
    }, 0);
  }
}

/* A turn settles itself: one timer per turn, cleared if the turn is dropped
   (RELAYOUT) or the component unmounts. Keyed on `animation`, a $derived, so it
   fires per turn rather than per state change. */
$effect(() => {
  const turning = animation;
  if (!turning) return;
  const t = setTimeout(() => dispatch({ type: "TURN_DONE" }), turnDuration(turning, timing.flipMs) + 50);
  return () => clearTimeout(t);
});

function goForward() {
  dispatch({ type: "NEXT" });
}
function goBack() {
  dispatch({ type: "PREV" });
}

/** Cards in the tome can target tome pages by href (e.g., "/writings/<slug>").
    If the href maps to a known tome page, flip there without a full nav.
    Unknown hrefs fall through to the browser (handled by ProjectCard). */
function handleCardNavigate(href: string) {
  if (!href) return;
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return; // external — let browser handle
    // indexForPath returns -1 for an unknown path. The guard now fails it
    // honestly — no silent flip-to-cover — so a card with a stale href falls
    // through to the browser instead of masking the bad link.
    const idx = indexForPath(url.pathname);
    if (idx >= 0 && idx < total) {
      goTo(idx);
    }
  } catch {
    /* malformed href — ignore */
  }
}

function scrollToSection(pageIndex: number, sectionId: string) {
  const scrollArea = contentRefs.get(pageIndex);
  if (!scrollArea) return;
  const heading = scrollArea.querySelector(`#${CSS.escape(sectionId)}`) as HTMLElement | null;
  if (heading) {
    // Make the heading programmatically focusable so focus follows the scroll;
    // keyboard / SR users land on the section rather than being orphaned in
    // the TOC after their selection scrolls the page.
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
    heading.focus({ preventScroll: true });
  }
}

/* ─── Contents sheet ───
   showModal() gives the sheet the top layer, a focus trap, an inert page
   behind it, and Esc. Closing hands focus back to whatever opened it — so a
   pick closes first, then moves focus on (the turn's focus timer, or the
   section heading). */
function openContents() {
  if (!contentsSheet || sheetOpen) return;
  contentsSheet.showModal();
  sheetOpen = true;
}

function closeContents() {
  // Set here too, not only on `close`: rotating to the spread unmounts the
  // sheet before this runs, and an unmounted dialog never fires `close`.
  sheetOpen = false;
  if (contentsSheet?.open) contentsSheet.close();
}

function navigateFromContents(index: number) {
  closeContents();
  goTo(index);
}

/** Sections are offered only for the page already showing: no turn needed. */
function sectionFromContents(pageIndex: number, sectionId: string) {
  closeContents();
  scrollToSection(pageIndex, sectionId);
}

/** A tap on the backdrop (the dialog itself, outside the sheet body) closes. */
function handleSheetClick(event: MouseEvent) {
  if (event.target === contentsSheet) closeContents();
}

/* Swipe the handle down to close: a drag of 48px+, mostly downward. */
let sheetDrag: { id: number; y: number } | null = null;
function handleSheetHandleDown(event: PointerEvent) {
  sheetDrag = { id: event.pointerId, y: event.clientY };
  // Keep the pointer: a swipe ends well below the handle, over the list.
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function handleSheetHandleUp(event: PointerEvent) {
  if (sheetDrag?.id === event.pointerId && event.clientY - sheetDrag.y > 48) closeContents();
  sheetDrag = null;
}

function registerContentRef(pageIndex: number, el: HTMLElement | null) {
  if (el) {
    contentRefs.set(pageIndex, el);
  } else {
    contentRefs.delete(pageIndex);
  }
}

/* ═══════════════════════════════════════════════
     Per-leaf calculations
     Thin wrappers over the PURE geometry fns (src/lib/geometry.ts). Each
     reads the component's reactive state at call time and forwards it as
     explicit args, so the template's $derived re-evaluation still fires on
     every flipped/animation/orientation change — the reactivity lives in
     these reads, the math lives in the pure module.
  ═══════════════════════════════════════════════ */

function isFlippedFor(i: number): boolean {
  return geomIsFlippedFor(i, flipped, animation);
}

function transformFor(i: number): string {
  return geomTransformFor(i, flipped, animation, total);
}

function transitionFor(i: number): string {
  return geomTransitionFor(i, animation, prefersReducedMotion, timing.flipMs, timing.flipEase);
}

/* ═══════════════════════════════════════════════
     Input handlers
  ═══════════════════════════════════════════════ */

function handleClick() {
  dispatch({ type: "OPEN" });
}

/* Swipes, for touch and pen. A mouse drag selects text (mice have the edge
   strips and dogears). `touch-action: pan-y` (CSS) leaves vertical panning to
   the browser for reading; a horizontal swipe reaches us intact, and a
   vertical pan the browser takes fires pointercancel. A swipe doesn't fire a
   click afterwards, so it can't double up with a button under the finger. */
let dragStart: { id: number; x: number; y: number } | null = null;

function handlePointerDown(event: PointerEvent) {
  if (event.pointerType === "mouse") return;
  dragStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
}

function handlePointerUp(event: PointerEvent) {
  if (!dragStart || dragStart.id !== event.pointerId) return;
  const intent = dragIntent(
    event.clientX - dragStart.x,
    event.clientY - dragStart.y,
    interaction.swipeThreshold,
  );
  dragStart = null;
  // A long-press selection dragged sideways is still a selection.
  if (intent && !window.getSelection()?.toString()) dispatch(intent);
}

function handlePointerCancel() {
  dragStart = null;
}

function handleKeydown(event: KeyboardEvent) {
  // The sheet is modal: its keys are its own (Esc closes it natively).
  if (sheetOpen) return;
  const activeEl = document.activeElement as HTMLElement | null;
  const tag = activeEl?.tagName;
  const intent = keyIntent(event.key, {
    modified: event.altKey || event.ctrlKey || event.metaKey || event.shiftKey,
    // When focus is inside a scroll-area (a long-prose page, tabindex=0 for
    // keyboard scrolling), the vertical keys belong to NATIVE scroll.
    inScrollArea: activeEl?.closest(".scroll-area") != null,
    // A link or field keeps its native arrow handling.
    onControl: tag === "A" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT",
    onButton: tag === "BUTTON",
  });
  if (!intent) return;
  event.preventDefault();
  dispatch(intent);
}

function handleWheel(event: WheelEvent) {
  // Axes are decoupled: vertical wheel scrolls page content, horizontal
  // wheel turns the leaf (gestures.ts).
  const intent = wheelIntent(event.deltaX, event.deltaY);
  if (!intent) return;
  event.preventDefault();
  dispatch(intent);
}

/* Wheel must be non-passive so we can conditionally preventDefault
   (scroll-area content vs page flip). Svelte 5 binds wheel as passive
   by default, so we use $effect + addEventListener. */
$effect(() => {
  if (!wrapperEl) return;
  wrapperEl.addEventListener("wheel", handleWheel, { passive: false });
  return () => wrapperEl.removeEventListener("wheel", handleWheel);
});

onDestroy(() => {
  clearTimeout(focusTimer);
});
</script>


<!-- ═══════════════════════════════════════════════
     Template
     ═══════════════════════════════════════════════ -->

<svelte:window onkeydown={handleKeydown}/>

<main
  class="tome-root"
  class:portrait={isPortrait}
  aria-label="Interactive book — Dyllan Justice Tô-Yu"
  aria-roledescription="book"
>
  <div class="sr-only" aria-live="polite" aria-atomic="true" data-tome-live-page>
    {currentPageLabel}
  </div>

  <div
    class="wrapper"
    bind:this={wrapperEl}
    onpointerdown={handlePointerDown}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerCancel}
    role="presentation"
  >
    <div
      class="perspective"
      style:width={isPortrait ? layout.portraitW : layout.landscapeW}
      style:height={isPortrait ? layout.portraitH : layout.landscapeH}
      style:perspective={isPortrait ? layout.portraitPerspective : layout.landscapePerspective}
      style:perspective-origin={isPortrait ? layout.portraitEye : layout.landscapeEye}
      style:transform="translateX({bookOffset})"
    >
      {#if !isPortrait}
        {#if bookOpen}
          <div
            class="binding-shadow"
            style:transform="translateX(-50%) translateZ({DEPTH_OVERLAY}px)"
            aria-hidden="true"
          ></div>
        {/if}
        <!-- Static right-side paper backdrop. Hidden during the
             open-from-closed-back animation so the right side reads
             as "interior not yet revealed" (void) rather than
             "blank paper page" while the back cover rotates away. -->
        {#if flipped < total && !(animation && animation.startFlipped === total)}
          <div class="static-right">
            <div class="page-edge" aria-hidden="true"></div>
          </div>
        {/if}
      {/if}


      <!-- ─── LEAVES ─── -->
      {#each pages as page, i (i)}
        {@const leafFlipped = isFlippedFor(i)}
        {@const leafActive = isActiveLeaf(i)}
        <div
          class="leaf"
          class:portrait-leaf={isPortrait}
          class:landscape-leaf={!isPortrait}
          style:transform={transformFor(i)}
          style:transition={transitionFor(i)}
          role="group"
          aria-label={page.label}
          inert={!leafActive}
        >
          <!-- Front face -->
          <div
            class="face front"
            class:recto={!isPortrait}
            class:shadow-right={!leafFlipped}
          >
            {#if page.pageLayout === 'cover'}
              <CoverPage variant={page.variant}/>
            {:else}
              <ContentPage {page} number={pageNumbers[i]} vine={vineSide[i]} registerScrollArea={(el) => registerContentRef(i, el)} onCardNavigate={handleCardNavigate} onContents={isPortrait ? openContents : undefined} headPath={isPortrait ? (page.slug ?? '') : undefined}/>
              <button class="edge-click edge-back" type="button" onclick={goBack} disabled={busy} tabindex="-1" aria-hidden="true"></button>
              <button class="edge-click edge-fwd" type="button" onclick={goForward} disabled={busy} tabindex="-1" aria-hidden="true"></button>
              <Dogear direction="forward" onclick={goForward} disabled={busy}/>
              {#if isPortrait}
                <!-- Single-page layout has no visible verso, so the back
                     dogear rides the recto's top-left corner. -->
                <Dogear direction="back" onclick={goBack} disabled={busy}/>
              {/if}
            {/if}
          </div>

          <!-- Back face -->
          {#if isPortrait}
            <div class="face back-y">
              {#if page.backFace === 'cover'}
                <CoverPage variant="back"/>
              {:else}
                <div class="paper-back"></div>
              {/if}
            </div>
          {:else}
            <div class="face back-y verso" class:shadow-left={leafFlipped}>
              {#if page.backFace === 'cover'}
                <CoverPage variant="back"/>
              {:else}
                <TocPage {tocEntries} {pageSections} activePage={i + 1} onNavigate={goTo} onFlipBack={goBack} onScrollToSection={scrollToSection}/>
                <button class="edge-click edge-back" type="button" onclick={goBack} disabled={busy} tabindex="-1" aria-hidden="true"></button>
                <button class="edge-click edge-fwd" type="button" onclick={goForward} disabled={busy} tabindex="-1" aria-hidden="true"></button>
                <Dogear direction="back" onclick={goBack} disabled={busy}/>
              {/if}
            </div>
          {/if}
        </div>
      {/each}


      <!-- Open/close affordance -->
      {#if bookPosition !== 'open'}
        <!-- Closed (front cover or back cover): click/Enter/Space to (re-)open.
             Native <button> handles Enter and Space; no manual key handler needed. -->
        <button
          class="click-zone"
          type="button"
          style:transform="translateX({isPortrait && bookPosition === 'closed-back' ? '-100%' : '0'}) translateZ({DEPTH_UI}px)"
          onclick={handleClick}
          aria-label={bookPosition === 'closed-front' ? 'Open the book' : 'Re-open the book'}
        ></button>
      {/if}
    </div>


    {#if !isPortrait && !bookOpen}
      <div class="hint" aria-hidden="true">
        click to open
      </div>
    {/if}
  </div>

  <!-- Single-page layout: the contents, as a bottom sheet over the page.
       (The spread shows them on every verso instead.) -->
  {#if isPortrait}
    <dialog
      class="contents-sheet"
      bind:this={contentsSheet}
      aria-label="Contents"
      onclick={handleSheetClick}
      onclose={() => (sheetOpen = false)}
    >
      <div class="sheet-body">
        <button
          class="sheet-handle"
          type="button"
          aria-label="Close contents"
          onclick={closeContents}
          onpointerdown={handleSheetHandleDown}
          onpointerup={handleSheetHandleUp}
        ><span aria-hidden="true"></span></button>
        <TocPage {tocEntries} {pageSections} activePage={flipped} compact onNavigate={navigateFromContents} onScrollToSection={sectionFromContents}/>
      </div>
    </dialog>
  {/if}

  <div class="ambient-glow" aria-hidden="true"></div>
</main>


<style>
  /* @keyframes sigilPulse moved into CoverPage.svelte (its sole consumer) as
     a `-global-` keyframe — was a cross-component orphan defined here (D5). */

  .tome-root {
    width: 100vw; min-height: 100vh;
    display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    padding: 0; box-sizing: border-box;
    user-select: none;
    background: var(--tome-bg-void);
    font-family: var(--tome-font-fallback);
    /* Clip our own 3D rotation overflow so leaves can't bleed past the void;
       body itself can scroll (browser zoom / reflow). */
    overflow: hidden;
  }

  .tome-root.portrait {
    padding: 4px;
  }

  /* ─── Contents sheet (single-page layout) ─── */
  .contents-sheet {
    /* Anchor to the bottom edge: the folio that opens it lives there. */
    position: fixed;
    inset: auto 0 0 0;
    width: 100%; max-width: 640px;
    max-height: 72vh;
    margin: 0 auto;
    padding: 0;
    border: none;
    border-radius: 14px 14px 0 0;
    background: var(--tome-bg-paper);
    box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.45);
    overflow: hidden;
    user-select: text;
  }
  .contents-sheet[open] { display: flex; animation: sheet-rise 0.28s cubic-bezier(0.2, 0.8, 0.2, 1); }
  .contents-sheet::backdrop { background: rgba(5, 5, 12, 0.55); }

  .sheet-body {
    flex: 1; min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: env(safe-area-inset-bottom);
  }

  /* The grab handle: a 44px-tall hit target around a small bar. */
  .sheet-handle {
    position: sticky; top: 0; z-index: 1;
    display: grid; place-items: center;
    width: 100%; height: 44px;
    padding: 0; border: none;
    background: inherit;
    cursor: grab;
    touch-action: none;
  }
  .sheet-handle span {
    width: 40px; height: 4px; border-radius: 2px;
    background: var(--tome-ink-light);
  }
  .sheet-handle:focus-visible { outline: 2px solid rgba(45, 107, 63, 0.7); outline-offset: -4px; }

  @keyframes sheet-rise {
    from { transform: translateY(100%); }
    to { transform: translateY(0); }
  }

  /* Vertical pans scroll the page (browser); horizontal drags turn it (us). */
  .wrapper,
  .wrapper :global(.scroll-area) { touch-action: pan-y pinch-zoom; }

  .wrapper { position: relative; }

  .perspective {
    position: relative;
    transform-style: preserve-3d;
    transition: transform 600ms cubic-bezier(0.4, 0, 0.2, 1);
  }

  /* ─── Leaf ─── */
  .leaf {
    position: absolute; top: 0;
    transform-style: preserve-3d;
  }

  .portrait-leaf {
    left: 0; width: 100%; height: 100%;
    transform-origin: left center;
  }

  .landscape-leaf {
    left: 50%; width: 50%; height: 100%;
    transform-origin: left center;
  }

  /* ─── Face ─── */
  .face {
    position: absolute; top: 0; left: 0;
    width: 100%; height: 100%;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
    overflow: hidden; border-radius: 3px;
    /* Own stacking context. Without it, the face's backface-visibility:hidden
       flattening surface re-sorts any transformed descendant (the dogear's
       :hover scale) to the bottom of the paint order — z-index is ignored —
       dropping the dogear behind the overlapping .edge-click strip. The
       pointer then lands on .edge-click, mouseleave fires, :hover reverts,
       and the dogear pulses in/out of hover. isolate forces DOM-order
       stacking so the scaled dogear stays on top. */
    isolation: isolate;
  }

  .back-y { transform: rotateY(180deg); }

  .paper-back {
    width: 100%; height: 100%;
    background: var(--tome-bg-paper);
  }

  .recto  { border-radius: 0 3px 3px 0; }
  .verso  { border-radius: 3px 0 0 3px; }

  .shadow-right  { box-shadow: 3px 0 12px rgba(0,0,0,0.15); }
  .shadow-left   { box-shadow: -3px 0 12px rgba(0,0,0,0.15); }

  /* ─── Landscape panels ─── */
  .binding-shadow {
    position: absolute;
    top: 0; left: 50%;
    width: 24px; height: 100%;
    pointer-events: none;
    background: linear-gradient(90deg,
      transparent, rgba(0,0,0,.05) 35%,
      rgba(0,0,0,.07) 50%, rgba(0,0,0,.05) 65%,
      transparent
    );
  }

  .static-right {
    position: absolute;
    top: 0; right: 0;
    width: 50%; height: 100%;
    overflow: hidden;
    border-radius: 0 3px 3px 0;
    background: var(--tome-bg-paper);
  }

  .page-edge {
    position: absolute;
    top: 4px; bottom: 4px; left: 0;
    width: 4px;
    background: repeating-linear-gradient(
      to bottom,
      rgba(0,0,0,.03),
      rgba(0,0,0,.03) 1px,
      rgba(255,255,255,.04) 1px,
      rgba(255,255,255,.04) 2px
    );
    border-radius: 1px 0 0 1px;
  }

  /* ─── Click zones ─── */
  .click-zone {
    position: absolute; inset: 0;
    cursor: pointer;
    /* Neutralize <button> defaults so the zone is a transparent activator */
    background: transparent;
    border: none;
    padding: 0; margin: 0;
    color: inherit;
    font: inherit;
  }

  .click-zone:focus-visible {
    outline: 2px solid rgba(201, 168, 76, 0.7);
    outline-offset: 4px;
    border-radius: 3px;
  }

  /* ─── Padding-edge click zones ─── */
  /* Start below the dogear corner (50px tall) so the two affordances don't
     overlap — the dogear owns its corner, the strip owns the edge beneath it.
     The redundancy was harmless (both fire the same nav) but left the corner
     with a featureless strip stacked over the visible dogear. */
  .edge-click {
    position: absolute;
    top: 50px; bottom: 0;
    width: 32px;
    padding: 0; margin: 0;
    background: transparent;
    border: none;
    cursor: pointer;
  }

  .edge-back { left: 0; }
  .edge-fwd { right: 0; }

  .edge-click:disabled { cursor: default; }

  /* Fingers swipe; on a coarse pointer the strips would only sit over the
     text's margins, stealing taps and the start of vertical pans. */
  @media (pointer: coarse) {
    .edge-click { display: none; }
  }

  .hint {
    text-align: center; margin-top: 8px;
    font-family: var(--tome-font-body);
    color: var(--tome-gold);
    font-size: var(--tome-text-caption); opacity: 0.7;
    letter-spacing: 0.1em;
  }

  .ambient-glow {
    position: fixed;
    top: 50%; left: 50%;
    transform: translate(-50%, -50%);
    width: 600px; height: 400px;
    pointer-events: none; z-index: 0;
    background: radial-gradient(ellipse, rgba(201, 168, 76, 0.03) 0%, transparent 70%);
  }
</style>
