import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saving a classes section's "Which classes" (§4.8) from the page editor,
 * with the signed-in person and the database stood in for: what reaches
 * `website_save_section`, what is refused before it, and the database's own
 * words passed on.
 */

const TENANT = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const SECTION = "33333333-3333-4333-8333-333333333333";
const TUFT = "c1a55000-0000-4000-8000-000000000001";
const PRINT = "c1a55000-0000-4000-8000-000000000002";

const world = vi.hoisted(() => ({
  stored: { type: "classes", fields: {} as Record<string, unknown> },
  calls: [] as { name: string; args: Record<string, unknown> }[],
  refuse: null as { code: string; message: string } | null,
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "user-1" }) }));
vi.mock("@/lib/entitlements", () => ({
  getEntitlements: async () => ({ can: () => true, canWrite: true }),
}));
vi.mock("@/lib/tenants", () => ({
  getTenantContext: async () => ({
    role: "member",
    tenant: { id: TENANT, name: "Studio", slug: "studio" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      world.calls.push({ name, args });
      if (world.refuse) return { data: null, error: world.refuse };
      return { data: (args.p_id as string | null) ?? SECTION, error: null };
    },
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () =>
          table === "website_sites"
            ? { data: { draft_revision: 7 }, error: null }
            : { data: world.stored, error: null },
      };
      return chain;
    },
  }),
}));

const { saveSection } = await import("./page-actions");

beforeEach(() => {
  world.stored = { type: "classes", fields: {} };
  world.calls = [];
  world.refuse = null;
});

const sent = () => world.calls[0]?.args.p_section as { fields: Record<string, unknown> };

describe("saveSection: a classes section's class types (§4.8)", () => {
  it("sends the ticked types by id, lowercased, beside the other fields", async () => {
    const done = await saveSection("studio", {
      id: SECTION,
      pageId: PAGE,
      after: null,
      fields: { heading: "Printmaking", class_type_ids: [PRINT.toUpperCase(), TUFT] },
    });
    expect(done).toEqual({ ok: true, id: SECTION, revision: 7 });
    expect(world.calls.map((c) => c.name)).toEqual(["website_save_section"]);
    expect(sent().fields).toMatchObject({
      heading: "Printmaking",
      class_type_ids: [PRINT, TUFT],
    });
  });

  it("sends null for every class, and [] for none ticked", async () => {
    await saveSection("studio", {
      id: SECTION,
      pageId: PAGE,
      after: null,
      fields: { class_type_ids: null },
    });
    expect(sent().fields.class_type_ids).toBeNull();
    world.calls = [];
    await saveSection("studio", {
      id: SECTION,
      pageId: PAGE,
      after: null,
      fields: { class_type_ids: [] },
    });
    expect(sent().fields.class_type_ids).toEqual([]);
  });

  it("adds a second classes section with an anchor of its own", async () => {
    const done = await saveSection("studio", {
      id: null,
      pageId: PAGE,
      after: null,
      type: "classes",
      anchor: "classes-2",
      fields: {},
    });
    expect(done).toMatchObject({ ok: true });
    expect(world.calls[0]!.args.p_section).toMatchObject({
      type: "classes",
      anchor: "classes-2",
      fields: { class_type_ids: null },
    });
  });

  it("refuses more than 20, a repeat or a slug in plain words, without asking the database", async () => {
    const many = Array.from(
      { length: 21 },
      (_, i) => `c1a55000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
    );
    const tries: [unknown, string][] = [
      [many, "A classes section can show up to 20 kinds of class."],
      [[TUFT, TUFT], "A kind of class is ticked twice. Tick each one once."],
      [["printmaking"], "That kind of class isn't in Bookings any more. Pick again."],
    ];
    for (const [ids, words] of tries) {
      const done = await saveSection("studio", {
        id: SECTION,
        pageId: PAGE,
        after: null,
        fields: { class_type_ids: ids },
      });
      expect(done).toEqual({ error: words });
    }
    expect(world.calls).toEqual([]);
  });

  it("passes on the database's words for a type that isn't hers", async () => {
    world.refuse = {
      code: "P0002",
      message:
        "We couldn't find one of the class types in the classes section among yours: pick it again",
    };
    const done = await saveSection("studio", {
      id: SECTION,
      pageId: PAGE,
      after: null,
      fields: { class_type_ids: [TUFT] },
    });
    expect(done).toEqual({ error: world.refuse.message });
  });

  it("keeps a list handed back as stored, deleted types and all", async () => {
    const gone = "c1a55000-0000-4000-8000-0000000000ff";
    world.stored = { type: "classes", fields: { class_type_ids: [gone] } };
    await saveSection("studio", {
      id: SECTION,
      pageId: PAGE,
      after: null,
      fields: { heading: "Weaving", class_type_ids: [gone] },
    });
    expect(sent().fields).toMatchObject({ heading: "Weaving", class_type_ids: [gone] });
  });
});
