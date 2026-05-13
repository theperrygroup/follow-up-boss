import { describe, expect, it } from "vitest";
import { isUsableRecordingUrl } from "@fub-isa/shared/recording-url";

describe("isUsableRecordingUrl", () => {
  it("rejects FUB privacy placeholder (would resolve as relative href on dashboard origin)", () => {
    const bad = "* Recording URL is hidden for privacy reasons *";
    expect(isUsableRecordingUrl(bad)).toBe(false);
  });

  it("rejects relative-looking strings", () => {
    expect(isUsableRecordingUrl("/recordings/123")).toBe(false);
    expect(isUsableRecordingUrl("recordings/123")).toBe(false);
  });

  it("rejects non-http schemes", () => {
    expect(isUsableRecordingUrl("ftp://example.com/a")).toBe(false);
  });

  it("accepts http(s) URLs", () => {
    expect(isUsableRecordingUrl("https://cdn.example.com/a.mp3")).toBe(true);
    expect(isUsableRecordingUrl("http://example.com/a.wav")).toBe(true);
    expect(isUsableRecordingUrl("https://a.co/x")).toBe(true);
  });

  it("rejects empty and whitespace", () => {
    expect(isUsableRecordingUrl("")).toBe(false);
    expect(isUsableRecordingUrl("   ")).toBe(false);
    expect(isUsableRecordingUrl(null)).toBe(false);
    expect(isUsableRecordingUrl(undefined)).toBe(false);
  });
});
