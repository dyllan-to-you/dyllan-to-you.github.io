import { describe, expect, it } from "vitest";
import { isChapter, renderBody, WritingSchema } from "./writing";

const base = { title: "T", date: "2026-10-30" };

describe("WritingSchema", () => {
  it("accepts a single-voice text writing and defaults the span tables", () => {
    const w = WritingSchema.parse({ ...base, form: "poem", text: "a\nb" });
    expect(w.form).toBe("poem");
    expect(w.epigraph).toBe(false);
    expect(w.body).toEqual([]);
  });

  it("defaults form to essay", () => {
    const w = WritingSchema.parse({ ...base, body: [{ kind: "separator" }] });
    expect(w.form).toBe("essay");
  });

  it("rejects a writing with neither text nor body", () => {
    expect(WritingSchema.safeParse(base).success).toBe(false);
  });

  it("rejects a writing with both text and body", () => {
    const r = WritingSchema.safeParse({ ...base, text: "x", body: [{ kind: "separator" }] });
    expect(r.success).toBe(false);
  });
});

describe("renderBody (text)", () => {
  it("keeps line breaks, splits stanzas on blank lines, escapes", () => {
    const w = WritingSchema.parse({ ...base, text: "one\ntwo <3\n\nthree\n" });
    expect(renderBody(w)).toBe('<p class="verse">one<br />two &lt;3</p>\n<p class="verse">three</p>');
  });
});

describe("isChapter", () => {
  it("is every form but a bare line", () => {
    expect(isChapter({ form: "essay" })).toBe(true);
    expect(isChapter({ form: "poem" })).toBe(true);
    expect(isChapter({ form: "paper" })).toBe(true);
    expect(isChapter({ form: "line" })).toBe(false);
  });
});
