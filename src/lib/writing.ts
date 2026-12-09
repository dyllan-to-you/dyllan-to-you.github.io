/**
 * Writing schema + renderer.
 *
 * Source of truth for a writing is a YAML holograph:
 *   id, frontmatter, voices, body (blocks), spans (table), prompts (table)
 *
 * MVP scope — enough to carry "We Fed Machines an Atlas..." and any near-term
 * successor. Later additions (drafts, thread weights, source-message refs,
 * outline tree, nested sections) slot in without breaking existing fields.
 *
 * Reference convention: local ids within a file are bare strings (`s001`,
 * `pr001`). Cross-file refs use scheme:id (`writing:<slug>`, `voice:justice-inline`,
 * `prompt:atlas/pr001`). MVP is single-file only; scheme parsing is reserved.
 */

import { z } from "astro/zod";
import { escapeHtml } from "./html";

// ────────────────────────────────────────────────────────────────────────────
// Schema
// ────────────────────────────────────────────────────────────────────────────

export const VoiceSchema = z.object({
  class: z.string(), // e.g. "voice-justice-inline"
  kind: z.enum(["author", "agent", "braid"]),
  label: z.string(),
});

const LegendBlock = z.object({
  kind: z.literal("legend"),
  content: z.string(),
});

const ParagraphBlock = z.object({
  kind: z.literal("paragraph"),
  id: z.string(),
  content: z.string(),
});

const SeparatorBlock = z.object({
  kind: z.literal("separator"),
});

export const BlockSchema = z.discriminatedUnion("kind", [
  LegendBlock,
  ParagraphBlock,
  SeparatorBlock,
]);

export const SpanSchema = z.object({
  voice: z.array(z.string()).min(1),
  prompt: z.string().optional(),
  text: z.string(),
  drafts: z.array(z.string()).optional(),
});

export const PromptSchema = z.object({
  justice: z.string().optional(),
  claude: z.string().optional(), // legacy Claude Code writings
  agent: z.string().optional(), // model-neutral summary for new writings
  agentName: z.string().optional(), // attribution label, e.g. "Pi (OpenAI GPT-6.1)"
  notes: z.string().optional(),
  // Origin pointer into the session transcript for the turn that shaped this
  // prompt. Evidence, never rendered.
  source: z.string().optional(),
});

// "Writing" is the umbrella for every authored work. Three axes, kept apart:
//   form      — what it is: essay | poem | line | paper
//   voice     — who wrote it: span attribution (voices/body/spans) for
//               co-authored prose, or plain `text` for a single voice; a line
//               that isn't Justice's own carries `attribution`
//   placement — where it shows: every form but `line` is a chapter of the book
//               (`isChapter`); `epigraph: true` puts it on the epigraph die
export const WritingSchema = z
  .object({
    // NOTE: the decorative `id: writing:<slug>` field in the YAML is intentionally
    // NOT in this schema. Routing keys off `entry.id` (the filename, e.g.
    // `ur-manifesto`), never `data.id`; z.object strips the YAML `id` line so no
    // path can ever be built from the colon-bearing decorative id (R18 / D-ID).
    title: z.string(),
    description: z.string().optional(),
    date: z.coerce.date(),
    draft: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
    form: z.enum(["essay", "poem", "line", "paper"]).default("essay"),
    attribution: z.string().optional(),
    epigraph: z.boolean().default(false),
    // Single-voice works: the words verbatim, line breaks kept. Blank lines
    // split stanzas. Mutually exclusive with body/spans (refine below).
    text: z.string().optional(),
    voices: z.record(z.string(), VoiceSchema).default({}),
    body: z.array(BlockSchema).default([]),
    spans: z.record(z.string(), SpanSchema).default({}),
    prompts: z.record(z.string(), PromptSchema).default({}),
  })
  .superRefine((w, ctx) => {
    const hasText = w.text !== undefined && w.text.trim() !== "";
    const hasBody = w.body.length > 0;
    if (hasText === hasBody) {
      ctx.addIssue({
        code: "custom",
        message: "a writing carries exactly one of `text` (single voice) or `body` (span-attributed)",
        path: hasText ? ["body"] : ["text"],
      });
    }
  });

/** Every form but a bare line is a chapter: routed, injected, listed. */
export function isChapter(data: { form: Writing["form"] }): boolean {
  return data.form !== "line";
}

export type Writing = z.infer<typeof WritingSchema>;
export type Voice = z.infer<typeof VoiceSchema>;
export type Block = z.infer<typeof BlockSchema>;
export type Span = z.infer<typeof SpanSchema>;
export type Prompt = z.infer<typeof PromptSchema>;

// ────────────────────────────────────────────────────────────────────────────
// Renderer
// ────────────────────────────────────────────────────────────────────────────

const SPAN_PLACEHOLDER = /\{s:([a-zA-Z0-9_-]+)\}/g;

/** Render the writing body to a single HTML string. */
export function renderBody(writing: Writing): string {
  if (writing.text !== undefined) return renderText(writing.text);
  return writing.body.map((block) => renderBlock(block, writing)).join("\n");
}

/** Plain text → stanzas: blank lines split paragraphs, newlines become <br />. */
export function renderText(text: string): string {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((stanza) => `<p class="verse">${stanza.split("\n").map(escapeHtml).join("<br />")}</p>`)
    .join("\n");
}

/** Estimate reading time in minutes. 234 wpm sits just below Brysbaert (2019)'s
 *  meta-analytic average of 238 wpm for English silent reading, biased slightly
 *  toward the conservative side for thoughtful prose. */
export function getReadingTime(writing: Writing, wordsPerMinute = 234): number {
  const text = renderBody(writing).replace(/<[^>]+>/g, " ");
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / wordsPerMinute));
}

function renderBlock(block: Block, writing: Writing): string {
  switch (block.kind) {
    case "legend":
      return `<div class="voice-legend">${resolveSpans(block.content, writing)}</div>`;
    case "paragraph":
      return `<p>${resolveSpans(block.content, writing)}</p>`;
    case "separator":
      return `<hr />`;
  }
}

/** Recursively replace {s:id} placeholders with rendered span HTML. */
function resolveSpans(content: string, writing: Writing, seen: Set<string> = new Set()): string {
  return content.replace(SPAN_PLACEHOLDER, (_, id: string) => {
    if (seen.has(id)) {
      throw new Error(`Span cycle detected at ${id} (writing "${writing.title}")`);
    }
    const span = writing.spans[id];
    if (!span) {
      throw new Error(`Unknown span id: ${id} (writing "${writing.title}")`);
    }
    return renderSpan(id, span, writing, new Set([...seen, id]));
  });
}

function renderSpan(id: string, span: Span, writing: Writing, seen: Set<string>): string {
  const classes = span.voice.map((v) => {
    const voice = writing.voices[v];
    if (!voice) throw new Error(`Unknown voice: ${v} (span ${id}, writing "${writing.title}")`);
    return voice.class;
  });

  const attrs: string[] = [`class="${classes.join(" ")}"`];

  // Voice-collab carries the hover affordance; inline-only voices do not.
  // Per voice-attribution.md rule 6 + 7.
  if (span.prompt) {
    const prompt = writing.prompts[span.prompt];
    if (!prompt) {
      throw new Error(`Unknown prompt: ${span.prompt} (span ${id}, writing "${writing.title}")`);
    }
    attrs.push(`data-prompt="${escapeHtml(formatPrompt(prompt))}"`);
  }

  // Voice-collab spans carry the hover-revealed prompt strip; make them
  // keyboard-reachable so the affordance isn't mouse-only. StickyNote attaches
  // focusin/focusout listeners alongside its mouseover/mouseout handlers.
  if (classes.some((c) => c === "voice-collab")) {
    attrs.push(`tabindex="0"`);
  }

  const inner = resolveSpans(span.text, writing, seen);
  return `<span ${attrs.join(" ")}>${inner}</span>`;
}

function formatPrompt(prompt: Prompt): string {
  const parts: string[] = [];
  if (prompt.justice) parts.push(`Justice: ${prompt.justice}`);
  if (prompt.claude) parts.push(`Claude: ${prompt.claude}`);
  if (prompt.agent) parts.push(`${prompt.agentName || "Agent"}: ${prompt.agent}`);
  if (prompt.notes) parts.push(prompt.notes);
  return parts.join("\n\n");
}
