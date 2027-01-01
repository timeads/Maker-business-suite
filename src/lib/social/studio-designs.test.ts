import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DESIGN_HEADERS, designPath, designType, removeQueuedDesigns } from "./studio-designs";

const text = (words: string) => new TextEncoder().encode(words);

describe("a person's designs in the studio", () => {
  it("are kept under their workspace and themselves, by names of the studio's own", () => {
    expect(designPath("t", "u", "d01ab")).toBe("t/u/d01ab");
    expect(designPath("t", "u", "d01ab.t")).toBe("t/u/d01ab.t");
    for (const name of ["", "../x", "a/b", "a.svg", "a.t.t", "%2e%2e", "x".repeat(65)])
      expect(designPath("t", "u", name), name).toBeNull();
  });

  it("are what their first bytes say, and nothing else is taken", () => {
    expect(designType(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe("image/svg+xml");
    expect(designType(text('<ns0:svg xmlns:ns0="http://www.w3.org/2000/svg"/>'))).toBe(
      "image/svg+xml",
    );
    expect(designType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(designType(new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10, 0]))).toBe("image/png");
    expect(designType(text("RIFF0000WEBPVP8 "))).toBe("image/webp");
    for (const other of ["", "<html><svg>", "<!DOCTYPE html>", "<script>", "GIF89a", "%PDF-1.7"])
      expect(designType(text(other)), other).toBeNull();
  });

  it("are never handed back as something a browser would open as a page", () => {
    expect(DESIGN_HEADERS["content-type"]).toBe("application/octet-stream");
    expect(DESIGN_HEADERS["content-disposition"]).toBe("attachment");
    expect(DESIGN_HEADERS["x-content-type-options"]).toBe("nosniff");
    expect(DESIGN_HEADERS["content-security-policy"]).toContain("sandbox");
    expect(DESIGN_HEADERS["cache-control"]).toContain("no-store");
  });

  it("leave storage when they are gone, and are only crossed off once they have", async () => {
    const remove = vi.fn(async () => ({ error: null as { message: string } | null }));
    const rpc = vi.fn(async (name: string) => ({
      data: name.startsWith("claim") ? ["t/u/a", "t/u/a.t"] : null,
      error: null,
    }));
    const admin = { rpc, storage: { from: () => ({ remove }) } } as unknown as SupabaseClient;
    expect(await removeQueuedDesigns(admin)).toBe(2);
    expect(remove).toHaveBeenCalledWith(["t/u/a", "t/u/a.t"]);
    expect(rpc).toHaveBeenLastCalledWith("finish_studio_design_removals", {
      p_paths: ["t/u/a", "t/u/a.t"],
    });
    rpc.mockClear();
    remove.mockResolvedValueOnce({ error: { message: "down" } });
    await expect(removeQueuedDesigns(admin)).rejects.toThrow("down");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
