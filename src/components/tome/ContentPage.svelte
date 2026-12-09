<script lang="ts">
import type { TomePage } from "../../lib/page";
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
  onFolio,
  headPath,
  onHome,
}: {
  page: TomePage;
  number: string | null;
  vine: string;
  registerScrollArea?: (el: HTMLElement | null) => void;
  onCardNavigate?: (href: string) => void;
  onFolio?: () => void;
  /** Single-page layout: the running head, `❦/dyllan.to/<headPath>`, marks
   *  whose book this is on every page (the spread's versos already do). */
  headPath?: string;
  onHome?: () => void;
} = $props();

/** Plain left-clicks turn to the cover; modified clicks open "/" natively. */
function home(e: MouseEvent) {
  if (!onHome || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  onHome();
}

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

    <!-- Epigraph layout (centered quote, optional attribution). MODE-gated on
         page.block; the refine guarantees a quote is present here. -->
    {#if page.block === 'epigraph'}
      <div class="centered">
        {#if page.prompt}
          <div class="prompt">&gt; {page.prompt}</div>
        {/if}
        <blockquote>{page.quote}</blockquote>
        {#if page.attribution}
          <div class="rule"></div>
          <p class="attribution">&mdash; {page.attribution}</p>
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
    <div class="running-head">
      <a class="home" href="/" onclick={home}><span class="glyph" aria-hidden="true">❦</span>/dyllan.to</a>{headPath ? `/${headPath}` : ''}
    </div>
  {/if}

  <PageNumber {number} onclick={onFolio}/>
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
  }

  .home {
    color: inherit;
    text-decoration: none;
    padding: 2px 4px;
    margin: -2px -4px;
    border-radius: 2px;
    transition: background 0.2s;
  }

  .home:hover { background: rgba(45, 107, 63, 0.08); }
  .home:focus-visible {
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
