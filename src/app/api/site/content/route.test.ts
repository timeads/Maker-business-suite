import { beforeEach, describe, expect, it, vi } from "vitest";
import schema2 from "../../../../../tests/fixtures/site-content-schema2.json";
import { siteContentContract } from "@/lib/website/contract";

let configured = true;
let answers: { published: unknown; draft: unknown } | null = null;
let fail = false;
const asked: { slug: string; token: string | null }[] = [];

vi.mock("@/lib/website/server", () => ({
  siteContentConfigured: () => configured,
  getSiteContent: async (slug: string, token: string | null) => {
    asked.push({ slug, token });
    if (fail) throw new Error("database down");
    if (slug !== "ada") return { found: false };
    if (answers) return token === "right-token-right-token" ? answers.draft : answers.published;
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
  answers = null;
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

  it("passes a schema-2 answer through as the contract says, published and draft", async () => {
    const { published_at: publishedAt, ...rest } = schema2;
    answers = {
      published: schema2,
      draft: { ...rest, published_at: publishedAt, draft: true, draft_revision: 41 },
    };
    const res = await get("?workspace=ada");
    const body = await res.json();
    expect(body).toEqual(schema2);
    expect(siteContentContract.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ schema: 2, draft: false });
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=60");

    const draft = await get("?workspace=ada&draft=right-token-right-token");
    const draftBody = await draft.json();
    expect(siteContentContract.safeParse(draftBody).success).toBe(true);
    expect(draftBody).toMatchObject({ schema: 2, draft: true, draft_revision: 41 });
    expect(draftBody.pages[0].slug).toBe("");
    expect(draft.headers.get("cache-control")).toBe("no-store");

    const missing = await get("?workspace=nobody");
    expect(siteContentContract.safeParse(await missing.json()).success).toBe(true);
  });

  it("answers the browser's preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
