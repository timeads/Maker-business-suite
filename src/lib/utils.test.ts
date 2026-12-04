import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("keeps a named size beside a colour", () => {
    expect(cn("text-figure tabular-nums", "text-brick")).toBe(
      "text-figure tabular-nums text-brick",
    );
  });
  it("lets a later size win over a named one", () => {
    expect(cn("text-meta", "text-sm")).toBe("text-sm");
  });
});
