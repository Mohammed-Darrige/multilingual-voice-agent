import { describe, expect, it } from "vitest";
import { faqAudioPath, getAllFaqClips, matchFaq } from "@/templates/faq";

describe("template FAQ & deterministic audio hashes", () => {
  it("matches greetings in TR, EN, and AR", () => {
    expect(matchFaq("Merhaba", "tr")).toContain("Nova");
    expect(matchFaq("Hello there", "en")).toContain("Nova");
    expect(matchFaq("مرحبا", "ar")).toBeTruthy();
  });

  it("produces stable audio paths for template clips", () => {
    const clips = getAllFaqClips();
    expect(clips.length).toBeGreaterThanOrEqual(9);
    const first = clips[0];
    expect(faqAudioPath(first.spokenText, first.lang)).toBe(first.audioPath);
  });
});
