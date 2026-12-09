<script lang="ts">
/** `onclick` makes the folio a control (single-page layout: it opens the
 *  contents sheet); without it the folio is plain text. */
let { number, onclick }: { number: string | null; onclick?: () => void } = $props();
</script>

{#if onclick}
  <!-- The fleurons are the contents' own mark (copper ❦), so the folio
       points at where it leads. -->
  <button class="page-number folio-link" type="button" {onclick} aria-haspopup="dialog" aria-label="Contents (page {number})">
    <span class="fleuron" aria-hidden="true">❦</span> {number} <span class="fleuron" aria-hidden="true">❦</span>
  </button>
{:else}
  <div class="page-number">
    — {number} —
  </div>
{/if}

<style>
  .page-number {
    position: absolute;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    font-family: var(--tome-font-heading);
    color: var(--tome-ink-light);
    font-size: var(--tome-text-caption);
    opacity: 0.75;
  }

  .folio-link {
    background: none;
    border: none;
    padding: 6px 12px;
    margin: 0;
    font: inherit;
    font-family: var(--tome-font-heading);
    color: var(--tome-ink);
    opacity: 1;
    cursor: pointer;
    border-radius: 3px;
    transition: background 0.2s;
  }

  .fleuron {
    color: var(--tome-copper);
    font-size: var(--tome-text-body);
    vertical-align: -1px;
  }

  .folio-link:hover {
    background: rgba(184, 115, 51, 0.1);
  }

  .folio-link:focus-visible {
    outline: 2px solid rgba(184, 115, 51, 0.7);
    outline-offset: 2px;
  }
</style>
