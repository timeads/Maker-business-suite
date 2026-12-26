import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import schema2 from "../../../../../tests/fixtures/site-content-schema2.json";
import {
  draftV1Contract,
  draftV2Contract,
  publishedV1Contract,
  publishedV2Contract,
  siteContentContract,
} from "@/lib/website/contract";

// The whole road: route → getSiteContent → toPublicContent, with only the
// database and the plan check stood in for. Every answer is held to the
// contract (§3.1 and §4.1).

const TENANT = "11111111-1111-4111-8111-111111111111";
const TOKEN = "b".repeat(43);
const PREFIX = "https://example.supabase.co/storage/v1/object/public/website/";

vi.mock("@/lib/module-access", () => ({ moduleOpen: async () => true }));
vi.mock("@/lib/website/photo-url", () => ({
  websitePhotoUrl: (path: string) => `${PREFIX}${path}`,
}));

/** The fixture back in storage terms (photos as paths), as the snapshot holds it. */
function toStorage(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toStorage);
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.url === "string" && typeof o.width === "number") {
      return { path: o.url.slice(PREFIX.length), width: o.width, height: o.height };
    }
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toStorage(v)]));
  }
  return value;
}

const { found: _f, version: _v, published_at: _p, draft: _d, ...body } = schema2;
const snapshot2 = toStorage(body) as Record<string, unknown>;
const { schema: _s, labels: _l, pages: _pages, ...snapshot1 } = snapshot2;

let snapshots: { published: unknown; draft: unknown };

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_column: string, slug: string) => ({
          maybeSingle: async () => ({ data: slug === "ada" ? { id: TENANT } : null, error: null }),
        }),
      }),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "website_draft_content") {
        const right =
          args.p_token_hash === createHash("sha256").update(TOKEN, "utf8").digest("hex");
        return {
          data: right
            ? {
                version: 9,
                draft_revision: 41,
                published_at: "2027-04-10T15:30:00.000Z",
                content: snapshots.draft,
              }
            : null,
          error: null,
        };
      }
      return {
        data: {
          version: 9,
          published_at: "2027-04-10T15:30:00.000Z",
          content: snapshots.published,
        },
        error: null,
      };
    },
  }),
}));

process.env.SUPABASE_SECRET_KEY ??= "test-secret";
const { GET } = await import("./route");
const { forgetSiteContentMemo } = await import("@/lib/website/server");

const get = async (query: string) =>
  (await GET(new Request(`https://suite.example/api/site/content${query}`))).json();

beforeEach(() => {
  forgetSiteContentMemo();
  snapshots = { published: snapshot2, draft: snapshot2 };
});

describe("the endpoint's schema-2 answers", () => {
  it("publishes the fixture exactly", async () => {
    const answer = await get("?workspace=ada");
    expect(answer).toEqual(schema2);
    expect(publishedV2Contract.safeParse(answer).success).toBe(true);
  });

  it("never shows the draft a version keeps beside it (`_draft`), even if one slips through", async () => {
    snapshots = {
      published: {
        ...snapshot2,
        _draft: {
          pages: [
            {
              id: "0e0e0e0e-0000-4000-8000-0000000000ff",
              slug: "secret-plans",
              title: "Secret plans",
              sections: [{ id: "x", type: "text", hidden: true, fields: { body: "Not yet" } }],
            },
          ],
        },
        _anything: "ours",
      },
      draft: snapshot2,
    };
    const answer = await get("?workspace=ada");
    expect(answer).toEqual(schema2);
    expect(JSON.stringify(answer)).not.toMatch(/_draft|_anything|Secret plans|Not yet/);
  });

  it("sends the menu, published and draft, and never the draft's own menu rows", async () => {
    const hidden = {
      _draft: {
        own_menu: true,
        menu_items: [
          {
            id: "3e000000-0000-4000-8000-0000000000ff",
            parent_id: null,
            position: 0,
            label: "Hidden plans",
            link: "/",
            hidden: true,
          },
        ],
      },
    };
    snapshots = { published: { ...snapshot2, ...hidden }, draft: { ...snapshot2, ...hidden } };
    const published = await get("?workspace=ada");
    expect(published.menu).toEqual(schema2.menu);
    expect(publishedV2Contract.safeParse(published).success).toBe(true);
    const draft = await get(`?workspace=ada&draft=${TOKEN}`);
    expect(draft.menu).toEqual(schema2.menu);
    expect(draftV2Contract.safeParse(draft).success).toBe(true);
    for (const answer of [published, draft]) {
      expect(JSON.stringify(answer)).not.toMatch(/_draft|menu_items|own_menu|Hidden plans/);
    }
  });

  it("answers without a menu key when the snapshot has none", async () => {
    const { menu: _m, ...noMenu } = snapshot2;
    snapshots = { published: noMenu, draft: noMenu };
    const answer = await get("?workspace=ada");
    expect(answer).not.toHaveProperty("menu");
    expect(publishedV2Contract.safeParse(answer).success).toBe(true);
  });

  it("answers the draft as schema 2", async () => {
    const answer = await get(`?workspace=ada&draft=${TOKEN}`);
    expect(draftV2Contract.safeParse(answer).success).toBe(true);
    expect(answer).toMatchObject({ draft: true, draft_revision: 41, version: 9, schema: 2 });
    expect(answer.pages).toEqual(schema2.pages);
  });

  it("keeps a snapshot without pages a schema-1 answer, published and draft", async () => {
    snapshots = { published: snapshot1, draft: snapshot1 };
    const published = await get("?workspace=ada");
    expect(publishedV1Contract.safeParse(published).success).toBe(true);
    expect(published).not.toHaveProperty("schema");
    expect(published).not.toHaveProperty("labels");
    // The snapshot still holds a menu: a schema-1 answer never carries it.
    expect(snapshot1).toHaveProperty("menu");
    expect(published).not.toHaveProperty("menu");
    const draft = await get(`?workspace=ada&draft=${TOKEN}`);
    expect(draftV1Contract.safeParse(draft).success).toBe(true);
    expect(draft).not.toHaveProperty("menu");
    // §4.7 is schema 2 only: the snapshot holds categories, piece categories
    // and class photos, and a schema-1 answer carries none of them.
    expect(snapshot1).toHaveProperty("piece_categories");
    for (const answer of [published, draft]) {
      expect(answer).not.toHaveProperty("piece_categories");
      expect(JSON.stringify(answer)).not.toMatch(/category_ids|piece_categories|"photos"/);
      expect(Object.keys(answer.class_extras[0])).toEqual([
        "service",
        "photo",
        "summary",
        "whats_included",
        "what_to_bring",
      ]);
    }
  });

  it("sends the classes page, the work page with its filter, and the categories (§4.7)", async () => {
    for (const query of ["?workspace=ada", `?workspace=ada&draft=${TOKEN}`]) {
      const answer = await get(query);
      expect(answer.piece_categories).toEqual(schema2.piece_categories);
      expect(answer.pages.map((p: { slug: string }) => p.slug)).toContain("classes");
      const work = answer.pages.find((p: { slug: string }) => p.slug === "work");
      expect(work.sections[0]).toMatchObject({ type: "work", show_filter: true });
      expect(answer.class_extras[0].photos).toHaveLength(2);
      expect(answer.pieces.map((p: { category_ids: string[] }) => p.category_ids)).toEqual(
        schema2.pieces.map((p) => p.category_ids),
      );
      expect(JSON.stringify(answer.menu)).toContain("/work/vases");
    }
  });

  it("never serves the categories or class photos a version keeps in `_draft`", async () => {
    const hidden = {
      _draft: {
        piece_categories: [
          { id: "ca7e0000-0000-4000-8000-0000000000ee", slug: "secret", name: "Secret shelf" },
        ],
        pieces: [{ id: "a1b2c3d4-0001-4000-8000-000000000001", category_ids: ["x"] }],
        class_extras: [{ service: "hidden-class", photos: [{ photo_id: "x", alt: "Hidden" }] }],
      },
    };
    snapshots = { published: { ...snapshot2, ...hidden }, draft: { ...snapshot2, ...hidden } };
    for (const query of ["?workspace=ada", `?workspace=ada&draft=${TOKEN}`]) {
      const answer = await get(query);
      expect(answer.piece_categories).toEqual(schema2.piece_categories);
      expect(JSON.stringify(answer)).not.toMatch(/_draft|Secret shelf|hidden-class|Hidden/);
    }
  });

  it("answers found: false within the contract", async () => {
    const answer = await get("?workspace=nobody");
    expect(answer).toEqual({ found: false });
    expect(siteContentContract.safeParse(answer).success).toBe(true);
  });
});
