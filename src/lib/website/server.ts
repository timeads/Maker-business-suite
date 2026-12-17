/**
 * Server-only. What `GET /api/site/content` answers (docs/website-tool.md,
 * "The contract"). The route has no database access of its own: this finds
 * the workspace by its slug, asks `moduleOpen()` whether its plan has the
 * Website tool right now, and calls the service-role functions that name it
 * (CLAUDE.md rule 2).
 *
 * Published answers are kept for half a minute per workspace on this server
 * (the site's builds ask in bursts); a draft answer is never kept, and only
 * the token's SHA-256 ever leaves this file. A wrong token counts as none.
 */

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { moduleOpen } from "../module-access";
import { getAdminClient } from "../supabase/admin";
import {
  fromDraftRow,
  fromPublishedRow,
  notFound,
  type PhotoUrl,
  type SiteContentAnswer,
} from "./content";
import { websitePhotoUrl } from "./photo-url";

export const siteContentConfigured = () => Boolean(process.env.SUPABASE_SECRET_KEY);

const SLUG = /^[a-z0-9-]{1,80}$/;
/** A draft token as `makeDraftToken` gives it (base64url), with room to spare. */
const TOKEN = /^[A-Za-z0-9_-]{16,256}$/;

export const hashDraftToken = (token: string) =>
  createHash("sha256").update(token, "utf8").digest("hex");

const memo = new Map<string, { at: number; answer: SiteContentAnswer }>();
const MEMO_MS = 30_000;

/** Forgets what was kept for one workspace (after a publish), or for all of them (tests). */
export function forgetSiteContentMemo(slug?: string) {
  if (slug === undefined) memo.clear();
  else memo.delete(slug);
}

export type SiteContentDeps = {
  admin?: SupabaseClient;
  now?: number;
  photoUrl?: PhotoUrl;
};

/** The workspace's id when it exists and its plan has the Website tool right now. */
async function openWorkspace(slug: string, admin: SupabaseClient): Promise<string | null> {
  if (!SLUG.test(slug)) return null;
  const { data, error } = await admin.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (error) throw new Error(`Could not look up the workspace: ${error.message}`);
  const id = (data as { id?: unknown } | null)?.id;
  if (typeof id !== "string") return null;
  return (await moduleOpen(id, "website", admin)) ? id : null;
}

export async function getSiteContent(
  slug: string,
  draftToken: string | null,
  deps: SiteContentDeps = {},
): Promise<SiteContentAnswer> {
  const now = deps.now ?? Date.now();
  const photoUrl = deps.photoUrl ?? websitePhotoUrl;
  const token = draftToken && TOKEN.test(draftToken) ? draftToken : null;

  if (!token) {
    const kept = memo.get(slug);
    if (kept && now - kept.at < MEMO_MS) return kept.answer;
  }

  const admin = deps.admin ?? getAdminClient();
  const tenantId = await openWorkspace(slug, admin);
  if (!tenantId) return remember(slug, notFound, now, !token);

  if (token) {
    const { data, error } = await admin.rpc("website_draft_content", {
      p_tenant_id: tenantId,
      p_token_hash: hashDraftToken(token),
    });
    if (error) throw new Error(`Could not load the draft: ${error.message}`);
    const draft = fromDraftRow(data, photoUrl);
    if (draft) return draft;
    // A wrong token counts as none: the published answer, as anyone gets it.
    const kept = memo.get(slug);
    if (kept && now - kept.at < MEMO_MS) return kept.answer;
  }

  const { data, error } = await admin.rpc("website_published_content", {
    p_tenant_id: tenantId,
  });
  if (error) throw new Error(`Could not load the published site: ${error.message}`);
  return remember(slug, fromPublishedRow(data, photoUrl) ?? notFound, now, true);
}

function remember(
  slug: string,
  answer: SiteContentAnswer,
  now: number,
  keep: boolean,
): SiteContentAnswer {
  if (!keep) return answer;
  if (memo.size > 500) memo.clear();
  memo.set(slug, { at: now, answer });
  return answer;
}
