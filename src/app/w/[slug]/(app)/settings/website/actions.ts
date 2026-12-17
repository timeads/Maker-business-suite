"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext, type Tenant } from "@/lib/tenants";
import { checkSiteAddress } from "@/lib/website/safe-fetch";
import { hashDraftToken } from "@/lib/website/server";
import type { DraftTokenResult, HookKind, SettingsResult } from "@/lib/website/types";

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const NOT_ALLOWED = "Only owners and admins can change how your website is connected.";
const OOPS = "We couldn't save that. Try again in a moment.";
const MAX_ADDRESS = 300;
const MAX_HOOK = 1000;

/** An owner or admin of a workspace with Website, able to make changes. Checked again by each function. */
async function context(
  slug: string,
): Promise<
  { tenant: Tenant; supabase: Awaited<ReturnType<typeof createClient>> } | { error: string }
> {
  const user = await requireUser(`/w/${slug}/settings/website`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.website")) return { error: NO_ACCESS };
  if (!entitlements.canWrite) return { error: READ_ONLY };
  if (!canManage(ctx.role)) return { error: NOT_ALLOWED };
  return { tenant: ctx.tenant, supabase: await createClient() };
}

/** Only our own functions' plain words (22023, 42501, P0002) reach the page; never Postgres's. */
function refusal(error: { code?: string; message?: string } | null): string {
  const message = error?.message?.trim() ?? "";
  if (
    error &&
    ["22023", "42501", "P0002"].includes(error.code ?? "") &&
    message !== "" &&
    !/^permission denied\b/i.test(message)
  ) {
    return message;
  }
  if (error) console.error(`Website settings write failed: ${error.code ?? ""}`);
  return OOPS;
}

function refresh(slug: string) {
  revalidatePath(`/w/${slug}/settings`, "layout");
  revalidatePath(`/w/${slug}/website`, "layout");
}

/** A site address as we keep it (its https origin), null for blank, or what's wrong with it. */
function readAddress(raw: unknown, which: string): { value: string | null } | { error: string } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { value: null };
  if (text.length > MAX_ADDRESS) return { error: `Your ${which} address is too long.` };
  const url = checkSiteAddress(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  if ("error" in url) return { error: `Your ${which} address: ${url.error}` };
  return { value: url.origin };
}

/** The live and preview addresses of the business's own site. Blank clears one. */
export async function saveAddresses(
  slug: string,
  live: string | null,
  preview: string | null,
): Promise<SettingsResult> {
  const liveUrl = readAddress(live, "live site");
  if ("error" in liveUrl) return liveUrl;
  const previewUrl = readAddress(preview, "preview");
  if ("error" in previewUrl) return previewUrl;
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_save_addresses", {
    p_tenant_id: ctx.tenant.id,
    p_live_url: liveUrl.value,
    p_preview_url: previewUrl.value,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true };
}

/**
 * A build hook, kept in Vault. Never handed back: the page only learns that
 * one is saved, and when. Blank clears it.
 */
export async function saveHook(
  slug: string,
  kind: HookKind,
  url: string | null,
): Promise<SettingsResult> {
  if (kind !== "publish" && kind !== "preview") return { error: OOPS };
  const text = typeof url === "string" ? url.trim() : "";
  if (text) {
    if (text.length > MAX_HOOK) return { error: "That hook address is too long." };
    const checked = checkSiteAddress(text);
    if ("error" in checked) return { error: `That hook address: ${checked.error}` };
  }
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_set_hook", {
    p_tenant_id: ctx.tenant.id,
    p_kind: kind,
    p_url: text || null,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true };
}

/**
 * A new draft token for the site's preview builds. Shown once: only its
 * SHA-256 is kept, so the old one stops working at once.
 */
export async function makeDraftToken(slug: string): Promise<DraftTokenResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await ctx.supabase.rpc("website_set_draft_token_hash", {
    p_tenant_id: ctx.tenant.id,
    p_hash: hashDraftToken(token),
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, token, madeAt: typeof data === "string" ? data : null };
}
