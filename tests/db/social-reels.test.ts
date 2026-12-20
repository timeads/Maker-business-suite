import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Reels from a project's photos and clips (docs/reels-plan.md): the server
 * asks for one for a named person under the plan's monthly allowance, the
 * worker claims it once and files the finished video as ONE draft post.
 * Reels never cross workspaces, follow the Social tool's per-person ticks,
 * and the worker's side is service role only. Every name here is invented.
 */

type User = { id: string; email: string };
type Render = { id: string; tenant_id: string; status: string; problem: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let brandA: string;
let project: string;
let thinProject: string;
let projectB: string;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

async function projectFor(owner: User, tenant: string, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select public.save_social_project($1, null, $2, '', null, false) as id",
    [tenant, name],
  );
  return rows[0].id;
}

async function asset(tenant: string, name: string, mime: string, projectId: string | null) {
  const rows = await service<{ id: string }>(
    "select public.register_social_asset($1, $2, $3, 1000, null) as id",
    [tenant, `${tenant}/${name}`, mime],
  );
  if (projectId) {
    await db.query("update public.social_assets set project_id = $1 where id = $2", [
      projectId,
      rows[0].id,
    ]);
  }
  return rows[0].id;
}

const ask = (user: User, tenant: string, projectId: string, limit = 10, length = 15) =>
  service<{ id: string }>("select public.request_reel_render($1, $2, $3, null, $4, $5) as id", [
    tenant,
    user.id,
    projectId,
    length,
    limit,
  ]).then((r) => r[0].id);
const claim = () =>
  service<{ id: string; tenant_id: string; length_s: number; requested_by: string }>(
    "select * from public.claim_reel_renders(5)",
  );
const renders = (user: User) =>
  as<Render>(user, "select id, tenant_id, status, problem from public.reel_renders");
const fail = (id: string) =>
  service("select public.finish_reel_render($1, false, 'The video was the wrong shape.')", [id]);

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, carol.id],
  );
  brandA = (
    await db.query<{ id: string }>(
      "select id from public.brands where tenant_id = $1 and is_default",
      [tenantA],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.social_accounts (tenant_id, brand_id, network, platform_id, page_id, active)
     values ($1, $2, 'facebook', 'page-1', 'page-1', true),
            ($1, $2, 'instagram', 'ig-1', 'page-1', true)`,
    [tenantA, brandA],
  );
  project = await projectFor(alice, tenantA, "Moss rug");
  thinProject = await projectFor(alice, tenantA, "Sun rug");
  projectB = await projectFor(bob, tenantB, "Blue bowl");
  await asset(tenantA, "one.jpg", "image/jpeg", project);
  await asset(tenantA, "two.mp4", "video/mp4", project);
  await asset(tenantA, "three.jpg", "image/jpeg", thinProject);
  // Artwork isn't material for a reel.
  const art = await asset(tenantA, "art.png", "image/png", thinProject);
  await db.query("update public.social_assets set role = 'artwork' where id = $1", [art]);
  await asset(tenantB, "bowl.jpg", "image/jpeg", projectB);
  await asset(tenantB, "bowl2.jpg", "image/jpeg", projectB);
});

describe("asking for a reel", () => {
  it("needs a project with at least two photos or clips", async () => {
    await expect(ask(alice, tenantA, thinProject)).rejects.toThrow(/not_enough_material/);
  });

  it("is only for members of the workspace, for its own projects", async () => {
    await expect(ask(bob, tenantA, project)).rejects.toThrow(/isn't open to you/);
    await expect(ask(alice, tenantA, projectB)).rejects.toThrow(/Project not found/);
    await expect(ask(alice, tenantA, project, 10, 20)).rejects.toThrow(/bad_length/);
  });

  it("follows the Social tool's per-person ticks", async () => {
    await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [tenantA, []]);
    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["helpdesk"],
    ]);
    await expect(ask(carol, tenantA, project)).rejects.toThrow(/isn't open to you/);
    expect(await renders(carol)).toEqual([]);
    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["social"],
    ]);
  });

  it("is kept per workspace and never read across", async () => {
    const mine = await ask(carol, tenantA, project);
    await ask(bob, tenantB, projectB);
    expect((await renders(alice)).map((r) => r.id)).toEqual([mine]);
    expect((await renders(bob)).every((r) => r.tenant_id === tenantB)).toBe(true);
    const count = await as<{ n: number }>(alice, "select public.reels_this_month($1) as n", [
      tenantA,
    ]);
    expect(count[0].n).toBe(1);
    await expect(as(alice, "select public.reels_this_month($1)", [tenantB])).rejects.toThrow();
  });

  it("holds at most two waiting at once", async () => {
    await ask(alice, tenantA, project);
    await expect(ask(alice, tenantA, project)).rejects.toThrow(/too_many_waiting/);
  });

  it("is never written by hand, nor asked for by a person directly", async () => {
    await expect(
      as(
        alice,
        "insert into public.reel_renders (tenant_id, project_id, length_s) values ($1, $2, 15)",
        [tenantA, project],
      ),
    ).rejects.toThrow();
    await expect(as(alice, "update public.reel_renders set status = 'done'")).rejects.toThrow();
    await expect(
      as(alice, "select public.request_reel_render($1, $2, $3, null, 15, 100)", [
        tenantA,
        alice.id,
        project,
      ]),
    ).rejects.toThrow(/permission/);
  });
});

describe("the worker's side", () => {
  it("is for the service role only", async () => {
    await expect(as(alice, "select * from public.claim_reel_renders(1)")).rejects.toThrow(
      /permission/,
    );
    await expect(
      as(alice, "select public.file_social_reel_draft(gen_random_uuid(), gen_random_uuid(), '')"),
    ).rejects.toThrow(/permission/);
    await expect(
      as(alice, "select public.finish_reel_render(gen_random_uuid(), false, '')"),
    ).rejects.toThrow(/permission/);
  });

  it("hands each reel out once and files ONE draft with the video alone", async () => {
    const claimed = await claim();
    expect(claimed.length).toBe(3);
    expect(await claim()).toEqual([]);
    const first = claimed.find((c) => c.requested_by === carol.id)!;
    expect(first.tenant_id).toBe(tenantA);
    expect(first.length_s).toBe(15);

    // Finished needs a draft first.
    await expect(
      service("select public.finish_reel_render($1, true, '')", [first.id]),
    ).rejects.toThrow(/needs its draft/);

    // Only this workspace's own video.
    const theirs = await asset(tenantB, "theirs.mp4", "video/mp4", null);
    await expect(
      service("select public.file_social_reel_draft($1, $2, 'Moss rug')", [first.id, theirs]),
    ).rejects.toThrow(/Video not found/);

    const video = await asset(tenantA, "reel.mp4", "video/mp4", null);
    const post = (
      await service<{ id: string }>(
        "select public.file_social_reel_draft($1, $2, 'Moss rug') as id",
        [first.id, video],
      )
    )[0].id;
    // A second call finds the first one's post.
    const again = (
      await service<{ id: string }>(
        "select public.file_social_reel_draft($1, $2, 'Moss rug') as id",
        [first.id, video],
      )
    )[0].id;
    expect(again).toBe(post);
    await service("select public.finish_reel_render($1, true, '')", [first.id]);

    const posts = await as<{
      status: string;
      caption: string;
      asset_ids: string[];
      channels: string[];
      project_id: string;
      ai_draft: string | null;
      scheduled_for: string | null;
    }>(
      alice,
      "select status, caption, asset_ids, channels, project_id, ai_draft, scheduled_for from public.social_posts",
    );
    expect(posts).toEqual([
      {
        status: "draft",
        caption: "Moss rug",
        asset_ids: [video],
        channels: ["facebook", "instagram"],
        project_id: project,
        ai_draft: null,
        scheduled_for: null,
      },
    ]);
    const filed = await as<{ project_id: string; title: string; source_ref: string }>(
      alice,
      "select project_id, title, source_ref from public.social_assets where id = $1",
      [video],
    );
    expect(filed[0]).toEqual({
      project_id: project,
      title: "Reel",
      source_ref: `reel:${first.id}`,
    });
    // A reel made earlier is never material for the next one.
    const material = await db.query<{ n: number }>(
      "select private.reel_material_count($1, $2) as n",
      [tenantA, project],
    );
    expect(material.rows[0].n).toBe(2);

    const done = (await renders(alice)).find((r) => r.id === first.id)!;
    expect(done.status).toBe("done");

    // The others fail in our words, and a failed reel can't be filed.
    for (const c of claimed.filter((x) => x.id !== first.id)) await fail(c.id);
    const failed = (await renders(alice)).find((r) => r.status === "failed")!;
    expect(failed.problem).toBe("The video was the wrong shape.");
    await expect(
      service("select public.file_social_reel_draft($1, $2, 'x')", [failed.id, video]),
    ).rejects.toThrow(/reel_not_working/);
  });

  it("writes down a reel the worker never finished as failed, and leaves it", async () => {
    const id = await ask(alice, tenantA, project);
    await claim();
    await db.query(
      "update public.reel_renders set started_at = now() - interval '31 minutes' where id = $1",
      [id],
    );
    expect(await claim()).toEqual([]);
    const row = (await renders(alice)).find((r) => r.id === id)!;
    expect(row.status).toBe("failed");
    expect(row.problem).toMatch(/didn't finish/);
  });
});

describe("the monthly allowance", () => {
  it("counts this month's reels but not failed ones", async () => {
    // One done so far this month (the failed ones don't count).
    await expect(ask(alice, tenantA, project, 1)).rejects.toThrow(/monthly_limit/);
    await db.query(
      "update public.reel_renders set created_at = now() - interval '40 days' where tenant_id = $1",
      [tenantA],
    );
    const id = await ask(alice, tenantA, project, 1);
    expect(id).toBeTruthy();
    await expect(ask(alice, tenantA, project, 0)).rejects.toThrow(/monthly_limit/);
  });
});
