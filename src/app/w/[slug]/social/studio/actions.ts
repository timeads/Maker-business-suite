"use server";

import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { MAX_ASK, MAX_RECIPE, writeClips } from "@/lib/social/clip-writer";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { finishUpload } from "../../(app)/social/actions";

/** The studio's own lists: a person's scenes, films and pictures, as recipes. */
const LISTS = ["scenes", "films", "visuals"];
const DOC = /^[A-Za-z0-9_-]{1,80}$/;

async function member(slug: string) {
  const user = await requireUser(`/w/${slug}/social/studio`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return null;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return null;
  return {
    tenant: ctx.tenant,
    user,
    canWrite: entitlements.canWrite,
    allowance: entitlements.limit("ai_credits"),
    supabase: await createClient(),
  };
}

export type KeptDoc = { id: string; body: Record<string, unknown> };

/** What this person has kept under one list, newest first. */
export async function loadStudioKept(slug: string, list: string): Promise<KeptDoc[] | null> {
  const ctx = LISTS.includes(list) ? await member(slug) : null;
  if (!ctx) return null;
  const { data, error } = await ctx.supabase
    .from("social_studio_kept")
    .select("doc, body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("user_id", ctx.user.id)
    .eq("list", list)
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) return null;
  return (data as { doc: string; body: Record<string, unknown> }[]).map((row) => ({
    id: row.doc,
    body: row.body,
  }));
}

/** Keeps one (or takes it away, with no body). The database holds it to this person. */
export async function keepStudioDoc(
  slug: string,
  list: string,
  doc: string,
  body: Record<string, unknown> | null,
): Promise<boolean> {
  if (!LISTS.includes(list) || !DOC.test(doc)) return false;
  const ctx = await member(slug);
  if (!ctx?.canWrite) return false;
  const { error } = await ctx.supabase.rpc("keep_social_studio_doc", {
    p_tenant_id: ctx.tenant.id,
    p_list: list,
    p_doc: doc,
    p_body: body,
  });
  return !error;
}

/**
 * "Send to Social as a draft": the film that was just uploaded, checked like any other file,
 * on one draft with its caption and cover. Never scheduled.
 */
export async function draftStudioFilm(
  slug: string,
  film: { path: string; title: string; caption: string; cover: number },
): Promise<{ ok: true; url: string } | { error: string }> {
  const ctx = await member(slug);
  if (!ctx?.canWrite) return { error: "You can't make posts in this workspace." };
  const filed = await finishUpload(
    slug,
    [{ path: String(film.path), title: String(film.title).slice(0, 120) }],
    null,
    "film",
  );
  if ("error" in filed) return filed;
  const { data: asset } = await ctx.supabase
    .from("social_assets")
    .select("id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("storage_path", filed.filed[0]?.path ?? "")
    .maybeSingle();
  const cover = Math.round(Number(film.cover));
  const { data, error } = asset
    ? await ctx.supabase.rpc("file_social_studio_draft", {
        p_tenant_id: ctx.tenant.id,
        p_asset_id: asset.id,
        p_caption: String(film.caption).slice(0, 2200),
        p_cover_ms: cover > 0 && cover <= 3_600_000 ? cover : null,
      })
    : { data: null, error: true };
  if (error || !data) {
    return {
      error: "The film is in Assets, but the draft didn't save. Start the post from there.",
    };
  }
  return { ok: true, url: `/w/${ctx.tenant.slug}/social/${data as string}` };
}

/**
 * "Ask Claude" under Sound in the studio: three tracks from a description, or one that is playing
 * changed. They come back as recipes (words and numbers) for the studio to play; nothing is kept
 * here and nothing is posted. Counts toward the workspace's AI allowance.
 */
export async function composeStudioClips(
  slug: string,
  wanted: { ask: string; from?: string },
): Promise<{ clips: string[] } | { error: string }> {
  const ctx = await member(slug);
  if (!ctx?.canWrite) return { error: "You can't ask Claude for a clip in this workspace." };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.SUPABASE_SECRET_KEY) {
    return { error: "Claude isn't switched on for this environment yet." };
  }
  const ask = String(wanted?.ask ?? "")
    .trim()
    .slice(0, MAX_ASK);
  if (ask.length < 3) return { error: "Say in a few words what you'd like to hear." };
  const from = wanted?.from === undefined ? undefined : String(wanted.from);
  if (from !== undefined && (from.length < 2 || from.length > MAX_RECIPE)) {
    return { error: "That clip can't be changed. Ask for a new one instead." };
  }
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { data: usage, error: unread } = await ctx.supabase
    .from("usage_events")
    .select("quantity")
    .eq("tenant_id", ctx.tenant.id)
    .eq("type", "ai_tokens")
    .gte("occurred_at", monthStart.toISOString());
  if (unread) return { error: "That didn't work just now. Please try again." };
  const used = (usage ?? []).reduce((sum, row) => sum + Number(row.quantity), 0);
  if (used >= ctx.allowance) {
    return {
      error:
        "You've used this month's AI allowance. It resets next month, or you can upgrade your plan for more.",
    };
  }
  try {
    const got = await writeClips({ ask, ...(from ? { from } : {}) });
    // Metered whether or not a track came back: the tokens were spent.
    const { error: uncounted } = await getAdminClient().rpc("record_usage", {
      p_tenant_id: ctx.tenant.id,
      p_type: "ai_tokens",
      p_quantity: got.tokens,
    });
    if (uncounted) console.error(`Could not record AI usage: ${uncounted.message}`);
    if (!got.ok) return { error: "Claude couldn't write that one. Try describing it another way." };
    return { clips: got.clips };
  } catch (err) {
    console.error("Studio clips failed", err instanceof Error ? err.message : err);
    return { error: "Claude didn't answer just now. Please try again." };
  }
}
