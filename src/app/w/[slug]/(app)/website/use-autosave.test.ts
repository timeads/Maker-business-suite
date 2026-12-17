import { describe, expect, it } from "vitest";
import { mergePatch } from "./use-autosave";

describe("mergePatch", () => {
  it("keeps earlier keys and lets later ones win", () => {
    expect(mergePatch<{ a: string; b: string }>({ a: "1", b: "1" }, { b: "2" })).toEqual({
      a: "1",
      b: "2",
    });
  });
  it("handles nothing waiting on either side", () => {
    expect(mergePatch(null, null)).toBeNull();
    expect(mergePatch(null, { a: 1 })).toEqual({ a: 1 });
    expect(mergePatch({ a: 1 }, null)).toEqual({ a: 1 });
  });
});
