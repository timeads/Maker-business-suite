import type { SupabaseClient } from "@supabase/supabase-js";
import { ReconnectRequiredError } from "../connections/types";
import { TIKTOK_STATS_MAX, TikTokError, createTikTokClient } from "../tiktok/client";
import type { Figures } from "./post-stats";

/**
 * How public TikTok videos did: views, likes, comments and shares, beside
 * Facebook's and Instagram's numbers (post-stats.ts). The database lists what
 * is due, and only for logins that allowed it. Only figures are read, never
 * who watched or commented.
 */

type Due = {
  tenant_id: string;
  post_id: string;
  target: string;
  login_id: string;
  media_id: string;
};

export type TikTokStatsDeps = {
  admin: SupabaseClient;
  moduleOpen(tenantId: string): Promise<boolean>;
  /** The login's access token, through `getLoginToken`. */
  accessToken(tenantId: string, loginId: string): Promise<string>;
  figures?(token: string, ids: string[]): Promise<Map<string, Figures>>;
};

function trouble(err: unknown): string {
  if (err instanceof ReconnectRequiredError || (err instanceof TikTokError && err.isAuthError)) {
    return "This TikTok account needs connecting again under Settings → Social accounts";
  }
  return err instanceof TikTokError && err.status ? "TikTok said no" : "Couldn't reach TikTok";
}

/** Reads every TikTok video that is due and files its numbers. Returns how many were filed. */
export async function readDueTikTokStats(deps: TikTokStatsDeps, limit = 60): Promise<number> {
  const { data, error } = await deps.admin.rpc("social_tiktok_stats_due", { p_limit: limit });
  if (error) throw new Error(`could not list TikTok results due: ${error.message}`);
  const byLogin = new Map<string, Due[]>();
  for (const row of (data ?? []) as Due[]) {
    const key = `${row.tenant_id}|${row.login_id}`;
    byLogin.set(key, [...(byLogin.get(key) ?? []), row]);
  }
  const read = deps.figures ?? ((token, ids) => createTikTokClient(token).videoFigures(ids));

  let filed = 0;
  for (const due of byLogin.values()) {
    const { tenant_id: tenantId, login_id: loginId } = due[0];
    if (!(await deps.moduleOpen(tenantId))) continue;
    for (let i = 0; i < due.length; i += TIKTOK_STATS_MAX) {
      const batch = due.slice(i, i + TIKTOK_STATS_MAX);
      let answer: Map<string, Figures> | null = null;
      let failed = "";
      try {
        const token = await deps.accessToken(tenantId, loginId);
        answer = await read(
          token,
          batch.map((d) => d.media_id),
        );
      } catch (err) {
        failed = trouble(err);
      }
      const { data: n, error: fileError } = await deps.admin.rpc("file_social_post_stats", {
        p_tenant_id: tenantId,
        p_rows: batch.map((d) => ({
          post_id: d.post_id,
          target: d.target,
          media_id: d.media_id,
          ...(answer?.get(d.media_id) ?? {
            error: failed || "TikTok gave no numbers for it (it may be private or deleted)",
          }),
        })),
      });
      if (fileError) throw new Error(`could not file TikTok results: ${fileError.message}`);
      filed += Number(n ?? 0);
    }
  }
  return filed;
}
