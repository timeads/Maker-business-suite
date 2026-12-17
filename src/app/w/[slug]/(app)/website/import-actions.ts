"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import {
  EXPORT_MAX_BYTES,
  EXPORT_PATH,
  importContentSchema,
  importCounts,
  parseSiteExport,
  type ImportCounts,
  type ImportPlan,
} from "@/lib/website/import";
import { safeSiteFetch } from "@/lib/website/safe-fetch";

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const ALREADY = "Your site has already been imported. Change things here from now on.";
const HAS_PIECES = "Your draft already has pieces, so there's nothing to import into.";

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/website`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.website")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return { user, tenant: ctx.tenant, supabase: await createClient() } as const;
}

type Facts = { live_url: string | null; imported_at: string | null; piece_count: number };

/** The site row's facts as the member reads them (`website_status`). */
async function siteFacts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tenantId: string,
): Promise<Facts | null> {
  const { data, error } = await supabase.rpc("website_status", { p_tenant_id: tenantId });
  if (error) {
    console.error(`Website status not read: ${error.message}`);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as Partial<Facts> | null | undefined;
  return {
    live_url: row?.live_url ?? null,
    imported_at: row?.imported_at ?? null,
    piece_count: Number(row?.piece_count ?? 0),
  };
}

export type SiteExportResult = { plan: ImportPlan; counts: ImportCounts } | { error: string };

/**
 * Reads the live site's `/content-export.json` (through `safeSiteFetch`: https, the saved
 * host only, 2 MB at most) and works out what "Import from my site" would copy. Nothing is
 * written. Refused once the site has been imported or the draft has pieces.
 */
export async function readSiteExport(slug: string): Promise<SiteExportResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const facts = await siteFacts(ctx.supabase, ctx.tenant.id);
  if (!facts) return { error: "We couldn't read your website's settings. Please try again." };
  if (facts.imported_at) return { error: ALREADY };
  if (facts.piece_count > 0) return { error: HAS_PIECES };
  if (!facts.live_url) {
    return { error: "Save your site's address in Settings first, so we know where to look." };
  }
  const got = await safeSiteFetch(facts.live_url, EXPORT_PATH, {
    timeoutMs: 10_000,
    maxBytes: EXPORT_MAX_BYTES,
    accept: "application/json",
  });
  if ("error" in got) return { error: got.error };
  if (got.status === 404) {
    return {
      error:
        "Your site doesn't have an export file yet (content-export.json). It's made when your site builds.",
    };
  }
  if (!got.ok) return { error: "Your site didn't hand its export file over. Please try again." };
  if (got.truncated) return { error: "Your site's export file is too big to read." };
  let raw: unknown;
  try {
    raw = JSON.parse(got.text);
  } catch {
    return { error: "Your site's export file isn't in the shape we expected." };
  }
  const plan = parseSiteExport(raw, facts.live_url);
  if ("error" in plan) return plan;
  return { plan, counts: importCounts(plan) };
}

/** What `website_import` filed. */
export type ImportSiteResult =
  { ok: true; pieces: number; classExtras: number } | { error: string };

/**
 * Copies the export into the draft, once (`website_import`). `content` is what
 * `buildImportContent` made, with the photos already copied and registered; it is checked
 * again here before it goes. A class extra for a class this workspace doesn't have is left
 * out by the database, so the counts it hands back can be smaller than what was sent.
 */
export async function importSite(slug: string, content: unknown): Promise<ImportSiteResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const parsed = importContentSchema.safeParse(content);
  if (!parsed.success) return { error: "What we read from your site didn't check out. Try again." };
  const { data, error } = await ctx.supabase.rpc("website_import", {
    p_tenant_id: ctx.tenant.id,
    p_content: parsed.data,
  });
  if (error) {
    console.error(`Website import refused: ${error.message}`);
    // The function's own refusals (22023) are already plain words.
    return {
      error:
        error.code === "22023" && error.message
          ? `${error.message.replace(/[.\s]+$/, "")}.`
          : "The import didn't go through. Please try again.",
    };
  }
  revalidatePath(`/w/${slug}/website`, "layout");
  const filed = (data ?? {}) as { pieces?: unknown; class_extras?: unknown };
  return {
    ok: true,
    pieces: Number(filed.pieces ?? parsed.data.pieces.length),
    classExtras: Number(filed.class_extras ?? parsed.data.class_extras.length),
  };
}
