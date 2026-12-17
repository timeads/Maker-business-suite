import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";
let open = true;

vi.mock("../module-access", () => ({
  moduleOpen: async (tenantId: string, module: string) => {
    expect(module).toBe("website");
    return open && tenantId === TENANT;
  },
}));

const { forgetSiteContentMemo, getSiteContent, hashDraftToken } = await import("./server");

const TOKEN = "a".repeat(43);
const photoUrl = (path: string) => `https://db.example/website/${path}`;
const content = {
  site: { display_name: "Ada", tagline: "" },
  pieces: [
    {
      id: "p1",
      title: "Moss",
      photo: { path: "t/1.jpg", width: 10, height: 20 },
      size_label: "tall",
      hero: false,
    },
  ],
  class_extras: [],
};

function fakeAdmin(opts: { draft?: unknown; published?: unknown } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const lookups: string[] = [];
  const admin = {
    from: (table: string) => {
      expect(table).toBe("tenants");
      return {
        select: () => ({
          eq: (_column: string, slug: string) => ({
            maybeSingle: async () => {
              lookups.push(slug);
              return { data: slug === "ada" ? { id: TENANT } : null, error: null };
            },
          }),
        }),
      };
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === "website_draft_content") {
        return {
          data: args.p_token_hash === hashDraftToken(TOKEN) ? (opts.draft ?? null) : null,
          error: null,
        };
      }
      return { data: opts.published ?? null, error: null };
    },
  } as unknown as SupabaseClient;
  return { admin, calls, lookups };
}

const published = { version: 4, published_at: "2026-12-01T00:00:00Z", content };
const draft = { version: 4, draft_revision: 19, content };

beforeEach(() => {
  open = true;
  forgetSiteContentMemo();
});

describe("getSiteContent", () => {
  it("answers the published version in the contract's shape", async () => {
    const { admin, calls } = fakeAdmin({ published });
    const answer = await getSiteContent("ada", null, { admin, photoUrl });
    expect(answer).toMatchObject({
      found: true,
      draft: false,
      version: 4,
      site: { display_name: "Ada", tagline: null },
      pieces: [{ id: "p1", photo: { url: "https://db.example/website/t/1.jpg" } }],
    });
    expect(calls).toEqual([{ fn: "website_published_content", args: { p_tenant_id: TENANT } }]);
  });

  it("is not found for an unknown workspace, a bad slug, the tool off, or nothing published", async () => {
    const { admin, lookups } = fakeAdmin();
    expect(await getSiteContent("nobody", null, { admin, photoUrl })).toEqual({ found: false });
    expect(await getSiteContent("Bad Slug!", null, { admin, photoUrl })).toEqual({
      found: false,
    });
    expect(lookups).toEqual(["nobody"]);
    expect(await getSiteContent("ada", null, { admin, photoUrl })).toEqual({ found: false });
    forgetSiteContentMemo();
    open = false;
    const withSite = fakeAdmin({ published });
    expect(await getSiteContent("ada", null, { admin: withSite.admin, photoUrl })).toEqual({
      found: false,
    });
    expect(withSite.calls).toEqual([]);
  });

  it("keeps a published answer for thirty seconds", async () => {
    const { admin, calls } = fakeAdmin({ published });
    await getSiteContent("ada", null, { admin, photoUrl, now: 1_000 });
    await getSiteContent("ada", null, { admin, photoUrl, now: 20_000 });
    expect(calls).toHaveLength(1);
    await getSiteContent("ada", null, { admin, photoUrl, now: 40_000 });
    expect(calls).toHaveLength(2);
  });

  it("answers the draft for the right token, by its hash, and never keeps it", async () => {
    const { admin, calls } = fakeAdmin({ draft, published });
    const answer = await getSiteContent("ada", TOKEN, { admin, photoUrl, now: 1_000 });
    expect(answer).toMatchObject({ found: true, draft: true, version: 4, draft_revision: 19 });
    const hash = createHash("sha256").update(TOKEN).digest("hex");
    expect(calls[0]).toEqual({
      fn: "website_draft_content",
      args: { p_tenant_id: TENANT, p_token_hash: hash },
    });
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
    await getSiteContent("ada", TOKEN, { admin, photoUrl, now: 2_000 });
    expect(calls.filter((c) => c.fn === "website_draft_content")).toHaveLength(2);
    // The draft was never kept as the published answer.
    expect(await getSiteContent("ada", null, { admin, photoUrl, now: 3_000 })).toMatchObject({
      draft: false,
    });
  });

  it("treats a wrong or malformed token as none", async () => {
    const { admin } = fakeAdmin({ draft, published });
    expect(await getSiteContent("ada", "b".repeat(43), { admin, photoUrl })).toMatchObject({
      draft: false,
      version: 4,
    });
    forgetSiteContentMemo();
    const short = fakeAdmin({ draft, published });
    expect(await getSiteContent("ada", "short", { admin: short.admin, photoUrl })).toMatchObject({
      draft: false,
    });
    expect(short.calls.map((c) => c.fn)).toEqual(["website_published_content"]);
  });

  it("throws when the database fails, for the route to answer unavailable", async () => {
    const admin = {
      ...fakeAdmin().admin,
      from: fakeAdmin().admin.from,
      rpc: async () => ({ data: null, error: { message: "down" } }),
    } as unknown as SupabaseClient;
    await expect(getSiteContent("ada", null, { admin, photoUrl })).rejects.toThrow(/down/);
  });
});
