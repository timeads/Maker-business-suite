import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  daysLeft,
  deletedNote,
  removeQueuedAssets,
  trashNote,
  trashQuestion,
  usedIn,
  type AssetUse,
} from "./trash";

const use = (posts = 0, emails = 0, settings = 0): AssetUse => ({
  asset_id: "a",
  posts,
  emails,
  settings,
});
const now = Date.parse("2027-01-31T12:00:00Z");

describe("the words around the Trash", () => {
  it("asks nothing when nothing uses the files", () => {
    expect(trashQuestion([use(), use()], 0)).toBe("");
  });
  it("says where one file is used, and how many of several are", () => {
    expect(trashQuestion([use(2, 1)], 0)).toContain("used in 2 posts and 1 email");
    expect(trashQuestion([use(1), use(), use(0, 0, 1)], 0)).toContain("2 of these 3 files");
  });
  it("warns about a logo", () => {
    expect(trashQuestion([use()], 1)).toContain("logo");
  });
  it("lists every kind of place", () => {
    expect(usedIn(use(1, 2, 1))).toBe("1 post, 2 emails and 1 setting");
  });
  it("counts the days down and never past the ends", () => {
    expect(daysLeft("2027-01-31T12:00:00Z", now)).toBe(30);
    expect(daysLeft("2027-01-02T12:00:00Z", now)).toBe(1);
    expect(daysLeft("2026-12-01T12:00:00Z", now)).toBe(0);
    expect(trashNote("2027-01-02T12:00:00Z", use(), now)).toBe("1 day left");
    expect(trashNote("2026-12-01T12:00:00Z", use(1), now)).toBe("Kept: used in 1 post");
  });
  it("owns up to what was kept", () => {
    expect(deletedNote(3, 3)).toBe("3 files deleted for good.");
    expect(deletedNote(3, 2)).toContain("1 file is still used somewhere, so it was kept");
    expect(deletedNote(2, 0)).toBe("2 files are still used somewhere, so they were kept.");
  });
});

describe("taking files out of storage", () => {
  const admin = (removeError: { message: string } | null) => {
    const rpc = vi.fn(async (name: string) =>
      name === "claim_social_file_removals"
        ? { data: ["t/a.jpg", "t/b.jpg"], error: null }
        : { data: null, error: null },
    );
    const remove = vi.fn(async () => ({ error: removeError }));
    return { rpc, remove, client: { rpc, storage: { from: () => ({ remove }) } } };
  };
  it("clears the queue once storage has let them go", async () => {
    const a = admin(null);
    expect(await removeQueuedAssets(a.client as unknown as SupabaseClient)).toBe(2);
    expect(a.rpc).toHaveBeenLastCalledWith("finish_social_file_removals", {
      p_paths: ["t/a.jpg", "t/b.jpg"],
    });
  });
  it("keeps them queued when storage says no", async () => {
    const a = admin({ message: "busy" });
    await expect(removeQueuedAssets(a.client as unknown as SupabaseClient)).rejects.toThrow("busy");
    expect(a.rpc).toHaveBeenCalledTimes(1);
  });
});
