import { describe, expect, it } from "vitest";
import { keyWords } from "./key-words";
import { keyExpiry } from "./mapping";

describe("what the page says about the key", () => {
  const young = keyExpiry("2026-11-13", "2026-12-30");

  it("counts down while Michaels still takes the key", () => {
    expect(keyWords(young, false)).toMatchObject({ label: "Replace in 13 days", tone: "waiting" });
  });

  it("says it isn't accepted once Michaels refused it, with no countdown", () => {
    const words = keyWords(young, true);
    expect(words).toMatchObject({ label: "Not accepted", tone: "bad" });
    expect(words.note).not.toMatch(/\d+ day/);
  });

  it("still says run out at 90 days", () => {
    expect(keyWords(keyExpiry("2026-09-01", "2026-12-30"), false).label).toBe("Run out");
  });
});
