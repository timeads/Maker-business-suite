import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

let open = true;
vi.mock("../module-access", () => ({ moduleOpen: async () => open }));

const { getClassFeed } = await import("./server");

const ROW = {
  session_id: "6f1b8d6e-4a54-4bb4-9b1e-2c2b7d5b0c11",
  service_slug: "intro-to-clay",
  service_name: "Intro to clay",
  description: "",
  location: "The studio",
  starts_at: "2027-01-16T15:00:00+00:00",
  ends_at: "2027-01-16T21:00:00+00:00",
  price_cents: 16500,
  capacity: 10,
  seats_left: 3,
  bookings_closed: false,
  eventbrite_event_id: null,
};

/** Just enough of the database for a workspace lookup and the feed. */
function fakeAdmin(tenants: Record<string, string>) {
  const calls: { fn: string; args: unknown }[] = [];
  const admin = {
    from: () => ({
      select: () => ({
        eq: (_col: string, slug: string) => ({
          maybeSingle: async () => ({
            data: tenants[slug]
              ? { id: tenants[slug], name: "Tiernan", slug, timezone: "UTC", currency: "USD" }
              : null,
          }),
        }),
      }),
    }),
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      return { data: [ROW], error: null };
    },
  };
  return { admin: admin as unknown as SupabaseClient, calls };
}

describe("getClassFeed", () => {
  it("says found: false for a workspace that doesn't exist or can't take bookings", async () => {
    const { admin, calls } = fakeAdmin({ tiernan: "t-1" });
    expect(await getClassFeed("no-such-studio", admin, 1_000)).toEqual({ found: false });
    expect(await getClassFeed("Not A Slug!", admin, 1_000)).toEqual({ found: false });
    open = false;
    expect(await getClassFeed("tiernan", admin, 1_000)).toEqual({ found: false });
    open = true;
    expect(calls).toEqual([]);
  });

  it("reads one workspace's classes in one call, and keeps them half a minute", async () => {
    const { admin, calls } = fakeAdmin({ studio: "t-2" });
    const answer = await getClassFeed("studio", admin, 100_000);
    expect(answer).toMatchObject({
      found: true,
      classes: [{ session_id: ROW.session_id, currency: "usd", description: null }],
    });
    expect(calls).toEqual([{ fn: "public_class_feed", args: { p_tenant_id: "t-2" } }]);
    await getClassFeed("studio", admin, 129_000);
    expect(calls).toHaveLength(1);
    await getClassFeed("studio", admin, 130_001);
    expect(calls).toHaveLength(2);
  });
});
