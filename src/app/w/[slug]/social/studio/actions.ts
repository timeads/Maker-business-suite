"use server";

import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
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
