"use server";

import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import type { Existing, HereRow } from "@/lib/social/import/plan";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

const PAGE = 1000;

/**
 * What the preview of a library import needs from the workspace: which of the list's old ids
 * are already here (and which of those still wait to be filed), the folders and projects there
 * are, and how big the library is. Only ids go to the server; the list itself, and every
 * address in it, stays in the browser.
 */
export async function lookAtLibrary(
  slug: string,
  sourceIds: string[],
): Promise<{ here: HereRow[]; existing: Existing } | { error: string }> {
  const user = await requireUser(`/w/${slug}/settings/social/library`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: "Social isn't part of this workspace's plan right now." };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) {
    return { error: "Social isn't part of this workspace's plan right now." };
  }
  if (!canManage(ctx.role)) return { error: "Only owners and admins can bring a library in." };
  const ids = [...new Set((Array.isArray(sourceIds) ? sourceIds : []).map(String))].slice(0, 20000);
  const supabase = await createClient();
  const here: HereRow[] = [];
  for (let start = 0; start < ids.length; start += 2000) {
    const { data, error } = await supabase.rpc("social_library_here", {
      p_tenant_id: ctx.tenant.id,
      p_source_ids: ids.slice(start, start + 2000),
    });
    if (error) return { error: "We couldn't look at your library just now. Please try again." };
    for (const row of (data ?? []) as { source_id: string; pending: boolean }[]) {
      here.push({ sourceId: row.source_id, pending: row.pending });
    }
  }
  const [folders, count] = await Promise.all([
    supabase.from("social_folders").select("name").eq("tenant_id", ctx.tenant.id).limit(500),
    supabase
      .from("social_assets")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", ctx.tenant.id),
  ]);
  const projects: Existing["projects"] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("social_projects")
      .select("name, source_ref")
      .eq("tenant_id", ctx.tenant.id)
      .order("created_at")
      .range(from, from + PAGE - 1);
    if (error) break;
    for (const row of data ?? []) {
      const ref = (row.source_ref as string | null) ?? null;
      projects.push({
        name: String(row.name),
        sourceId: ref?.startsWith("library:") ? ref.slice(8) : null,
      });
    }
    if ((data ?? []).length < PAGE) break;
  }
  return {
    here,
    existing: {
      folders: ((folders.data ?? []) as { name: string }[]).map((row) => row.name),
      projects,
      libraryFiles: count.count ?? 0,
    },
  };
}
