import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-2222-4333-8444-555555555555";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2]);

let user: { id: string } | null = { id: "u1" };
let member = true;
let hasTool = true;
let liveUrl: string | null = "https://www.maker.example.com";
let answer:
  { ok: boolean; status: number; bytes: Uint8Array; contentType: string } | { error: string } = {
  ok: true,
  status: 200,
  bytes: JPEG,
  contentType: "image/jpeg",
};
const fetched: string[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => {
      expect(table).toBe("website_sites");
      const chain = {
        select: (columns: string) => {
          expect(columns).toBe("live_url");
          return chain;
        },
        eq: () => chain,
        maybeSingle: async () => ({ data: { live_url: liveUrl } }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/tenants", () => ({
  getTenantContext: async (slug: string) =>
    member && slug === "maker" ? { tenant: { id: TENANT, slug }, role: "member" } : null,
}));
vi.mock("@/lib/entitlements", () => ({
  getEntitlements: async () => ({
    can: (feature: string) => hasTool && feature === "module.website",
  }),
}));
vi.mock("@/lib/website/fetch-bytes", async (original) => ({
  ...(await original<typeof import("@/lib/website/fetch-bytes")>()),
  fetchSiteBytes: async (_live: string, target: string) => {
    fetched.push(target);
    return answer;
  },
}));

const { GET } = await import("./route");

const photo = "https://www.maker.example.com/photos/a.jpg";
const get = (query: string) =>
  GET(new Request(`https://suite.example/api/website/import-photo${query}`));
const ask = (url = photo, workspace = "maker") =>
  get(`?workspace=${workspace}&url=${encodeURIComponent(url)}`);

beforeEach(() => {
  user = { id: "u1" };
  member = true;
  hasTool = true;
  liveUrl = "https://www.maker.example.com";
  answer = { ok: true, status: 200, bytes: JPEG, contentType: "image/jpeg" };
  fetched.length = 0;
});

describe("the import photo route", () => {
  it("hands the photo's bytes back with the type they say, never cached", async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect(fetched).toEqual([photo]);
  });

  it("trusts the bytes, not the site's content type", async () => {
    answer = {
      ok: true,
      status: 200,
      bytes: new TextEncoder().encode("<html>"),
      contentType: "image/jpeg",
    };
    expect((await ask()).status).toBe(415);
  });

  it("is for signed-in members with the tool only", async () => {
    user = null;
    expect((await ask()).status).toBe(401);
    user = { id: "u1" };
    member = false;
    expect((await ask()).status).toBe(404);
    member = true;
    hasTool = false;
    expect((await ask()).status).toBe(404);
    expect(fetched).toEqual([]);
  });

  it("only fetches from the saved live address's host", async () => {
    expect((await ask("https://evil.example.org/a.jpg")).status).toBe(400);
    expect((await ask("http://www.maker.example.com/a.jpg")).status).toBe(400);
    liveUrl = null;
    expect((await ask()).status).toBe(409);
    expect(fetched).toEqual([]);
  });

  it("refuses a missing or odd request", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("?workspace=maker")).status).toBe(400);
    expect((await ask(photo, "../x")).status).toBe(400);
  });

  it("passes a failed fetch on in plain words", async () => {
    answer = { error: "Your site took too long to answer." };
    const res = await ask();
    expect(res.status).toBe(502);
    expect(await res.text()).toBe("Your site took too long to answer.");
    answer = { ok: false, status: 404, bytes: new Uint8Array(), contentType: "" };
    expect((await ask()).status).toBe(502);
  });
});
