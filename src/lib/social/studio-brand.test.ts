import { describe, expect, it } from "vitest";
import { studioColors } from "./studio-brand";

describe("studioColors", () => {
  it("puts the darkest under everything, the lightest on the words, the liveliest between", () => {
    expect(studioColors(["#f7f3ea", "#888888", "#1f2a2e", "#c8742a", "#2255ee"])).toEqual([
      "#1f2a2e",
      "#2255ee",
      "#c8742a",
      "#888888",
      "#f7f3ea",
    ]);
  });
  it("uses what a small kit has, and gives up on one color", () => {
    expect(studioColors(["#ffffff", "#000000"])).toEqual([
      "#000000",
      "#ffffff",
      "#ffffff",
      "#ffffff",
      "#ffffff",
    ]);
    expect(studioColors(["#ffffff", "#ffffff", "red"])).toBeNull();
  });
});
