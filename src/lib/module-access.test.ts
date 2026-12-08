import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { getPublicWorkspace } from "./bookings/server";
import { featureOpen, moduleOpen } from "./module-access";

const TENANT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SOON = new Date(Date.now() + 30 * 86_400_000).toISOString();
const GONE = new Date(Date.now() - 86_400_000).toISOString();

type Row = Record<string, unknown>;

/** A stand-in for the service-role client: tables are arrays, `eq` filters them. */
function fakeAdmin(tables: Record<string, Row[]>): SupabaseClient {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return chain;
    };
    chain.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const starter = (picked: string[]) => ({
  tenant_id: TENANT,
  plan: "starter",
  status: "active",
  trial_end: null,
  current_period_end: SOON,
  cancel_at_period_end: false,
  ended_at: null,
  purge_after: null,
  selected_modules: picked,
});

describe("featureOpen sees tool extras (public pages and the worker)", () => {
  it("opens a tool on a running extra, and not one on another workspace's", async () => {
    const admin = fakeAdmin({
      subscriptions: [starter(["social"])],
      plan_grants: [],
      tool_grants: [
        { tenant_id: TENANT, tool: "bookings", ends_at: SOON },
        { tenant_id: OTHER, tool: "stock", ends_at: null },
      ],
    });
    expect(await moduleOpen(TENANT, "bookings", admin)).toBe(true);
    expect(await featureOpen(TENANT, "texts", admin)).toBe(true);
    expect(await moduleOpen(TENANT, "social", admin)).toBe(true);
    expect(await moduleOpen(TENANT, "stock", admin)).toBe(false);
    expect(await moduleOpen(TENANT, "shipping", admin)).toBe(false);
  });

  it("stops once the extra's end date has passed", async () => {
    const admin = fakeAdmin({
      subscriptions: [starter([])],
      tool_grants: [{ tenant_id: TENANT, tool: "bookings", ends_at: GONE }],
    });
    expect(await moduleOpen(TENANT, "bookings", admin)).toBe(false);
  });

  it("stays shut for a workspace whose subscription ended", async () => {
    const admin = fakeAdmin({
      subscriptions: [{ ...starter([]), status: "canceled" }],
      tool_grants: [{ tenant_id: TENANT, tool: "bookings", ends_at: null }],
    });
    expect(await moduleOpen(TENANT, "bookings", admin)).toBe(false);
  });

  it("lets a Starter workspace's booking pages open on a Bookings extra", async () => {
    const tenants = [
      { id: TENANT, name: "Alice Rugs", slug: "alice", timezone: "UTC", currency: "USD" },
    ];
    const without = fakeAdmin({ tenants, subscriptions: [starter(["social"])] });
    expect(await getPublicWorkspace("alice", without)).toBeNull();

    const withExtra = fakeAdmin({
      tenants,
      subscriptions: [starter(["social"])],
      tool_grants: [{ tenant_id: TENANT, tool: "bookings", ends_at: null }],
    });
    expect(await getPublicWorkspace("alice", withExtra)).toMatchObject({ id: TENANT });
  });
});
