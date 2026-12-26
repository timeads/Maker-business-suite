"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, type Role, type Tenant } from "@/lib/tenants";
import { callHook } from "@/lib/website/hooks";
import { forgetSiteContentMemo } from "@/lib/website/server";
import {
  CLASS_EXTRA_LIMITS,
  PIECE_LIMITS,
  SITE_TEXT_LIMITS,
  SIZE_LABELS,
  SIZE_MAX,
  YEAR_MAX,
  YEAR_MIN,
  type FieldLimit,
} from "@/lib/website/limits";
import { safeSiteFetch } from "@/lib/website/safe-fetch";
import {
  CLASS_PHOTO_TWICE,
  FOOTER_NOTE_MAX,
  LABEL_KEYS,
  LABEL_MAX,
  MAX_CLASS_PHOTOS,
  SECTION_LIMITS,
  classPhotoTwice,
} from "@/lib/website/sections";
import {
  isLivePreview,
  parseSiteVersion,
  readStatusFacts,
  statusView,
  type SiteVersion,
} from "@/lib/website/status";
import type {
  ClassExtraPatch,
  EditResult,
  HookKind,
  PieceResult,
  PiecePatch,
  PreviewResult,
  PublishResult,
  SiteTextPatch,
  StatusResult,
} from "@/lib/website/types";

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't save. Please try again.";
const HOOK_FAILED: Record<HookKind, string> = {
  publish: "Your site didn't start rebuilding. Try again",
  preview: "Your preview didn't start building. Try again",
};

type Ctx = {
  user: Awaited<ReturnType<typeof requireUser>>;
  tenant: Tenant;
  role: Role;
  supabase: Awaited<ReturnType<typeof createClient>>;
};

/** A member who may open Website and change things, in a workspace that can. */
async function context(slug: string): Promise<Ctx | { error: string }> {
  const user = await requireUser(`/w/${slug}/website`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS };
  // `can()` already answers for this person (tools per person included).
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.website")) return { error: NO_ACCESS };
  if (!entitlements.canWrite) return { error: READ_ONLY };
  return { user, tenant: ctx.tenant, role: ctx.role, supabase: await createClient() };
}

const CLASHED = "Someone else just changed this. Reload the page to see the latest.";
/** The codes our own functions raise their plain words under (the migration's `raise`s). */
const OUR_WORDS = new Set(["22023", "42501", "P0002"]);

/**
 * Our functions refuse in plain words (22023, 42501, P0002); a clash with
 * someone else's change has its own words; anything else is our own short
 * apology, never the database's message. A permission error Postgres raised
 * itself (not one of ours) is an apology too.
 */
function refusal(error: { code?: string; message?: string } | null, fallback = OOPS): string {
  if (!error) return fallback;
  const code = error.code ?? "";
  if (code === "23505") return CLASHED;
  const message = error.message?.trim() ?? "";
  if (OUR_WORDS.has(code) && message !== "" && !/^permission denied\b/i.test(message)) {
    return message;
  }
  console.error(`Website write failed: ${code}`);
  return fallback;
}

/** How soon the same build may be asked for again. */
const REBUILD_COOLDOWN_MS = 20_000;

/** The draft's revision now, after a change. */
async function revisionOf(ctx: Ctx): Promise<number> {
  const { data } = await ctx.supabase
    .from("website_sites")
    .select("draft_revision")
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle();
  const n = Number((data as { draft_revision?: unknown } | null)?.draft_revision ?? 0);
  return Number.isSafeInteger(n) ? n : 0;
}

/**
 * Typing is saved every second or so, so a field's autosave doesn't refresh
 * the page under the person. Changes to which pieces there are, their order,
 * a publish, preview or restore do.
 */
function refresh(slug: string) {
  revalidatePath(`/w/${slug}/website`, "layout");
}

const textField = (limit: FieldLimit, words: string) =>
  z.string().max(limit.max, `${words} can be up to ${limit.max.toLocaleString("en")} characters.`);
const photoId = z.string().uuid("That photo didn't read. Please add it again.").nullable();

const siteTextSchema = z
  .object({
    display_name: textField(SITE_TEXT_LIMITS.display_name, "Your name"),
    tagline: textField(SITE_TEXT_LIMITS.tagline, "The tagline"),
    intro: textField(SITE_TEXT_LIMITS.intro, "The intro"),
    bio: textField(SITE_TEXT_LIMITS.bio, "The bio"),
    about_photo_id: photoId,
    instagram_url: textField(SITE_TEXT_LIMITS.instagram_url, "The Instagram link"),
    contact_email: textField(SITE_TEXT_LIMITS.contact_email, "The email address"),
    cancellation_policy: textField(SITE_TEXT_LIMITS.cancellation_policy, "The cancellation policy"),
    seo_title: textField(SITE_TEXT_LIMITS.seo_title, "The search title"),
    seo_description: textField(SITE_TEXT_LIMITS.seo_description, "The search description"),
    footer_note: textField({ max: FOOTER_NOTE_MAX, hint: FOOTER_NOTE_MAX }, "The footer note"),
    // Sent whole: a key left out, null or blank goes back to the site's own words.
    labels: z
      .strictObject(
        Object.fromEntries(
          LABEL_KEYS.map((key) => [
            key,
            z
              .string()
              .max(
                LABEL_MAX,
                `Each of the words on class pages can be up to ${LABEL_MAX} characters.`,
              )
              .nullish(),
          ]),
        ),
        { error: "That isn't one of the words on class pages." },
      )
      .transform((labels) =>
        Object.fromEntries(
          Object.entries(labels).filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === "string" && entry[1].trim() !== "",
          ),
        ),
      ),
  })
  .partial();

const pieceSchema = z
  .object({
    title: textField(PIECE_LIMITS.title, "A title"),
    photo_id: photoId,
    alt: textField(PIECE_LIMITS.alt, "The description for screen readers"),
    year: z
      .number()
      .int("Use a whole year, like 2026.")
      .min(YEAR_MIN, "Use a whole year, like 2026.")
      .max(YEAR_MAX, "Use a whole year, like 2026.")
      .nullable(),
    size: z
      .number("Use a number for the size.")
      .positive("Use a number above 0 for the size.")
      .lt(SIZE_MAX, "That size looks too big.")
      .nullable(),
    size_label: z.enum(SIZE_LABELS),
    materials: textField(PIECE_LIMITS.materials, "Materials"),
    hero: z.boolean(),
    visible: z.boolean(),
  })
  .partial();

const classExtraSchema = z
  .object({
    photo_id: photoId,
    // "More photos" (§4.7), sent whole in order; the database checks each is the workspace's.
    photos: z
      .array(
        z.strictObject({
          photo_id: z.string().uuid("That photo didn't read. Please add it again."),
          alt: z
            .string()
            .max(
              SECTION_LIMITS.short,
              `A photo's description can be up to ${SECTION_LIMITS.short} characters.`,
            ),
        }),
      )
      .max(MAX_CLASS_PHOTOS, `A class can have up to ${MAX_CLASS_PHOTOS} more photos.`)
      .refine((photos) => !classPhotoTwice(photos), CLASS_PHOTO_TWICE),
    summary: textField(CLASS_EXTRA_LIMITS.summary, "The summary"),
    whats_included: textField(CLASS_EXTRA_LIMITS.whats_included, "What's included"),
    what_to_bring: textField(CLASS_EXTRA_LIMITS.what_to_bring, "What to bring"),
  })
  .partial();

const uuid = z.string().uuid();

/** The first problem in plain words. */
const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? OOPS;

/** Saves the about and site text. Only the keys given change. */
export async function saveSiteText(slug: string, patch: SiteTextPatch): Promise<EditResult> {
  const parsed = siteTextSchema.safeParse(patch ?? {});
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (Object.keys(parsed.data).length > 0) {
    const { error } = await ctx.supabase.rpc("website_save_text", {
      p_tenant_id: ctx.tenant.id,
      p_text: parsed.data,
    });
    if (error) return { error: refusal(error) };
  }
  return { ok: true, revision: await revisionOf(ctx) };
}

/** Changes a piece (only the keys given), or adds one at the end when `id` is null. */
export async function savePiece(
  slug: string,
  id: string | null,
  patch: PiecePatch,
): Promise<PieceResult> {
  if (id !== null && !uuid.safeParse(id).success)
    return { error: "That piece isn't here any more." };
  const parsed = pieceSchema.safeParse(patch ?? {});
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (id !== null && Object.keys(parsed.data).length === 0) {
    return { ok: true, revision: await revisionOf(ctx), id };
  }
  const { data, error } = await ctx.supabase.rpc("website_save_piece", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
    p_piece: parsed.data,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  // A new piece, or a different one at the top, changes more than this box.
  if (id === null || parsed.data.hero !== undefined) refresh(slug);
  return { ok: true, revision: await revisionOf(ctx), id: data };
}

/** A copy of a piece just after it (never the one at the top). */
export async function duplicatePiece(slug: string, id: string): Promise<PieceResult> {
  if (!uuid.safeParse(id).success) return { error: "That piece isn't here any more." };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("website_duplicate_piece", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx), id: data };
}

export async function deletePiece(slug: string, id: string): Promise<EditResult> {
  if (!uuid.safeParse(id).success) return { error: "That piece isn't here any more." };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_delete_piece", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** Puts every piece in this order (it must be all of them). */
export async function orderPieces(slug: string, ids: string[]): Promise<EditResult> {
  const parsed = z.array(uuid).max(5000).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) {
    return {
      error: "The pieces changed while you were moving them. Reload the page and try again.",
    };
  }
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_order_pieces", {
    p_tenant_id: ctx.tenant.id,
    p_ids: parsed.data,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** A class's extra words and photo for the site. Only the keys given change. */
export async function saveClassExtra(
  slug: string,
  serviceId: string,
  patch: ClassExtraPatch,
): Promise<EditResult> {
  if (!uuid.safeParse(serviceId).success) return { error: "That class isn't here any more." };
  const parsed = classExtraSchema.safeParse(patch ?? {});
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (Object.keys(parsed.data).length === 0) return { ok: true, revision: await revisionOf(ctx) };
  const { error } = await ctx.supabase.rpc("website_save_class_extra", {
    p_tenant_id: ctx.tenant.id,
    p_service_id: serviceId,
    p_extra: parsed.data,
  });
  if (error) return { error: refusal(error) };
  return { ok: true, revision: await revisionOf(ctx) };
}

/**
 * Calls the build hook and writes down how it went. Never undoes what came
 * before it: a hook that failed is said so, and the person presses again.
 * No hook saved means nothing to call, which isn't a failure.
 */
async function build(ctx: Ctx, kind: HookKind): Promise<{ failed: boolean }> {
  const hook = await callHook(ctx.tenant.id, kind);
  if (!hook.ok && hook.missing) return { failed: false };
  const { error } = await ctx.supabase.rpc("website_note_hook", {
    p_tenant_id: ctx.tenant.id,
    p_kind: kind,
    p_ok: hook.ok,
    p_error: hook.ok ? null : hook.reason,
  });
  if (error) console.error(`Website hook note failed: ${error.code ?? ""}`);
  return { failed: !hook.ok };
}

/** Publishes the draft as the next version, then asks the site to rebuild. */
export async function publishSite(slug: string): Promise<PublishResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("website_publish", {
    p_tenant_id: ctx.tenant.id,
  });
  const version = Number((data as { version?: unknown } | null)?.version);
  if (error || !Number.isSafeInteger(version)) {
    return { error: refusal(error, "That didn't publish. Please try again.") };
  }
  // The build starts within seconds: it must not be handed this server's
  // half-minute copy of the version before.
  forgetSiteContentMemo(slug);
  const { failed } = await build(ctx, "publish");
  refresh(slug);
  return failed
    ? { ok: true, version, hookFailed: true, message: HOOK_FAILED.publish }
    : { ok: true, version };
}

/**
 * "Try again" after a build hook failed: calls the hook once more and
 * nothing else, so no new version is made and no preview revision moves.
 */
export async function rebuildSite(slug: string, kind: HookKind): Promise<EditResult> {
  if (kind !== "publish" && kind !== "preview") return { error: "That isn't a build we know." };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  // One press at a time per workspace: the same build asked for again within
  // a few seconds of the last call waits.
  const { data: statusRow, error: statusError } = await ctx.supabase.rpc("website_status", {
    p_tenant_id: ctx.tenant.id,
  });
  if (statusError) return { error: refusal(statusError) };
  const facts = readStatusFacts(statusRow);
  const lastAt = facts.last_hook_at ? Date.parse(facts.last_hook_at) : NaN;
  if (
    facts.last_hook_kind === kind &&
    Number.isFinite(lastAt) &&
    Date.now() - lastAt < REBUILD_COOLDOWN_MS
  ) {
    return { error: "Give it a few seconds, then try again." };
  }
  if (kind === "publish") forgetSiteContentMemo(slug);
  const { failed } = await build(ctx, kind);
  refresh(slug);
  if (failed) return { error: HOOK_FAILED[kind] };
  return { ok: true, revision: await revisionOf(ctx) };
}

/**
 * Notes the draft's revision for the preview, then asks the preview to build.
 * When the preview address is a live preview server already showing the
 * current draft (docs/website-v2.md), nothing is noted or built: the bar just
 * opens it.
 */
export async function previewSite(slug: string): Promise<PreviewResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data: statusRow, error: statusError } = await ctx.supabase.rpc("website_status", {
    p_tenant_id: ctx.tenant.id,
  });
  if (statusError) {
    return { error: refusal(statusError, "The preview didn't start. Please try again.") };
  }
  const facts = readStatusFacts(statusRow);
  const url = facts.preview_url;
  if (url && isLivePreview(facts, await versionAt(url))) {
    return { ok: true, revision: facts.draft_revision, url, live: true };
  }
  const { data, error } = await ctx.supabase.rpc("website_request_preview", {
    p_tenant_id: ctx.tenant.id,
  });
  const revision = Number(data);
  if (error || !Number.isSafeInteger(revision)) {
    return { error: refusal(error, "The preview didn't start. Please try again.") };
  }
  const { failed } = await build(ctx, "preview");
  refresh(slug);
  return failed
    ? { ok: true, revision, url, hookFailed: true, message: HOOK_FAILED.preview }
    : { ok: true, revision, url };
}

/** What a build of the site at `address` says it was made from; null when it can't be read. */
async function versionAt(address: string | null): Promise<SiteVersion | null> {
  if (!address) return null;
  const answer = await safeSiteFetch(address, `/site-version.json?t=${Date.now()}`, {
    accept: "application/json",
  });
  if ("error" in answer || !answer.ok || answer.truncated) return null;
  return parseSiteVersion(answer.text);
}

/** The publish bar's status: the site row's facts and what the live and preview sites say. */
export async function siteStatus(slug: string): Promise<StatusResult> {
  const user = await requireUser(`/w/${slug}/website`);
  const tenantCtx = await getTenantContext(slug, user.id);
  if (!tenantCtx) return { error: NO_ACCESS };
  const entitlements = await getEntitlements(tenantCtx.tenant.id);
  // Reading the status is fine on a read-only workspace; only the tool must be open.
  if (!entitlements.can("module.website")) return { error: NO_ACCESS };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("website_status", {
    p_tenant_id: tenantCtx.tenant.id,
  });
  if (error) return { error: refusal(error, "We couldn't check your site just now.") };
  const facts = readStatusFacts(data);
  // Only the two saved addresses are ever asked, through the fenced reader.
  const [live, preview] = await Promise.all([
    versionAt(facts.live_url),
    versionAt(facts.preview_url),
  ]);
  return statusView(facts, live, preview);
}

/** Copies a published version back into the draft. Nothing reaches the site until Publish. */
export async function restoreVersion(slug: string, version: number): Promise<EditResult> {
  if (!Number.isSafeInteger(version) || version < 1) {
    return { error: "That version isn't here any more." };
  }
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_restore", {
    p_tenant_id: ctx.tenant.id,
    p_version: version,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}
