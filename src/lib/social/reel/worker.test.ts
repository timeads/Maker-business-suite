import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  drainReelRenders,
  reelService,
  runReel,
  runVideo,
  type ClaimedReel,
  type ClaimedVideo,
} from "./worker";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const SERVICE = { url: "http://render.internal:8080", token: "t".repeat(32) };
const TALL = new Uint8Array(readFileSync(join(__dirname, "fixtures", "tall-6s.mp4")));
const WIDE = new Uint8Array(readFileSync(join(__dirname, "fixtures", "wide-6s.mp4")));

const reel: ClaimedReel = {
  id: "r1",
  tenant_id: TENANT,
  project_id: PROJECT,
  brand_id: null,
  length_s: 15,
  requested_by: "u1",
};

type Call = { name: string; args: Record<string, unknown> };

function fakeAdmin(opts: { stored?: Uint8Array | null; project?: Record<string, unknown> } = {}) {
  const calls: Call[] = [];
  const removed: string[] = [];
  const signed: string[] = [];
  const rows: Record<string, Record<string, unknown>[]> = {
    social_projects: [
      { id: PROJECT, name: "Moss rug", note: "", archived_at: null, ...opts.project },
    ],
    social_assets: [
      {
        id: "a1",
        storage_path: `${TENANT}/a1.jpg`,
        mime_type: "image/jpeg",
        created_at: "2026-11-01T00:00:00Z",
        taken_at: null,
        role: null,
        hidden: false,
        source_ref: null,
      },
      {
        id: "a2",
        storage_path: `${TENANT}/a2.mp4`,
        mime_type: "video/mp4",
        created_at: "2026-11-02T00:00:00Z",
        taken_at: null,
        role: "finished",
        hidden: false,
        source_ref: null,
      },
    ],
  };
  const query = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: rows[table]?.[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: rows[table] ?? [], error: null }),
    };
    return chain;
  };
  const admin = {
    from: query,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === "register_social_asset") return { data: "asset-1", error: null };
      if (name === "file_social_reel_draft") return { data: "post-1", error: null };
      if (name === "claim_reel_renders") return { data: [reel], error: null };
      return { data: null, error: null };
    },
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => {
          signed.push(path);
          return { data: { signedUrl: `https://files.test/sign/${path}?token=x` }, error: null };
        },
        createSignedUploadUrl: async (path: string) => ({
          data: { signedUrl: `https://files.test/upload/${path}?token=y`, token: "y", path },
          error: null,
        }),
        download: async () =>
          opts.stored === null
            ? { data: null, error: { message: "not found" } }
            : { data: new Blob([(opts.stored ?? TALL) as BlobPart]), error: null },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { data: [], error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { admin, calls, removed, signed };
}

const answering = (status: number, body: unknown) => {
  const sent: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, sent };
};

const deps = (fetchFn: typeof fetch, open = true) => ({
  service: SERVICE,
  fetch: fetchFn,
  open: async () => open,
  brandWords: async () => ({ name: "Fern Studio", site: "fern.example" }),
});

describe("making a reel", () => {
  it("hands the service links only, then files the checked video as a draft", async () => {
    const { admin, calls, removed, signed } = fakeAdmin();
    const service = answering(200, { ok: true, seconds: 6, bytes: TALL.byteLength, qa: [] });
    expect(await runReel(admin, reel, deps(service.fn))).toBe("done");

    expect(signed).toEqual([`${TENANT}/a1.jpg`, `${TENANT}/a2.mp4`]);
    const [{ url, init }] = service.sent;
    expect(url).toBe("http://render.internal:8080/render");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${SERVICE.token}`);
    const body = JSON.parse(String(init.body));
    expect(body.length).toBe(15);
    expect(body.shots.map((s: { kind: string }) => s.kind)).toEqual(["photo", "clip"]);
    expect(body.upload.url).toMatch(new RegExp(`^https://files.test/upload/${TENANT}/.+\\.mp4`));
    expect(body.overlays[0].props.title).toBe("Moss rug");

    expect(calls.map((c) => c.name)).toEqual([
      "register_social_asset",
      "file_social_reel_draft",
      "finish_reel_render",
      "post_app_chat_message",
    ]);
    expect(calls[0].args).toMatchObject({
      p_tenant_id: TENANT,
      p_mime_type: "video/mp4",
      p_bytes: TALL.byteLength,
      p_created_by: "u1",
    });
    expect(calls[1].args).toEqual({
      p_render_id: "r1",
      p_asset_id: "asset-1",
      p_caption: "Moss rug",
    });
    expect(calls[2].args).toMatchObject({ p_ok: true });
    expect(removed).toEqual([]);
  });

  it("takes a video of the wrong shape away and says why", async () => {
    const { admin, calls, removed } = fakeAdmin({ stored: WIDE });
    const service = answering(200, { ok: true });
    expect(await runReel(admin, reel, deps(service.fn))).toBe("failed");
    expect(removed.length).toBe(1);
    expect(calls.map((c) => c.name)).toEqual(["finish_reel_render"]);
    expect(calls[0].args).toMatchObject({ p_ok: false, p_problem: expect.stringMatching(/tall/) });
  });

  it("writes down the service's refusal in our words", async () => {
    const { admin, calls, removed } = fakeAdmin();
    const service = answering(422, { ok: false, code: "fetch" });
    expect(await runReel(admin, reel, deps(service.fn))).toBe("failed");
    expect(removed.length).toBe(1);
    expect(calls[0].args).toMatchObject({
      p_ok: false,
      p_problem: "One of the project's photos or clips couldn't be read.",
    });
  });

  it("calls nothing when Social is no longer on the plan", async () => {
    const { admin, calls, signed } = fakeAdmin();
    const service = answering(200, { ok: true });
    expect(await runReel(admin, reel, deps(service.fn, false))).toBe("failed");
    expect(service.sent).toEqual([]);
    expect(signed).toEqual([]);
    expect(calls[0].args).toMatchObject({ p_problem: expect.stringMatching(/plan/) });
  });

  it("stops at a project that was put away", async () => {
    const { admin, calls } = fakeAdmin({ project: { archived_at: "2026-11-30T00:00:00Z" } });
    const service = answering(200, { ok: true });
    expect(await runReel(admin, reel, deps(service.fn))).toBe("failed");
    expect(service.sent).toEqual([]);
    expect(calls[0].args).toMatchObject({ p_problem: "That project isn't here any more." });
  });

  it("does nothing at all without a render service", async () => {
    const { admin, calls } = fakeAdmin();
    expect(await drainReelRenders(admin, { service: null })).toBe(0);
    expect(calls).toEqual([]);
    expect(reelService({})).toBeNull();
    expect(
      reelService({ RENDER_URL: "http://render.internal:8080/", RENDER_TOKEN: "short" }),
    ).toBeNull();
    expect(
      reelService({ RENDER_URL: "http://render.internal:8080/", RENDER_TOKEN: "t".repeat(32) }),
    ).toEqual(SERVICE);
  });
});

describe("making a video from a source", () => {
  const video: ClaimedVideo = {
    id: "v1",
    tenant_id: TENANT,
    brand_id: null,
    length_s: 15,
    requested_by: "u1",
    source: "unwell-frequencies",
    recipe: { preset: "night-bus", scene: "drop", seed: 7 },
  };
  const finishedAs = (calls: Call[]) => calls.find((c) => c.name === "finish_reel_render")?.args;

  it("sends the recipe and one upload link, notes the checks, then files a draft", async () => {
    const { admin, calls, removed, signed } = fakeAdmin();
    const service = answering(200, { ok: true, problems: [], figures: { loudness: -14 } });
    expect(await runVideo(admin, video, deps(service.fn))).toBe("done");
    expect(service.sent[0].url).toBe("http://render.internal:8080/film");
    const body = JSON.parse(String(service.sent[0].init.body));
    expect(body).toEqual({
      source: "unwell-frequencies",
      preset: "night-bus",
      scene: "drop",
      seed: 7,
      length: 15,
      upload: { url: expect.stringContaining(`https://files.test/upload/${TENANT}/`) },
    });
    expect(signed).toEqual([]);
    expect(removed).toEqual([]);
    expect(calls.map((c) => c.name)).toEqual([
      "note_video_checks",
      "register_social_asset",
      "file_social_video_draft",
      "finish_reel_render",
      "post_app_chat_message",
    ]);
    expect(finishedAs(calls)).toMatchObject({ p_ok: true });
  });

  it("keeps nothing that failed a check, and says which", async () => {
    const { admin, calls, removed } = fakeAdmin();
    const service = answering(422, {
      ok: false,
      code: "check",
      problems: ["silent", "flashing"],
      figures: { flashes: 5 },
    });
    expect(await runVideo(admin, video, deps(service.fn))).toBe("failed");
    expect(calls.map((c) => c.name)).toEqual(["note_video_checks", "finish_reel_render"]);
    expect(finishedAs(calls)?.p_problem).toMatch(/went silent and it flashed more than is safe/);
    expect(removed).toHaveLength(1);
  });

  it("treats a video nobody checked as failed", async () => {
    for (const service of [answering(200, { ok: true }), answering(422, { code: "check" })]) {
      const { admin, calls } = fakeAdmin();
      expect(await runVideo(admin, video, deps(service.fn))).toBe("failed");
      expect(calls.map((c) => c.name)).toEqual(["finish_reel_render"]);
      expect(finishedAs(calls)?.p_problem).toMatch(/couldn't be checked/);
    }
  });

  it("makes nothing of a source or choice that isn't offered", async () => {
    for (const odd of [
      { ...video, source: "gone" },
      { ...video, recipe: { preset: "gone", scene: "drop", seed: 7 } },
      { ...video, recipe: null },
    ]) {
      const { admin, calls } = fakeAdmin();
      const service = answering(200, { ok: true, problems: [] });
      expect(await runVideo(admin, odd, deps(service.fn))).toBe("failed");
      expect(service.sent).toEqual([]);
      expect(finishedAs(calls)?.p_problem).toMatch(/isn't offered/);
    }
  });
});
