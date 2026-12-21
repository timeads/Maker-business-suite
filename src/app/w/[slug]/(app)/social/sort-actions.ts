"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import {
  ALLOWANCE_USED,
  NO_DRAFTING,
  allowanceLeft,
  draftingOn,
  meter,
} from "@/lib/social/draft-context";
import { MAX_GROUPS, PER_GROUP, nameGroups, type GroupName } from "@/lib/social/photo-namer";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";

/**
 * Social → Projects → Sort your photos. Filing a group is a person's press
 * (`save_social_project` then `file_social_assets`, only for photos still
 * loose). "Name these with Claude" is a person's press too: the browser
 * hands over small JPEG copies of a few photos per group (the originals are
 * often too big to send), each checked here by its own first bytes and
 * size; Claude's answer only fills the name boxes.
 */

const NO_ACCESS = "Social isn't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't save. Please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILE = 500;
const MAX_COPY_BYTES = 600_000;

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/social/projects/sort`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return { tenant: ctx.tenant, entitlements, supabase: await createClient() } as const;
}

export type FileTarget =
  { kind: "new"; name: string; note: string } | { kind: "project"; id: string };

export async function fileGroup(
  slug: string,
  assetIds: string[],
  target: FileTarget,
): Promise<{ error: string } | { projectId: string; filed: number }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const ids = [...new Set(assetIds.filter((id) => UUID.test(id)))].slice(0, MAX_FILE);
  if (ids.length === 0) return { error: "Pick at least one photo." };

  // Only photos that are still loose: one filed meanwhile stays where it is.
  const { data: loose, error: readError } = await ctx.supabase
    .from("social_assets")
    .select("id")
    .eq("tenant_id", ctx.tenant.id)
    .is("project_id", null)
    .in("id", ids);
  if (readError) return { error: OOPS };
  const still = (loose ?? []).map((row) => row.id as string);
  if (still.length === 0) return { error: "These photos are already in a project." };

  let projectId: string;
  if (target.kind === "new") {
    const name = String(target.name ?? "").trim();
    if (!name || name.length > 80)
      return { error: "Give the project a name (up to 80 characters)." };
    const { data, error } = await ctx.supabase.rpc("save_social_project", {
      p_tenant_id: ctx.tenant.id,
      p_project_id: null,
      p_name: name,
      p_note: String(target.note ?? "").slice(0, 2000),
      p_topic: "",
    });
    if (error || !data) return { error: OOPS };
    projectId = data as string;
  } else {
    if (!UUID.test(target.id)) return { error: "Pick a project first." };
    projectId = target.id;
  }
  const { data: filed, error } = await ctx.supabase.rpc("file_social_assets", {
    p_tenant_id: ctx.tenant.id,
    p_asset_ids: still,
    p_project_id: projectId,
    p_add_tags: [],
  });
  if (error) return { error: OOPS };
  revalidatePath(`/w/${slug}/social`, "layout");
  return { projectId, filed: Number(filed ?? still.length) };
}

export type NamingGroup = { ref: string; when: string; count: number; copies: string[] };

/** A small JPEG copy the browser made, or null if it isn't one. */
function jpegCopy(base64: string): string | null {
  if (typeof base64 !== "string" || base64.length > (MAX_COPY_BYTES * 4) / 3 + 8) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < 100 || bytes.length > MAX_COPY_BYTES) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  return base64;
}

export async function nameGroupsWithClaude(
  slug: string,
  groups: NamingGroup[],
): Promise<{ error: string } | { names: Record<string, GroupName> }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!draftingOn()) return { error: NO_DRAFTING };
  const left = await allowanceLeft(
    ctx.supabase,
    ctx.tenant.id,
    ctx.entitlements.limit("ai_credits"),
  );
  if (left <= 0) return { error: ALLOWANCE_USED };

  const shown = (Array.isArray(groups) ? groups : [])
    .filter((g) => g && /^G\d{1,2}$/.test(String(g.ref)))
    .slice(0, MAX_GROUPS)
    .map((g) => ({
      ref: String(g.ref),
      when: String(g.when ?? "").slice(0, 60),
      count: Math.max(1, Math.min(10_000, Math.floor(Number(g.count) || 1))),
      photos: (Array.isArray(g.copies) ? g.copies : [])
        .slice(0, PER_GROUP)
        .map(jpegCopy)
        .filter((copy): copy is string => copy !== null)
        .map((base64) => ({ type: "image/jpeg" as const, base64 })),
    }))
    .filter((g) => g.photos.length > 0);
  if (shown.length === 0)
    return { error: "There were no photos to show Claude. Name these yourself." };

  try {
    const { names, tokens, declined } = await nameGroups(ctx.tenant.name, shown);
    await meter(ctx.tenant.id, tokens);
    if (declined) return { error: "Claude couldn't name these. You can name them yourself." };
    return { names };
  } catch {
    return { error: "Naming didn't work just now. Please try again." };
  }
}
