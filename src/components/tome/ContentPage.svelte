<script lang="ts">
import type { EpigraphFace, TomePage } from "../../lib/page";
import ChapterHeader from "./ChapterHeader.svelte";
import CircuitVine from "./CircuitVine.svelte";
import PageNumber from "./PageNumber.svelte";
import ProjectCard from "./ProjectCard.svelte";

let {
  page,
  number,
  vine,
  registerScrollArea,
  onCardNavigate,
  onContents,
  headPath,
}: {
  page: TomePage;
  number: string | null;
  vine: string;
  registerScrollArea?: (el: HTMLElement | null) => void;
  onCardNavigate?: (href: string) => void;
  /** Single-page layout: opens the contents sheet, from the folio and the
   *  running head alike. */
  onContents?: () => void;
  /** Single-page layout: the running head, `❦/dyllan.to/<headPath>`, marks
   *  whose book this is on every page (the spread's versos already do). The
   *  cover is reached by turning back, not from here. */
  headPath?: string;
} = $props();

/* Epigraph die. Face 0 is the page's own quote — every visit opens on it, so
   the epigraph isn't a message of the day; a roll is the reader's choice. An
   honest die: a roll can land on the face already showing, and the tumble
   (keyed on `rolls`) shows it landed anyway. */
const faces = $derived<EpigraphFace[]>(
  page.block === "epigraph" && page.quote
    ? [{ text: page.quote, attribution: page.attribution }, ...(page.faces ?? [])]
    : [],
);
let face = $state(0);
let rolls = $state(0);
const shown = $derived(faces[face]);

function roll() {
  face = Math.floor(Math.random() * faces.length);
  rolls += 1;
}

// Pip layouts for a d6, on a 24×24 face. Three is a triangle, not the usual
// diagonal — and it's where the die rests: face 0 (the inscription) shows
// three, the rest take 1, 2, 4, 5, 6 in order and wrap beyond that.
const PIPS: [number, number][][] = [
  [[12, 12]],
  [[7, 7], [17, 17]],
  [[12, 7], [6.8, 16.5], [17.2, 16.5]],
  [[7, 7], [17, 7], [7, 17], [17, 17]],
  [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
  [[7, 7], [7, 12], [7, 17], [17, 7], [17, 12], [17, 17]],
];
const OTHER_PIPS = [1, 2, 4, 5, 6];
const pips = $derived(PIPS[(face === 0 ? 3 : OTHER_PIPS[(face - 1) % OTHER_PIPS.length]) - 1]);

let scrollAreaEl = $state<HTMLElement | null>(null);

$effect(() => {
  registerScrollArea?.(scrollAreaEl);
  return () => registerScrollArea?.(null);
});
</script>

<!-- Render MODE is driven by the `block` discriminant (page.ts PageSchema),
     NOT by sniffing quote/lines presence. The schema's .superRefine guarantees
     the fields match the block, so these branches can trust the tag. The
     orthogonal slots below (chapter/header/body/cards/closing) stay
     presence-checked — they compose freely within a `flow` block. -->
<div class="page" class:epigraph={page.block === 'epigraph'} class:colophon={page.block === 'colophon'}>
  {#if page.block !== 'colophon'}
    <CircuitVine page={vine}/>
  {/if}

  <!-- tabindex=0 so keyboard users can scroll the prose via PageDown/PageUp/
       arrows when the area has no focusable content inside. Inert leaves
       still have their scroll-areas excluded from Tab order. -->
  <div class="scroll-area" bind:this={scrollAreaEl} tabindex="0">
    <!-- Draft banner — dev-only by construction (drafts filtered in prod). -->
    {#if page.draft}
      <div class="draft-banner" role="status">DRAFT &mdash; not published in production</div>
    {/if}

    <!-- Chapter header (if present) -->
    {#if page.chapter}
      <ChapterHeader number={page.chapter.number} title={page.chapter.title} subtitle={page.chapter.subtitle}/>
    {/if}

    <!-- Terminal header label (if present, no chapter) -->
    {#if page.header && !page.chapter}
      <div class="header">&gt; {page.header}</div>
    {/if}

    <!-- Epigraph layout (centered quote, optional attribution, the die when
         there are faces to roll). MODE-gated on page.block; the refine
         guarantees a quote is present here, so `shown` is defined. -->
    {#if page.block === 'epigraph' && shown}
      <div class="centered">
        {#if page.prompt}
          <div class="prompt">&gt; {page.prompt}</div>
        {/if}
        <div aria-live="polite">
          <blockquote class:verse={shown.text.includes('\n')}>{shown.text}</blockquote>
          {#if shown.attribution}
            <div class="rule"></div>
            <p class="attribution">&mdash; {shown.attribution}</p>
          {/if}
        </div>
        {#if faces.length > 1}
          <button class="die" type="button" onclick={roll} aria-label="Roll the stone die for another epigraph">
            {#key rolls}
              <svg class:tumble={rolls > 0} viewBox="0 0 24 24" width="30" height="30" aria-hidden="true">
                <rect class="stone" x="1.5" y="1.5" width="21" height="21" rx="5"/>
                {#each pips as [cx, cy]}
                  <circle class="pip" {cx} {cy} r="1.9"/>
                {/each}
              </svg>
            {/key}
          </button>
        {/if}
      </div>
    {/if}

    <!-- Page body (pre-rendered HTML from YAML) -->
    {#if page.body}
      <div class="body">
        {@html page.body}
      </div>
    {/if}

    <!-- Cards (if present) -->
    {#if page.cards && page.cards.length > 0}
      <div class="cards">
        {#each page.cards as card}
          <ProjectCard
            name={card.name}
            description={card.description}
            href={card.href}
            onNavigate={card.href && onCardNavigate ? () => onCardNavigate(card.href) : undefined}
          />
        {/each}
      </div>
    {:else if page.cardsSource === 'writings'}
      <div class="empty-state">
        <span class="prompt">&gt;</span> no posts yet. the ink is still wet.
      </div>
    {/if}

    <!-- Closing terminal text (if present) -->
    {#if page.closing}
      <p class="closing">
        {#each page.closing.split('\n') as line, i}
          {#if i > 0}<br/>{/if}
          &gt; {line}
        {/each}
      </p>
    {/if}

    <!-- Colophon lines. MODE-gated on page.block; the refine guarantees
         `lines` is present, the `&& page.lines` narrows the optional type. -->
    {#if page.block === 'colophon' && page.lines}
      <div class="colophon-label">&gt; colophon</div>
      <div class="colophon-rule"></div>
      <div class="colophon-body">
        {#each page.lines as line, i}
          {#if i === page.lines.length - 1}
            <div class="thin-rule"></div>
          {/if}
          <p
            class:italic={line.italic}
            class:imprint={line.mono}
          >
            {line.text}
          </p>
        {/each}
      </div>
    {/if}
  </div>

  {#if headPath !== undefined}
    <button class="running-head" type="button" onclick={onContents} aria-haspopup="dialog" aria-label="/dyllan.to{headPath ? `/${headPath}` : ''}: contents">
      <span class="glyph" aria-hidden="true">❦</span>/dyllan.to{headPath ? `/${headPath}` : ''}
    </button>
  {/if}

  <PageNumber {number} onclick={onContents}/>
</div>

<style>
  .page {
    width: 100%; height: 100%; box-sizing: border-box;
    /* Bottom padding clears the folio (bottom: 16px, ~30px tall) so the
       scroll-area's fade ends above it instead of running under it. */
    padding: 60px 32px 52px; position: relative;
    background: var(--tome-bg-paper);
    display: flex; flex-direction: column;
  }

  /* ─── Running head (single-page layout) ─── */
  .running-head {
    position: absolute;
    top: 20px; left: 50%;
    transform: translateX(-50%);
    max-width: calc(100% - 120px); /* clear both corner dogears */
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-family: var(--tome-font-mono);
    font-size: var(--tome-text-chrome);
    letter-spacing: 0.04em;
    color: var(--tome-term-green);
    /* A button that reads as the running head it is. */
    background: none; border: none;
    padding: 2px 4px; margin: 0;
    border-radius: 2px;
    cursor: pointer;
    transition: background 0.2s;
  }

  .running-head:hover { background: rgba(45, 107, 63, 0.08); }
  .running-head:focus-visible {
    outline: 2px solid rgba(45, 107, 63, 0.7);
    outline-offset: 2px;
  }

  .glyph {
    color: var(--tome-copper);
    margin-right: 2px;
    font-size: var(--tome-text-body);
    vertical-align: -1px;
  }

  .scroll-area {
    flex: 1; min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    mask-image: linear-gradient(to bottom, black calc(100% - 32px), transparent);
    -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 32px), transparent);
    padding-bottom: 32px;
    /* Re-enable text selection inside the readable content area; the tome
       root disables selection globally to prevent stray drags during page
       flips, but the prose itself should be selectable. */
    user-select: text;
    -webkit-user-select: text;
    /* Scroll-area is keyboard-focusable for PageDown/arrow scrolling on
       prose pages with no inner focusable content. The focus-visible
       outline lives just inside so it doesn't fight the page-edge frame. */
    outline: none;
  }
  .scroll-area:focus-visible {
    box-shadow: inset 0 0 0 2px rgba(45, 107, 63, 0.4);
    border-radius: 2px;
  }

  /* Subtle scrollbar that matches the parchment aesthetic */
  .scroll-area::-webkit-scrollbar { width: 4px; }
  .scroll-area::-webkit-scrollbar-track { background: transparent; }
  .scroll-area::-webkit-scrollbar-thumb {
    background: var(--tome-copper, rgba(160, 120, 60, 0.3));
    border-radius: 2px;
  }
  .scroll-area { scrollbar-width: thin; scrollbar-color: var(--tome-copper, rgba(160, 120, 60, 0.3)) transparent; }

  /* ─── Epigraph ─── */
  .epigraph .scroll-area {
    display: flex; flex-direction: column;
    align-items: center; justify-content: center;
  }
  .centered {
    text-align: center;
  }
  .prompt {
    font-family: var(--tome-font-mono);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-caption); letter-spacing: 0.05em;
    margin-bottom: 16px;
  }
  blockquote {
    font-family: var(--tome-font-body);
    color: var(--tome-ink);
    font-size: var(--tome-text-title); font-style: italic;
    text-align: center; line-height: 1.8;
    max-width: 80%; margin: 0 auto;
  }
  /* A poem keeps its lines; at title size seven of them would swamp the page. */
  blockquote.verse {
    white-space: pre-line;
    max-width: 100%; /* a poem's line is a unit — don't wrap it short */
    font-size: var(--tome-text-body);
    line-height: 1.7;
  }

  /* ─── Epigraph die ─── */
  .die {
    margin-top: 28px;
    /* 44px hit target around a 30px die (WCAG 2.5.5). */
    width: 44px; height: 44px;
    padding: 0; border: none; background: none;
    border-radius: 6px;
    cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center;
  }
  .die:focus-visible {
    outline: 2px solid rgba(45, 107, 63, 0.7);
    outline-offset: 2px;
  }
  .die:hover .stone { fill: rgba(120, 104, 84, 0.22); }
  /* Weathered stone: a dim fill with a full-strength edge and pips —
     --tome-ink-light clears 3:1 for a UI graphic at full opacity (T5). */
  .stone {
    fill: rgba(120, 104, 84, 0.12);
    stroke: var(--tome-ink-light);
    stroke-width: 1.2;
    transition: fill 0.2s;
  }
  .pip { fill: var(--tome-ink-light); }

  .tumble { animation: tumble 0.55s cubic-bezier(0.3, 1.4, 0.5, 1); }
  @keyframes tumble {
    0%   { transform: rotate(0deg) scale(1); }
    40%  { transform: rotate(200deg) scale(0.82); }
    100% { transform: rotate(360deg) scale(1); }
  }
  @media (prefers-reduced-motion: reduce) {
    .tumble { animation: none; }
  }

  .rule {
    width: 60px; height: 1px; margin: 20px auto;
    background: linear-gradient(90deg, transparent, var(--tome-copper), transparent);
  }
  .attribution {
    font-family: var(--tome-font-mono);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-caption); letter-spacing: 0.1em;
  }

  /* ─── Body (pre-rendered HTML from YAML) ─── */
  .body {
    font-family: var(--tome-font-body);
    color: var(--tome-ink);
    font-size: var(--tome-text-body); line-height: 1.7;
  }
  .body :global(p) { margin: 0 0 14px; }
  .body :global(p:last-child) { margin: 0; }

  /* Section labels — h2 rendered as terminal-green labels */
  .body :global(h2) {
    font-family: var(--tome-font-mono);
    color: var(--tome-term-green);
    font-size: var(--tome-text-caption); letter-spacing: 0.1em; margin: 0 0 4px;
    font-weight: normal;
  }
  .body :global(h2::before) { content: "> "; }

  /* Section rules */
  .body :global(hr) {
    width: 60px; height: 1px; border: none; margin: 12px 0;
    background: linear-gradient(90deg, rgba(45, 107, 63, 0.27), transparent);
  }

  /* ─── Header ─── */
  .header {
    font-family: var(--tome-font-mono);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-caption); letter-spacing: 0.05em;
    margin-bottom: 12px;
  }

  /* ─── Cards ─── */
  .cards { display: flex; flex-direction: column; gap: 14px; }

  /* ─── Empty state (no published writings) ─── */
  .empty-state {
    font-family: var(--tome-font-mono);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-chrome); letter-spacing: 0.05em;
    padding: 24px 0;
  }
  .empty-state .prompt { opacity: 0.6; }

  /* ─── Closing ─── */
  .closing {
    font-family: var(--tome-font-mono);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-caption); line-height: 1.9; letter-spacing: 0.02em;
  }

  /* ─── Colophon ─── */
  .colophon-label {
    font-family: var(--tome-font-mono);
    color: var(--tome-term-green);
    font-size: var(--tome-text-caption); letter-spacing: 0.1em; margin-bottom: 16px; text-align: center;
  }
  .colophon-rule {
    width: 40px; height: 1px; margin: 0 auto 20px;
    background: linear-gradient(90deg, transparent, var(--tome-gold), transparent);
  }
  .colophon-body {
    font-family: var(--tome-font-body);
    color: var(--tome-ink);
    font-size: var(--tome-text-chrome); text-align: center; line-height: 1.8;
  }
  .colophon-body p { margin: 0 0 12px; }
  .italic { font-style: italic; }
  .thin-rule {
    width: 20px; height: 1px; margin: 16px auto; opacity: 0.3;
    background: var(--tome-copper);
  }
  .imprint {
    font-family: var(--tome-font-mono);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-caption); margin: 0;
  }

  /* ─── Draft banner (dev-only) ─── */
  .draft-banner {
    font-family: var(--tome-font-mono);
    font-size: var(--tome-text-caption);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--tome-error);
    background: repeating-linear-gradient(
      45deg,
      rgba(184, 51, 51, 0.10),
      rgba(184, 51, 51, 0.10) 8px,
      rgba(184, 51, 51, 0.20) 8px,
      rgba(184, 51, 51, 0.20) 16px
    );
    border: 1px dashed rgba(122, 31, 31, 0.55);
    padding: 8px 12px;
    margin: 0 0 16px;
    border-radius: 2px;
    text-align: center;
    font-weight: 500;
  }
</style>
