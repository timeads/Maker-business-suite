import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };

let db: PGlite;
let owner: User;
let other: User;
let tenantA: string;
let tenantB: string;

const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

const click = (tenant: string, link: string) =>
  asService(db, (tx) => tx.query("select public.record_link_click($1, $2)", [tenant, link]));

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@a.test"), email: "owner@a.test" };
  other = { id: await createUser(db, "other@b.test"), email: "other@b.test" };
  tenantA = (
    await as<{ id: string }>(owner, "select id from public.create_tenant('Studio A', 'UTC', 'USD')")
  )[0].id;
  tenantB = (
    await as<{ id: string }>(other, "select id from public.create_tenant('Studio B', 'UTC', 'USD')")
  )[0].id;
});

describe("link page clicks", () => {
  it("counts taps per link per day, through the service role only", async () => {
    await click(tenantA, "shop");
    await click(tenantA, "shop");
    await click(tenantA, "classes");
    await click(tenantB, "shop");
    const rows = await as<{ link_id: string; clicks: number }>(
      owner,
      "select link_id, clicks from public.social_link_clicks order by link_id",
    );
    expect(rows).toEqual([
      { link_id: "classes", clicks: 1 },
      { link_id: "shop", clicks: 2 },
    ]);
  });

  it("ignores link ids that aren't ours", async () => {
    await click(tenantA, "Not An Id!");
    const rows = await as(
      owner,
      "select 1 from public.social_link_clicks where link_id like 'Not%'",
    );
    expect(rows).toHaveLength(0);
  });

  it("keeps each workspace's counts to itself", async () => {
    const rows = await as<{ tenant_id: string }>(
      other,
      "select tenant_id from public.social_link_clicks",
    );
    expect(rows.every((row) => row.tenant_id === tenantB)).toBe(true);
    expect(rows).toHaveLength(1);
  });

  it("lets no one count or change clicks but the server", async () => {
    await expect(
      as(owner, "select public.record_link_click($1, 'shop')", [tenantA]),
    ).rejects.toThrow();
    await expect(
      asAnon(db, (tx) => tx.query("select public.record_link_click($1, 'shop')", [tenantA])),
    ).rejects.toThrow();
    await expect(
      as(owner, "update public.social_link_clicks set clicks = 999 where tenant_id = $1", [
        tenantA,
      ]),
    ).rejects.toThrow();
    await expect(
      as(owner, "insert into public.social_link_clicks values ($1, 'x', current_date, 5)", [
        tenantA,
      ]),
    ).rejects.toThrow();
  });
});
