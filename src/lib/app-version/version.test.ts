import { describe, expect, it } from "vitest";
import { isNewVersion } from "./version";

describe("a page left open across an update", () => {
  it("is told when the server is on another build", () => {
    expect(isNewVersion("abc123", "def456")).toBe(true);
  });

  it("isn't told when nothing changed", () => {
    expect(isNewVersion("abc123", "abc123")).toBe(false);
  });

  it("never guesses from a missing or odd answer", () => {
    expect(isNewVersion("abc123", "")).toBe(false);
    expect(isNewVersion("abc123", null)).toBe(false);
    expect(isNewVersion("abc123", 42)).toBe(false);
    expect(isNewVersion("", "def456")).toBe(false);
  });
});
