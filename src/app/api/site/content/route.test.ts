import { beforeEach, describe, expect, it, vi } from "vitest";

let configured = true;
let fail = false;
const asked: { slug: string; token: string | null }[] = [];

vi.mock("@/lib/website/server", () => ({
  siteContentConfigured: () => configured,
  getSiteContent: async (slug: string, token: string | null) => {
    asked.push({ slug, token });
    if (fail) throw new Error("database down");
    if (slug !== "ada") return { found: false };
    return token === "right-token-right-token"
      ? { found: true, draft: true, version: 2, draft_revision: 9 }
      : { found: true, draft: false, version: 2 };
  },
}));

const { GET, OPTIONS } = await import("./route");

const get = (query: string) => GET(new Request(`https://suite.example/api/site/content${query}`));

beforeEach(() => {
  configured = true;
  fail = false;
  asked.length = 0;
});

describe("the site content endpoint", () => {
  it("answers the published version to any origin, cached a minute", async () => {
    const res = await get("?workspace=ada");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: true, draft: false, version: 2 });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=60");
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(asked).toEqual([{ slug: "ada", token: null }]);
  });

  it("answers the draft for a token, never cached", async () => {
    const res = await get("?workspace=ada&draft=right-token-right-token");
    expect(await res.json()).toMatchObject({ draft: true, draft_revision: 9 });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const wrong = await get("?workspace=ada&draft=wrong");
    expect(await wrong.json()).toMatchObject({ draft: false });
    expect(wrong.headers.get("cache-control")).toBe("no-store");
  });

  it("says found: false, with a 200, for a workspace it can't show", async () => {
    const res = await get("?workspace=nobody");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: false });
    expect(await (await get("")).json()).toEqual({ found: false });
  });

  it("says unavailable, uncached, when not set up or the read fails", async () => {
    configured = false;
    let res = await get("?workspace=ada");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    configured = true;
    fail = true;
    res = await get("?workspace=ada");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers the browser's preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
