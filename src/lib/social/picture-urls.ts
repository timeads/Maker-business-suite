import { publicAssetUrl } from "@/lib/social/worker";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type PictureUrl = { url: string; video: boolean };

/** The workspace's own pictures by id, read as the member, as addresses to show them by. */
export async function loadPictureUrls(
  supabase: Supabase,
  tenantId: string,
  ids: string[],
): Promise<Map<string, PictureUrl>> {
  const wanted = [...new Set(ids)];
  const out = new Map<string, PictureUrl>();
  for (let i = 0; i < wanted.length; i += 200) {
    const { data } = await supabase
      .from("social_assets")
      .select("id, storage_path, mime_type")
      .eq("tenant_id", tenantId)
      .in("id", wanted.slice(i, i + 200));
    for (const row of (data ?? []) as { id: string; storage_path: string; mime_type: string }[]) {
      out.set(row.id, {
        url: publicAssetUrl(row.storage_path),
        video: row.mime_type.startsWith("video/"),
      });
    }
  }
  return out;
}
