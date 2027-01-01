"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { parseClock, zonedTimeToUtc } from "@/lib/bookings/slots";
import { deletedNote, trashQuestion, type AssetUse } from "@/lib/social/trash";
import { getEntitlements } from "@/lib/entitlements";
import { loadBrands } from "@/lib/brand/brands";
import { BANNER_TAG, MAX_DESIGN_SLIDES, ownDesign } from "@/lib/brand/slides";
import type { SlideDesign } from "@/lib/design/slide-design";
import { draftCaption } from "@/lib/social/caption";
import { writingContext } from "@/lib/social/draft-context";
import { productPhotoTags, productSourceRef, shopPhotoAddress } from "@/lib/social/product-photos";
import { LOGO_LIGHT_TAG, LOGO_TAG, pickPhoto, type TaggedAsset } from "@/lib/social/photo-match";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { FIT_PLACES, needsCopy, type FitPlace } from "@/lib/social/fit";
import { imageSize, type ImageSize } from "@/lib/social/image-size";
import { takenAtFrom } from "@/lib/social/taken-at";
import { ASSET_TYPES, MAX_FILES_PER_UPLOAD } from "@/lib/social/asset-limits";
import type { LibraryFiling } from "@/lib/social/import/plan";
import { REVIEW_KEY, reviewError, reviewSettingsSchema } from "@/lib/social/review";
import {
  AUTOPILOT_KEY,
  autopilotFor,
  autopilotSchema,
  parseAutopilot,
  type BrandAutopilot,
} from "@/lib/social/reel/autopilot";
import { soundKey } from "@/lib/social/reel/learn";
import {
  VIDEO_SOURCES,
  VIDEO_SOURCES_KEY,
  sourcesOn,
  videoBrands,
  videoSourcesSchema,
} from "@/lib/social/reel/sources";
import { placeRuleError } from "@/lib/social/networks";
import {
  TIKTOK_PRIVACY,
  tiktokAudited,
  tiktokOptionsSchema,
  type TikTokOptions,
} from "@/lib/social/tiktok-options";
import { publicAssetUrl } from "@/lib/social/worker";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

/** A photo from the workspace's assets that fits what a draft is about, and why it was picked. */
export type SuggestedPhoto = { id: string; url: string; title: string; reason: string };
export type SocialState = {
  error?: string;
  message?: string;
  draft?: string;
  photo?: SuggestedPhoto;
  /** A post saved to get it ready for sending, and its photos as saved. */
  postId?: string;
  assetIds?: string[];
};

const NO_ACCESS = "Social isn't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const CHANNELS = ["facebook", "instagram", "instagram_story"] as const;
/** The places a post can have words of its own for. A Story has no caption. */
const CAPTION_CHANNELS = ["facebook", "instagram"] as const;

const SAVE_ERRORS: Record<string, string> = {
  no_channel: "Pick where this should be posted.",
  empty: "Add a caption or a photo first.",
  instagram_needs_photo: "Instagram posts need a photo.",
  past: "Pick a time in the future.",
  locked: "This post has already gone out, so it can't be changed.",
  too_many_photos: "A post can have up to 10 photos.",
  caption_too_long: "Captions can be up to 2,200 characters.",
  video_alone: "A video goes out on its own. Take the photos off, or post them separately.",
  needs_approval:
    "This workspace approves posts before they go out. Press “Send for review” and an approver will look at it.",
  no_account_for_place:
    "Tick an account for each place it goes (a Page for Facebook, an Instagram account for Instagram).",
  account_not_for_post:
    "One of those accounts isn't this brand's, or isn't in use any more. Pick again.",
  "Brand not found": "Pick one of your brands (not one that's put away).",
  photo_size:
    "One of the photos isn't a size Instagram takes. Open the post and schedule it again so a copy that fits is made.",
  tiktok_needs_privacy: "Choose who can see it on TikTok.",
  tiktok_privacy_not_allowed:
    "TikTok doesn't offer that choice of who can see it for this account. Pick another.",
  tiktok_branded_private:
    "TikTok doesn't allow branded content to be private. Choose who can see it, or untick “Branded content”.",
  options_not_valid: "Those TikTok choices didn't read. Please choose again.",
  in_flight:
    "This post is with a network right now, or we're waiting to hear whether it went. It can't be changed until that's settled.",
  settle_unsure:
    "We never heard back about one of the accounts. Look on that network first, then say whether it's there.",
};

/** A refusal from the database in plain words. */
const refusalWords = (message: string) => {
  const known = Object.keys(SAVE_ERRORS).find((key) => message.includes(key));
  return known ? SAVE_ERRORS[known] : (placeRuleError(message) ?? reviewError(message));
};

type Ctx = Exclude<Awaited<ReturnType<typeof context>>, { error: string }>;

/** Stores uploaded photos in the workspace's folder and returns their ids, in order. */
async function storePhotos(
  ctx: Ctx,
  files: File[],
): Promise<{ ids: string[] } | { error: string }> {
  const photos = files.filter((file) => file.size > 0);
  if (photos.length === 0) return { ids: [] };
  if (photos.length > 20) return { error: "Add up to 20 photos at a time." };
  for (const photo of photos) {
    if (photo.type !== "image/jpeg" && photo.type !== "image/png") {
      return { error: "Photos need to be JPEG or PNG files." };
    }
    if (photo.size > MAX_PHOTO_BYTES) return { error: "Photos can be up to 5 MB each." };
  }
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Photo uploads aren't switched on for this environment yet." };
  }
  const admin = getAdminClient();
  const ids: string[] = [];
  for (const photo of photos) {
    const path = `${ctx.tenant.id}/${randomUUID()}.${photo.type === "image/png" ? "png" : "jpg"}`;
    const { error: uploadError } = await admin.storage
      .from("social")
      .upload(path, photo, { contentType: photo.type });
    if (uploadError) {
      console.error(`Photo upload failed: ${uploadError.message}`);
      return { error: "A photo didn't upload. Please try again." };
    }
    const { data, error } = await admin.rpc("register_social_asset", {
      p_tenant_id: ctx.tenant.id,
      p_storage_path: path,
      p_mime_type: photo.type,
      p_bytes: photo.size,
      p_created_by: ctx.user.id,
    });
    if (error) return { error: "A photo didn't upload. Please try again." };
    const bytes = new Uint8Array(await photo.arrayBuffer());
    const size = imageSize(bytes);
    if (size) await keepSize(ctx.tenant.id, data as string, size);
    await keepTakenAt(ctx.tenant, data as string, bytes);
    ids.push(data as string);
  }
  return { ids };
}

/** Keeps the size the server read from a picture's own bytes. Never throws. */
async function keepSize(tenantId: string, assetId: string, size: ImageSize): Promise<void> {
  const { error } = await getAdminClient().rpc("set_social_asset_size", {
    p_tenant_id: tenantId,
    p_asset_id: assetId,
    p_width: size.width,
    p_height: size.height,
  });
  if (error) console.error(`Photo size not kept: ${error.message}`);
}

/**
 * Keeps when a photo was taken, read from its own bytes on the workspace's clock (EXIF; see
 * `taken-at.ts`). Nothing the browser says is used. Never throws: without it the photo is
 * ordered by when it was added.
 */
async function keepTakenAt(
  tenant: { id: string; timezone: string },
  assetId: string,
  bytes: Uint8Array,
): Promise<boolean> {
  const taken = takenAtFrom(bytes, tenant.timezone);
  if (!taken) return false;
  const { error } = await getAdminClient().rpc("set_social_asset_taken_at", {
    p_tenant_id: tenant.id,
    p_asset_id: assetId,
    p_taken_at: taken.toISOString(),
  });
  if (error) console.error(`When a photo was taken wasn't kept: ${error.message}`);
  return !error;
}

/** Reads a stored file back. Null when it can't be read. */
async function readStored(path: string): Promise<Uint8Array | null> {
  const { data } = await getAdminClient().storage.from("social").download(path);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}

/** Reads a stored picture back and measures it from its own bytes. */
async function measureStored(path: string): Promise<ImageSize | null> {
  const bytes = await readStored(path);
  return bytes ? imageSize(bytes) : null;
}

const UUID = /^[0-9a-f-]{36}$/i;
const tagsFrom = (value: string) =>
  value
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12);

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/social`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return {
    user,
    tenant: ctx.tenant,
    role: ctx.role,
    entitlements,
    supabase: await createClient(),
  } as const;
}

/** Saves a post as a draft, schedules it, or sends it now, depending on the button pressed. */
export async function savePost(
  slug: string,
  boundPostId: string | null,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  // A new post is saved once as a draft before its slides are drawn; the press that then
  // schedules it names that draft, so it is scheduled rather than made a second time.
  // (The database checks the post is this workspace's, as for any post id.)
  const namedPost = String(formData.get("post_id") ?? "");
  const postId = boundPostId ?? (UUID.test(namedPost) ? namedPost : null);

  const intent = String(formData.get("intent") ?? "draft");
  const caption = String(formData.get("caption") ?? "").trim();
  if (caption.length > 2200) return { error: "Captions can be up to 2,200 characters." };
  const channels = CHANNELS.filter((channel) => formData.get(`channel_${channel}`) === "on");

  let scheduledFor: string | null = null;
  if (intent === "now") {
    scheduledFor = new Date().toISOString();
  } else if (intent === "schedule") {
    const day = String(formData.get("day") ?? "");
    const minutes = parseClock(String(formData.get("time") ?? ""));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || minutes === null) {
      return { error: "Pick a date and time to schedule it for." };
    }
    const at = zonedTimeToUtc(day, minutes, ctx.tenant.timezone);
    if (!at) return { error: "That time doesn't exist on that day (the clocks change)." };
    scheduledFor = at.toISOString();
  }

  // The photos: the ones picked from the library, in order, then any new uploads.
  const picked = formData
    .getAll("asset")
    .map(String)
    .filter((id) => UUID.test(id));
  const uploaded = await storePhotos(
    ctx,
    formData.getAll("photos").filter((file): file is File => file instanceof File),
  );
  if ("error" in uploaded) return { error: uploaded.error };
  let assetIds = [...new Set([...picked, ...uploaded.ids])];

  // Slides: kept on the post as one design while it is a draft. Their pictures, once drawn,
  // come first and are never picked by hand, so they are put back in front here.
  const slidesChanged = formData.get("slides_changed") === "1";
  let slides: SlideDesign | null = null;
  if (slidesChanged) {
    const raw = String(formData.get("slides") ?? "");
    if (raw) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      slides = ownDesign(parsed, publicAssetUrl(`${ctx.tenant.id}/`));
      if (!slides) return { error: "Those slides couldn't be read. Please try again." };
    }
  }
  let drawnSlides: string[] = [];
  if (postId) {
    const { data: current } = await ctx.supabase
      .from("social_posts")
      .select("slide_asset_ids, slides")
      .eq("tenant_id", ctx.tenant.id)
      .eq("id", postId)
      .maybeSingle();
    const hasSlides = slidesChanged ? slides !== null : current?.slides != null;
    drawnSlides = hasSlides ? ((current?.slide_asset_ids as string[] | null) ?? []) : [];
  }
  assetIds = [...drawnSlides, ...assetIds.filter((id) => !drawnSlides.includes(id))];
  const slideCount = slidesChanged ? (slides?.slides.length ?? 0) : drawnSlides.length;
  if (assetIds.length - drawnSlides.length + slideCount > 10) {
    return { error: "A post can have up to 10 photos, slides included. Take some off first." };
  }
  if (slidesChanged && postId) {
    const { error: slidesError } = await ctx.supabase.rpc("set_social_post_slides", {
      p_tenant_id: ctx.tenant.id,
      p_post_id: postId,
      p_slides: slides,
    });
    if (slidesError) {
      return {
        error: slidesError.message.includes("locked")
          ? "This post is approved, so its slides are fixed. Save it as a draft first to change them."
          : "The slides didn't save. Please try again.",
      };
    }
    if (!slides) assetIds = assetIds.filter((id) => !drawnSlides.includes(id));
  }
  // Instagram's sizes and JPEG rule are checked by the database when the post is scheduled;
  // the composer makes copies that fit before it asks (see `sendingPlan`).

  // A draft keeps the date it's meant for, so it shows in the plan. One sent for review always
  // does: that is the time it is approved for.
  let plannedFor: string | null = null;
  if (intent === "draft" || intent === "review" || intent === "prepare") {
    const day = String(formData.get("day") ?? "");
    const minutes = parseClock(String(formData.get("time") ?? ""));
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      minutes !== null &&
      (intent !== "draft" || formData.get("keep_date") === "on")
    ) {
      plannedFor = zonedTimeToUtc(day, minutes, ctx.tenant.timezone)?.toISOString() ?? null;
    }
  }
  const project = String(formData.get("project") ?? "");
  const brandField = String(formData.get("brand_id") ?? "");
  const brandId = UUID.test(brandField) ? brandField : null;
  // Which accounts it goes to, and so which places: Facebook for a Page, the feed
  // and/or a Story for an Instagram account. Each account's own words, where they differ.
  let targets: {
    accountIds: string[];
    channels: string[];
    captions: Record<string, string>;
    options: Record<string, TikTokOptions>;
  } | null = null;
  if (formData.get("accounts_shown") === "1") {
    const accountIds = [
      ...new Set(
        formData
          .getAll("account")
          .map(String)
          .filter((id) => UUID.test(id)),
      ),
    ];
    const { data: accountRows } = accountIds.length
      ? await ctx.supabase
          .from("social_accounts")
          .select("id, network")
          .eq("tenant_id", ctx.tenant.id)
          .in("id", accountIds)
      : { data: [] };
    const found = (accountRows ?? []) as { id: string; network: string }[];
    const networks = new Set(found.map((a) => a.network));
    // TikTok's choices, for each TikTok account ticked (checked again by the database).
    const options: Record<string, TikTokOptions> = {};
    for (const account of found.filter((a) => a.network === "tiktok")) {
      const flag = (name: string) => formData.get(`tt_${name}_${account.id}`) === "on";
      const privacy = String(formData.get(`tt_privacy_${account.id}`) ?? "");
      const parsed = tiktokOptionsSchema.safeParse({
        privacy_level: privacy || null,
        allow_comment: flag("comment"),
        allow_duet: flag("duet"),
        allow_stitch: flag("stitch"),
        brand_organic: flag("disclose") && flag("brand_organic"),
        brand_content: flag("disclose") && flag("brand_content"),
      });
      if (!parsed.success) return { error: SAVE_ERRORS.options_not_valid };
      if (flag("disclose") && !parsed.data.brand_organic && !parsed.data.brand_content) {
        return {
          error:
            "You said the TikTok video promotes something: tick whether it's your own brand, branded content, or both.",
        };
      }
      options[account.id] = parsed.data;
    }
    const feed = formData.get("channel_instagram") === "on";
    const story = formData.get("channel_instagram_story") === "on";
    if (networks.has("instagram") && !feed && !story) {
      return { error: "Choose how it goes on Instagram: as a post, a Story, or both." };
    }
    targets = {
      accountIds,
      channels: [
        ...(networks.has("facebook") ? ["facebook"] : []),
        ...(networks.has("instagram") && feed ? ["instagram"] : []),
        ...(networks.has("instagram") && story ? ["instagram_story"] : []),
        ...(networks.has("tiktok") ? ["tiktok"] : []),
        ...(networks.has("linkedin") ? ["linkedin"] : []),
      ],
      options,
      captions: Object.fromEntries(
        accountIds.map((id) => [
          id,
          formData.get(`own_${id}`) === "on"
            ? String(formData.get(`caption_${id}`) ?? "").trim()
            : "",
        ]),
      ),
    };
  }
  const { data: savedId, error } = targets
    ? await ctx.supabase.rpc("save_social_post_with_options", {
        p_tenant_id: ctx.tenant.id,
        p_post_id: postId,
        p_brand_id: brandId,
        p_account_ids: targets.accountIds,
        p_channels: targets.channels,
        p_caption: caption,
        p_asset_ids: assetIds,
        p_scheduled_for: scheduledFor,
        p_captions: targets.captions,
        p_project_id: UUID.test(project) ? project : null,
        p_topic: String(formData.get("topic") ?? "").slice(0, 40) || null,
        p_ai_draft: String(formData.get("ai_draft") ?? "").slice(0, 2200) || null,
        p_planned_for: plannedFor,
        p_target_options: targets.options,
      })
    : await ctx.supabase.rpc("save_social_post_full", {
        p_tenant_id: ctx.tenant.id,
        p_post_id: postId,
        p_caption: caption,
        p_asset_ids: assetIds,
        p_channels: channels,
        p_scheduled_for: scheduledFor,
        p_captions: Object.fromEntries(
          CAPTION_CHANNELS.map((channel) => [
            channel,
            formData.get(`own_${channel}`) === "on"
              ? String(formData.get(`caption_${channel}`) ?? "").trim()
              : "",
          ]),
        ),
        p_project_id: UUID.test(project) ? project : null,
        p_topic: String(formData.get("topic") ?? "").slice(0, 40) || null,
        p_ai_draft: String(formData.get("ai_draft") ?? "").slice(0, 2200) || null,
        p_planned_for: plannedFor,
      });
  if (error) {
    return { error: refusalWords(error.message) ?? "That didn't save. Please try again." };
  }
  if (slidesChanged && !postId && slides) {
    const { error: slidesError } = await ctx.supabase.rpc("set_social_post_slides", {
      p_tenant_id: ctx.tenant.id,
      p_post_id: savedId as string,
      p_slides: slides,
    });
    if (slidesError) return { error: "The post saved, but its slides didn't. Please try again." };
  }
  if (intent === "prepare") {
    revalidatePath(`/w/${slug}/social`, "layout");
    return { postId: savedId as string, assetIds };
  }
  if (intent === "review") {
    const { error: submitError } = await ctx.supabase.rpc("submit_social_post", {
      p_tenant_id: ctx.tenant.id,
      p_post_id: savedId as string,
    });
    if (submitError) {
      return { error: "It saved as a draft, but didn't go for review. Please try again." };
    }
  }
  revalidatePath(`/w/${slug}/social`, "layout");
  if (formData.get("after") === "review" && intent !== "draft") {
    redirect(`/w/${slug}/social/review?saved=${intent === "review" ? "review" : "approved"}`);
  }
  redirect(`/w/${slug}/social?saved=${intent}`);
}

// ---------------------------------------------------------------------------
// Review: send back with a note, approve several, the setting
// ---------------------------------------------------------------------------

/** An approver sends a post back with a note saying what to change. */
export async function sendBackPost(
  slug: string,
  postId: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const note = String(formData.get("note") ?? "")
    .trim()
    .slice(0, 1000);
  const { error } = await ctx.supabase.rpc("send_back_social_post", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_note: note,
  });
  if (error) return { error: reviewError(error.message) ?? OOPS };
  done(slug);
  redirect(`/w/${slug}/social/review?saved=sent_back`);
}

/** The month review screen's "Send back": the same checked function, staying on the page. */
export async function sendBackInPlace(
  slug: string,
  postId: string,
  note: string,
): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(postId)) return { error: "That post wasn't found." };
  const words = (typeof note === "string" ? note : "").trim().slice(0, 1000);
  if (!words) return { error: "Say what should change, so whoever wrote it knows." };
  const { error } = await ctx.supabase.rpc("send_back_social_post", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_note: words,
  });
  if (error) return { error: reviewError(error.message) ?? OOPS };
  done(slug);
  return {};
}

const CAPTION_ERRORS: Record<string, string> = {
  changed_meanwhile:
    "Someone changed this post after you opened it. Reload the page to see the latest.",
  locked: "This post has gone out (or is going out), so its words can't change here.",
  caption_too_long: "That's longer than Instagram takes (2,200 characters). Please shorten it.",
  bad_caption: "A post with no photo needs some words.",
};

/**
 * The month review screen's in-place edit of a draft's words. Refused when
 * the post changed since it was read (`seen`), so nobody's edit is lost.
 * Hands back the post's new version for the next save.
 */
export async function savePostCaption(
  slug: string,
  postId: string,
  seen: string,
  caption: string,
): Promise<{ error: string } | { updatedAt: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(postId)) return { error: "That post wasn't found." };
  const { data, error } = await ctx.supabase.rpc("set_social_post_caption", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_seen: typeof seen === "string" && seen ? seen : null,
    p_caption: typeof caption === "string" ? caption.slice(0, 5000) : "",
  });
  if (error) {
    const known = Object.keys(CAPTION_ERRORS).find((key) => error.message.includes(key));
    return { error: known ? CAPTION_ERRORS[known] : OOPS };
  }
  done(slug);
  return { updatedAt: data as string };
}

export type ApproveResult = {
  error?: string;
  approved?: number;
  skipped?: { id: string; reason: string }[];
};

/**
 * "Approve all": the ticked posts and/or every post waiting for review in a month, in one
 * checked database function. Each is approved for the time it was pencilled in for; one that
 * can't go out is skipped with the reason, and the rest still go.
 */
export async function approvePosts(
  slug: string,
  ids: string[],
  month: string | null,
): Promise<ApproveResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const posts = (Array.isArray(ids) ? ids : []).filter((id) => UUID.test(id)).slice(0, 200);
  const wantedMonth = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null;
  if (posts.length === 0 && !wantedMonth) return { error: "Tick some posts first." };
  const { data, error } = await ctx.supabase.rpc("approve_social_posts", {
    p_tenant_id: ctx.tenant.id,
    p_post_ids: posts,
    p_month: wantedMonth,
  });
  if (error) return { error: reviewError(error.message) ?? OOPS };
  const result = (data ?? {}) as {
    approved?: string[];
    skipped?: { id: string; reason: string }[];
  };
  done(slug);
  return {
    approved: (result.approved ?? []).length,
    skipped: (result.skipped ?? []).map((skip) => ({
      id: skip.id,
      reason: reviewError(skip.reason) ?? "It couldn't be approved. Open it to see why.",
    })),
  };
}

/** Settings → Social & emails → Post review. Owners and admins only, like every setting. */
export async function saveReviewSettings(
  slug: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!canManage(ctx.role)) return { error: "Only owners and admins can change this." };
  const parsed = reviewSettingsSchema.safeParse({
    version: 1,
    require_approval: formData.get("require_approval") === "on",
    approvers: [
      ...new Set(
        ["owner", ...formData.getAll("approvers").map(String)].filter(
          (role) => role === "owner" || role === "admin" || role === "member",
        ),
      ),
    ],
  });
  if (!parsed.success) return { error: OOPS };
  if (!(await saveSocialConfig(ctx, REVIEW_KEY, parsed.data))) return { error: OOPS };
  done(slug);
  revalidatePath(`/w/${slug}/settings`, "layout");
  return { message: "Saved." };
}

/** Settings → Social & emails → Videos from apps. Owners and admins only. */
export async function saveVideoSources(
  slug: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!canManage(ctx.role)) return { error: "Only owners and admins can change this." };
  const ticked = formData.getAll("sources").map(String);
  const sources = VIDEO_SOURCES.map((s) => s.id).filter((id) => ticked.includes(id));
  let brands: string[] = [];
  // Only a workspace with several brands is asked. Every one ticked is kept as "every brand".
  const live = (await loadBrands(ctx.supabase, ctx.tenant.id)).filter((b) => !b.archived_at);
  if (formData.has("brands_asked")) {
    const chosen = formData.getAll("brands").map(String);
    brands = live.map((b) => b.id).filter((id) => chosen.includes(id));
    if (sources.length > 0 && brands.length === 0) {
      return { error: "Pick at least one brand these apps are for." };
    }
    if (brands.length === live.length) brands = [];
  }
  const parsed = videoSourcesSchema.safeParse({ version: 1, sources, brands });
  if (!parsed.success) return { error: OOPS };
  if (!(await saveSocialConfig(ctx, VIDEO_SOURCES_KEY, parsed.data))) return { error: OOPS };
  done(slug);
  revalidatePath(`/w/${slug}/settings`, "layout");
  return { message: "Saved." };
}

/**
 * The sounds pinned or banned: fields named "sound:<app>/<sound>". An app that
 * wasn't on the form keeps what was saved.
 */
function soundChoices(formData: FormData, before: BrandAutopilot) {
  const offered = VIDEO_SOURCES.flatMap((s) => s.presets.map((p) => soundKey(s.id, p.id)));
  const said = (choice: "often" | "never") =>
    offered.filter((key) => {
      const now = formData.get(`sound:${key}`);
      return now === null ? before[choice].includes(key) : now === choice;
    });
  return { often: said("often"), never: said("never") };
}

/** Whether every sound of an app is banned. */
const silenced = (id: string, never: string[]) =>
  VIDEO_SOURCES.find((s) => s.id === id)?.presets.every((p) =>
    never.includes(soundKey(id, p.id)),
  ) ?? true;

/**
 * One brand's autopilot, on "Ask me first" (docs/social-autopilot.md, step 4).
 * An owner only, which the database holds as well.
 */
export async function saveAutopilot(
  slug: string,
  brandId: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (ctx.role !== "owner") return { error: "Only an owner can change this." };
  const { data: saved, error: readError } = await ctx.supabase
    .from("configs")
    .select("key, body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", SOCIAL_MODULE)
    .in("key", [AUTOPILOT_KEY, VIDEO_SOURCES_KEY]);
  if (readError) return { error: OOPS };
  const body = (key: string) => saved?.find((row) => row.key === key)?.body;
  const brands = await loadBrands(ctx.supabase, ctx.tenant.id);
  if (!brands.some((b) => b.id === brandId && !b.archived_at)) {
    return { error: "That brand isn't here any more." };
  }
  if (!videoBrands(body(VIDEO_SOURCES_KEY), brands).some((b) => b.id === brandId)) {
    return { error: "Those apps aren't set up for that brand." };
  }
  const settings = parseAutopilot(body(AUTOPILOT_KEY));
  const ticked = formData.getAll("sources").map(String);
  const entry = {
    brand_id: brandId,
    on: formData.get("on") === "on",
    days: formData.getAll("days").map(Number),
    time: String(formData.get("time") ?? "").slice(0, 5),
    sources: sourcesOn(body(VIDEO_SOURCES_KEY))
      .map((s) => s.id)
      .filter((id) => ticked.includes(id)),
    length: formData.get("length") === "30" ? 30 : 15,
    learn: formData.get("learn") === "on",
    ...soundChoices(formData, autopilotFor(settings, brandId)),
    mode: formData.get("mode") === "automatic" ? "automatic" : "ask",
    // Until TikTok approves the app, only "Only you" can go out.
    tiktok_privacy: tiktokAudited()
      ? (TIKTOK_PRIVACY.find((p) => p === formData.get("tiktok_privacy")) ?? "SELF_ONLY")
      : "SELF_ONLY",
    tiktok_brand: formData.get("tiktok_brand") === "on",
  };
  if (
    entry.on &&
    entry.sources.length > 0 &&
    entry.sources.every((id) => silenced(id, entry.never))
  ) {
    return { error: "Leave at least one sound that can be used." };
  }
  if (entry.on && entry.days.length === 0) return { error: "Pick at least one day." };
  if (entry.on && entry.sources.length === 0) return { error: "Pick at least one app." };
  const parsed = autopilotSchema.safeParse({
    version: 1,
    brands: [...settings.brands.filter((b) => b.brand_id !== brandId), entry],
  });
  if (!parsed.success) return { error: "Check the days and the time, then save again." };
  if (!(await saveSocialConfig(ctx, AUTOPILOT_KEY, parsed.data))) return { error: OOPS };
  done(slug);
  revalidatePath(`/w/${slug}/settings`, "layout");
  return {
    message: !entry.on
      ? "Saved."
      : entry.mode === "automatic"
        ? "Saved. Videos that pass their checks will be scheduled by themselves; you can stop any of them before it goes."
        : "Saved. The first one will be started within a few minutes of being due.",
  };
}

/** Tries a post that didn't fully go out again, for the accounts it didn't reach. */
export async function retryPost(
  slug: string,
  postId: string,
  _prev: SocialState,
  _formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("retry_social_post", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
  });
  if (error) {
    return {
      error: refusalWords(error.message) ?? "It couldn't be tried again. Please try again.",
    };
  }
  revalidatePath(`/w/${slug}/social`, "layout");
  redirect(`/w/${slug}/social?saved=schedule`);
}

/** "Stop it": a video the autopilot scheduled goes back to Review before it goes. */
export async function stopAutopilotPost(
  slug: string,
  postId: string,
  _prev: SocialState,
  _formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("stop_social_autopilot_post", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
  });
  if (error) {
    if (/not_approver/.test(error.message)) {
      return { error: "Only people who can approve posts can stop it." };
    }
    if (/not_waiting/.test(error.message)) {
      return { error: "It isn't waiting to go by itself any more." };
    }
    return { error: "It couldn't be stopped. Please try again." };
  }
  revalidatePath(`/w/${slug}/social`, "layout");
  return { message: "Stopped. It's back in Review, waiting for your OK." };
}

/**
 * A person looked on the network after we never heard back about one
 * account: it's there (counts as posted, never sent again) or it isn't (it
 * can be tried again).
 */
export async function settleTarget(
  slug: string,
  postId: string,
  target: string,
  went: boolean,
  _prev: SocialState,
  _formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!UUID.test(postId) || target.length > 200) return { error: OOPS };
  const { error } = await ctx.supabase.rpc("settle_social_target", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_target: target,
    p_went: went,
  });
  if (error) {
    return {
      error: error.message.includes("nothing_to_settle")
        ? "That's already settled. Refresh the page to see where it is."
        : OOPS,
    };
  }
  revalidatePath(`/w/${slug}/social`, "layout");
  return {
    message: went
      ? "Marked as posted. It won't be sent again."
      : "Noted. Press “Try the rest again” to send it.",
  };
}

export async function deletePost(
  slug: string,
  postId: string,
  _prev: SocialState,
  _formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("delete_social_post", { p_post_id: postId });
  if (error) return { error: SAVE_ERRORS.locked };
  revalidatePath(`/w/${slug}/social`, "layout");
  redirect(`/w/${slug}/social?saved=deleted`);
}

type PhotoRow = TaggedAsset & { storagePath: string };

/** The workspace's photos with their names and tags, newest first, for matching to a draft. */
async function taggedPhotos(ctx: Ctx): Promise<PhotoRow[]> {
  const { data } = await ctx.supabase
    .from("social_assets")
    .select("id, storage_path, title, tags, mime_type")
    .eq("tenant_id", ctx.tenant.id)
    .eq("hidden", false)
    .like("mime_type", "image/%")
    .order("created_at", { ascending: false })
    .limit(500);
  return (data ?? []).map((row) => ({
    id: row.id as string,
    storagePath: row.storage_path as string,
    title: (row.title as string) ?? "",
    tags: (row.tags as string[] | null) ?? [],
    mimeType: row.mime_type as string,
  }));
}

/** Asks Claude for a caption. It lands in the caption box; a person decides what gets posted. */
export async function draftPostCaption(
  slug: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.SUPABASE_SECRET_KEY) {
    return { error: "Drafting isn't switched on for this environment yet." };
  }
  const brief = String(formData.get("brief") ?? "")
    .trim()
    .slice(0, 1000);
  if (brief.length < 3) return { error: "Say in a few words what the post is about." };

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const wanted = String(formData.get("brand_id") ?? "");
  const [{ data: usage }, writing, photos] = await Promise.all([
    ctx.supabase
      .from("usage_events")
      .select("quantity")
      .eq("tenant_id", ctx.tenant.id)
      .eq("type", "ai_tokens")
      .gte("occurred_at", monthStart.toISOString()),
    // The brand's own name, voice and earlier captions: never another brand's.
    writingContext(ctx.supabase, ctx.tenant, UUID.test(wanted) ? wanted : null, null),
    taggedPhotos(ctx),
  ]);
  const used = (usage ?? []).reduce((sum, row) => sum + Number(row.quantity), 0);
  if (used >= ctx.entitlements.limit("ai_credits")) {
    return {
      error:
        "You've used this month's AI allowance. It resets next month, or you can upgrade your plan for more.",
    };
  }
  // A photo is suggested from the tags alone: the brief and the post's topic against the
  // workspace's own tags and names. Claude isn't asked, and nothing is looked up anywhere.
  const { plan, voice } = writing;
  const topic = plan.topics.find((t) => t.id === String(formData.get("topic") ?? ""));
  const match = pickPhoto(photos, `${brief} ${topic ? `${topic.name} ${topic.about}` : ""}`);
  const photo: SuggestedPhoto | undefined = match
    ? {
        id: match.asset.id,
        url: publicAssetUrl(match.asset.storagePath),
        title: match.asset.title,
        reason: match.reason,
      }
    : undefined;

  try {
    const draft = await draftCaption({
      workspaceName: voice.business,
      brief,
      channels: CAPTION_CHANNELS.filter((c) => formData.get(`channel_${c}`) === "on").map((c) =>
        c === "facebook" ? "Facebook" : "Instagram",
      ),
      recent: voice.recent,
      styleNotes: voice.houseStyle,
      opening: voice.opening,
      brand: voice.brand,
      learned: voice.learned,
      lessons: voice.lessons,
    });
    // Metered whether or not a draft came back: the tokens were spent.
    const { error: usageError } = await getAdminClient().rpc("record_usage", {
      p_tenant_id: ctx.tenant.id,
      p_type: "ai_tokens",
      p_quantity: draft.tokens,
    });
    if (usageError) console.error(`Could not record AI usage: ${usageError.message}`);
    if (!draft.ok) return { error: "Claude couldn't draft this one. You can write it yourself." };
    return { draft: draft.text, photo };
  } catch (err) {
    console.error("Caption draft failed", err instanceof Error ? err.message : err);
    return { error: "Drafting didn't work just now. Please try again." };
  }
}

const done = (slug: string) => revalidatePath(`/w/${slug}/social`, "layout");
const OOPS = "That didn't save. Please try again.";

/** Adds photos to the library, optionally straight into a project with tags. */
export async function uploadPhotos(
  slug: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const stored = await storePhotos(
    ctx,
    formData.getAll("photos").filter((file): file is File => file instanceof File),
  );
  if ("error" in stored) return { error: stored.error };
  if (stored.ids.length === 0) return { error: "Choose some photos first." };
  const project = String(formData.get("project") ?? "");
  const tags = tagsFrom(String(formData.get("tags") ?? ""));
  if (UUID.test(project) || tags.length > 0) {
    await ctx.supabase.rpc("file_social_assets", {
      p_tenant_id: ctx.tenant.id,
      p_asset_ids: stored.ids,
      p_project_id: UUID.test(project) ? project : null,
      p_add_tags: tags,
    });
  }
  done(slug);
  return { message: `${stored.ids.length} photo${stored.ids.length === 1 ? "" : "s"} added.` };
}

/**
 * Files what was just shared from a phone: kept in Assets as it is, or put
 * under a project (one already here, or a new one named on the spot).
 */
export async function fileSharedFiles(
  slug: string,
  ids: string[],
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const assets = ids.filter((id) => UUID.test(id)).slice(0, 20);
  const where = String(formData.get("where") ?? "");
  if (assets.length === 0 || where === "assets") {
    redirect(`/w/${slug}/social/library?tag=shared`);
  }
  let projectId = String(formData.get("project") ?? "");
  if (where === "new") {
    const name = String(formData.get("name") ?? "").trim();
    if (!name || name.length > 80)
      return { error: "Give the project a name (up to 80 characters)." };
    const { data, error } = await ctx.supabase.rpc("save_social_project", {
      p_tenant_id: ctx.tenant.id,
      p_project_id: null,
      p_name: name,
      p_note: "",
      p_topic: "",
    });
    if (error || !data) return { error: OOPS };
    projectId = data as string;
  } else if (where !== "project" || !UUID.test(projectId)) {
    return { error: "Pick a project first." };
  }
  const { error } = await ctx.supabase.rpc("file_social_assets", {
    p_tenant_id: ctx.tenant.id,
    p_asset_ids: assets,
    p_project_id: projectId,
    p_add_tags: [],
  });
  if (error) return { error: OOPS };
  done(slug);
  redirect(`/w/${slug}/social/projects/${projectId}`);
}

export async function updatePhoto(
  slug: string,
  assetId: string,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const project = String(formData.get("project") ?? "");
  const { error } = await ctx.supabase.rpc("update_social_asset", {
    p_asset_id: assetId,
    p_title: String(formData.get("title") ?? "").slice(0, 120),
    p_tags: tagsFrom(String(formData.get("tags") ?? "")),
    p_project_id: UUID.test(project) ? project : null,
    p_hidden: formData.get("hidden") === "on",
  });
  if (error) return { error: OOPS };
  done(slug);
  return { message: "Saved." };
}

export async function saveProject(
  slug: string,
  projectId: string | null,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const name = String(formData.get("name") ?? "").trim();
  if (!name || name.length > 80) return { error: "Give the project a name (up to 80 characters)." };
  const { data, error } = await ctx.supabase.rpc("save_social_project", {
    p_tenant_id: ctx.tenant.id,
    p_project_id: projectId,
    p_name: name,
    p_note: String(formData.get("note") ?? "").slice(0, 2000),
    p_topic: String(formData.get("topic") ?? "").slice(0, 40),
    p_archived: formData.get("archived") === "on",
  });
  if (error) return { error: OOPS };
  done(slug);
  if (!projectId) redirect(`/w/${slug}/social/projects/${data as string}`);
  return { message: "Saved." };
}

async function saveSocialConfig(ctx: Ctx, key: string, body: object): Promise<boolean> {
  const { error } = await ctx.supabase.rpc("save_config", {
    p_tenant_id: ctx.tenant.id,
    p_module: SOCIAL_MODULE,
    p_key: key,
    p_body: body,
  });
  return !error;
}

// ---------------------------------------------------------------------------
// Assets: photos and videos, in folders
// ---------------------------------------------------------------------------

export type UploadTicket = { path: string; token: string };

/**
 * Hands the browser a one-time link for each file, so it can send them
 * straight to storage. Nothing is in the library until `finishUpload` has
 * looked at what actually arrived.
 */
export async function startUpload(
  slug: string,
  files: { type: string; size: number }[],
): Promise<{ tickets: UploadTicket[] } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  if (files.length === 0) return { error: "Choose some files first." };
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return { error: `Add up to ${MAX_FILES_PER_UPLOAD} files at a time.` };
  }
  for (const file of files) {
    const kind = ASSET_TYPES[file.type];
    if (!kind) return { error: "Photos need to be JPEG or PNG, and videos MP4 or MOV." };
    if (!(file.size > 0) || file.size > kind.max) {
      return {
        error: file.type.startsWith("video/")
          ? "Videos can be up to 50 MB each."
          : "Photos can be up to 8 MB each.",
      };
    }
  }
  const admin = getAdminClient();
  const tickets: UploadTicket[] = [];
  for (const file of files) {
    const path = `${ctx.tenant.id}/${randomUUID()}.${ASSET_TYPES[file.type].ext}`;
    const { data, error } = await admin.storage.from("social").createSignedUploadUrl(path);
    if (error || !data) {
      console.error(`Upload link failed: ${error?.message ?? "no data"}`);
      return { error: "We couldn't start the upload. Please try again." };
    }
    tickets.push({ path, token: data.token });
  }
  return { tickets };
}

/**
 * Checks each file the browser says it uploaded (it must be in this workspace's folder, and
 * really be the type and size allowed) and registers the ones that pass. Nothing from the
 * browser is trusted: the type and size are read back from storage.
 */
/**
 * Reads back what the browser says it uploaded: it must really be one of the kinds the library
 * takes, under that kind's size, with the path's ending matching, and a picture must say it is
 * one in its own first bytes (measured while we look). A file that fails is removed. Nothing
 * the browser says about the file is used.
 */
async function checkArrived(
  path: string,
  only: "any" | "pictures" = "any",
): Promise<{
  type: string;
  size: number;
  stored: Uint8Array | null;
  measured: ImageSize | null;
} | null> {
  const bucket = getAdminClient().storage.from("social");
  const { data: info } = await bucket.info(path);
  const type = info?.contentType ?? "";
  const size = info?.size ?? 0;
  const kind = ASSET_TYPES[type];
  if (
    !kind ||
    !(size > 0) ||
    size > kind.max ||
    !path.endsWith(`.${kind.ext}`) ||
    (only === "pictures" && !type.startsWith("image/"))
  ) {
    if (info) await bucket.remove([path]);
    return null;
  }
  const stored = type.startsWith("image/") ? await readStored(path) : null;
  const measured = stored ? imageSize(stored) : null;
  if (type.startsWith("image/") && measured?.type !== type) {
    await bucket.remove([path]);
    return null;
  }
  return { type, size, stored, measured };
}

async function registerUploads(
  ctx: Ctx,
  items: { path: string; title: string }[],
  folderId: string | null,
  only: "any" | "pictures" = "any",
): Promise<{ id: string; path: string; width?: number; height?: number }[]> {
  const admin = getAdminClient();
  const mine = new RegExp(`^${ctx.tenant.id}/[0-9a-f-]{36}\\.(jpg|png|mp4|mov)$`);
  const filed: { id: string; path: string; width?: number; height?: number }[] = [];
  for (const item of items.slice(0, MAX_FILES_PER_UPLOAD)) {
    if (typeof item?.path !== "string" || !mine.test(item.path)) continue;
    const arrived = await checkArrived(item.path, only);
    if (!arrived) continue;
    const { type, size, stored, measured } = arrived;
    const { data, error } = await admin.rpc("register_social_asset", {
      p_tenant_id: ctx.tenant.id,
      p_storage_path: item.path,
      p_mime_type: type,
      p_bytes: size,
      p_created_by: ctx.user.id,
      p_folder_id: folderId && UUID.test(folderId) ? folderId : null,
      p_title: String(item.title ?? "").slice(0, 120),
    });
    if (!error && data) {
      if (measured) await keepSize(ctx.tenant.id, data as string, measured);
      if (stored) await keepTakenAt(ctx.tenant, data as string, stored);
      filed.push({
        id: data as string,
        path: item.path,
        width: measured?.width,
        height: measured?.height,
      });
    }
  }
  return filed;
}

/** Files what the browser uploaded, after checking each file really is what it should be. */
export async function finishUpload(
  slug: string,
  items: { path: string; title: string }[],
  folderId: string | null,
  tagsText: string,
): Promise<{ added: number; filed: { path: string; url: string }[] } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  const registered = await registerUploads(ctx, items, folderId);
  const ids = registered.map((file) => file.id);
  if (ids.length === 0) return { error: "Those files didn't arrive. Please try again." };
  const tags = tagsFrom(tagsText);
  if (tags.length > 0) {
    await ctx.supabase.rpc("sort_social_assets", {
      p_tenant_id: ctx.tenant.id,
      p_asset_ids: ids,
      p_move: false,
      p_folder_id: null,
      p_add_tags: tags,
      p_hidden: null,
    });
  }
  done(slug);
  return {
    added: ids.length,
    filed: registered.map((file) => ({ path: file.path, url: publicAssetUrl(file.path) })),
  };
}

// ---------------------------------------------------------------------------
// Bringing a library across from another app (Settings → Social & emails)
// ---------------------------------------------------------------------------

export type LibraryUploadItem = {
  /** The file's id in the app it came from. */
  sourceId: string;
  /** Where the browser uploaded it (from `startUpload`); null for a file that already arrived. */
  path: string | null;
  title: string;
  filing: LibraryFiling;
};
export type LibraryUploadResult = {
  sourceId: string;
  outcome: "added" | "already" | "refused" | "not_filed";
  taken?: "photo" | "list" | "none";
};

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = new Set(["process", "finished", "artwork"]);

/**
 * One batch of a library import, after the browser fetched each file from its address and sent
 * it to storage with a link from `startUpload`. Owners and admins only. Each file is checked as
 * any upload is (`checkArrived`), kept under its old id so it is never brought twice, and only
 * then filed (tags, folder, project, role, and the list's taken time where the photo's own
 * bytes didn't say) by `file_social_library` under the batch's request key, so a repeated
 * press files nothing twice. The server fetches nothing.
 */
export async function finishLibraryUpload(
  slug: string,
  requestKey: string,
  items: LibraryUploadItem[],
): Promise<{ results: LibraryUploadResult[]; repeated: boolean } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!canManage(ctx.role)) return { error: "Only owners and admins can bring a library in." };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  if (!KEY.test(requestKey) || !Array.isArray(items) || items.length === 0) {
    return { error: "That didn't work. Please try again." };
  }
  const admin = getAdminClient();
  const mine = new RegExp(`^${ctx.tenant.id}/[0-9a-f-]{36}\\.(jpg|png|mp4|mov)$`);
  const results = new Map<string, LibraryUploadResult>();
  const toFile: Record<string, unknown>[] = [];
  const already = new Set<string>();
  for (const item of items.slice(0, MAX_FILES_PER_UPLOAD)) {
    const sourceId = String(item?.sourceId ?? "").trim();
    if (!sourceId || sourceId.length > 100 || results.has(sourceId)) continue;
    if (item.path !== null) {
      if (typeof item.path !== "string" || !mine.test(item.path)) {
        results.set(sourceId, { sourceId, outcome: "refused" });
        continue;
      }
      const arrived = await checkArrived(item.path);
      if (!arrived) {
        results.set(sourceId, { sourceId, outcome: "refused" });
        continue;
      }
      const { data, error } = await admin.rpc("register_imported_social_asset", {
        p_tenant_id: ctx.tenant.id,
        p_storage_path: item.path,
        p_mime_type: arrived.type,
        p_bytes: arrived.size,
        p_created_by: ctx.user.id,
        p_title: String(item.title ?? "").slice(0, 120),
        p_source_id: sourceId,
      });
      if (error) {
        await admin.storage.from("social").remove([item.path]);
        results.set(sourceId, { sourceId, outcome: "refused" });
        continue;
      }
      if (!data) {
        // Already in the library from an earlier run: this copy isn't needed. It may still be
        // waiting to be filed (that run stopped between the steps), so it's offered for filing.
        await admin.storage.from("social").remove([item.path]);
        already.add(sourceId);
      } else {
        if (arrived.measured) await keepSize(ctx.tenant.id, data as string, arrived.measured);
        if (arrived.stored) await keepTakenAt(ctx.tenant, data as string, arrived.stored);
      }
    }
    const filing = item.filing ?? ({} as LibraryFiling);
    const project = filing.project;
    toFile.push({
      source_id: sourceId,
      tags: Array.isArray(filing.tags) ? filing.tags.map(String).slice(0, 30) : [],
      folder: typeof filing.folder === "string" ? filing.folder.slice(0, 60) : null,
      role: typeof filing.role === "string" && ROLES.has(filing.role) ? filing.role : null,
      taken_at: typeof filing.takenAt === "string" ? filing.takenAt.slice(0, 40) : null,
      project:
        project && typeof project.name === "string"
          ? {
              source_id: typeof project.sourceId === "string" ? project.sourceId : null,
              name: project.name.slice(0, 80),
              note: String(project.note ?? "").slice(0, 2000),
              topic: String(project.topic ?? "").slice(0, 40),
              archived: project.archived === true,
            }
          : null,
    });
    results.set(sourceId, { sourceId, outcome: already.has(sourceId) ? "already" : "not_filed" });
  }
  let repeated = false;
  if (toFile.length > 0) {
    const { data, error } = await ctx.supabase.rpc("file_social_library", {
      p_tenant_id: ctx.tenant.id,
      p_request_key: requestKey,
      p_files: toFile,
    });
    if (error) {
      console.error(`Library filing failed: ${error.message}`);
    } else {
      const counts = data as {
        repeated?: boolean;
        results?: { source_id: string; taken: "photo" | "list" | "none" }[];
      };
      repeated = counts.repeated === true;
      for (const row of counts.results ?? []) {
        const outcome = results.get(row.source_id)?.outcome;
        if (outcome === "not_filed" || outcome === "already") {
          results.set(row.source_id, {
            sourceId: row.source_id,
            outcome: "added",
            taken: row.taken,
          });
        }
      }
    }
  }
  done(slug);
  revalidatePath(`/w/${slug}/settings`, "layout");
  return { results: [...results.values()], repeated };
}

// ---------------------------------------------------------------------------
// Designed pictures: made in the designer, kept as assets with their design
// ---------------------------------------------------------------------------

export type DesignPhoto = { id: string; url: string; title: string; tags: string[] };
export type DesignedPicture = { id: string; url: string; title: string };

/** The workspace's photos, for choosing one inside a design. Videos and put-away files are left out. */
export async function listDesignPhotos(slug: string): Promise<DesignPhoto[]> {
  const ctx = await context(slug);
  if ("error" in ctx) return [];
  return (await taggedPhotos(ctx)).map((photo) => ({
    id: photo.id,
    url: publicAssetUrl(photo.storagePath),
    title: photo.title,
    tags: photo.tags,
  }));
}

/** The design a picture was made from, to open it again. */
export async function loadAssetDesign(
  slug: string,
  assetId: string,
): Promise<{ design: SlideDesign; title: string } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const missing = { error: "This picture's design couldn't be found." };
  if (!UUID.test(assetId)) return missing;
  const { data } = await ctx.supabase
    .from("social_assets")
    .select("title, design")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", assetId)
    .maybeSingle();
  const design = ownDesign(data?.design, publicAssetUrl(`${ctx.tenant.id}/`), 1);
  return design ? { design, title: (data?.title as string) ?? "" } : missing;
}

/**
 * Keeps pictures drawn in the designer. The browser has already sent each one to storage with a
 * link from `startUpload`; here each is checked like any upload, registered as an asset, and
 * given its design (one picture each) so it can be opened and changed later. The design is
 * tidied first, and may only picture this workspace's own photos.
 *
 * With `replaces`, the one picture is a new version of that asset: it takes the old one's name,
 * tags, folder and project, and the old one is put away unless a post that has gone out used it.
 */
export async function saveDesignedPictures(
  slug: string,
  items: { path: string; title: string; design: unknown }[],
  options: { banner?: boolean; replaces?: string | null } = {},
): Promise<{ pictures: DesignedPicture[] } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  const wanted = Array.isArray(items) ? items.slice(0, MAX_DESIGN_SLIDES) : [];
  const home = publicAssetUrl(`${ctx.tenant.id}/`);
  const designs = wanted.map((item) => ownDesign(item?.design, home, 1));
  if (wanted.length === 0 || designs.some((design) => !design)) {
    return { error: "That design couldn't be read. Please try again." };
  }

  // The picture being replaced must be one of this workspace's own.
  type Old = {
    id: string;
    title: string;
    tags: string[] | null;
    folder_id: string | null;
    project_id: string | null;
  };
  let old: Old | null = null;
  if (options.replaces) {
    if (wanted.length !== 1 || !UUID.test(options.replaces)) {
      return { error: "That picture couldn't be found." };
    }
    const { data } = await ctx.supabase
      .from("social_assets")
      .select("id, title, tags, folder_id, project_id")
      .eq("tenant_id", ctx.tenant.id)
      .eq("id", options.replaces)
      .like("mime_type", "image/%")
      .maybeSingle();
    if (!data) return { error: "That picture couldn't be found." };
    old = data as Old;
  }

  const named = wanted.map((item) => ({
    path: item.path,
    title: old?.title || String(item.title ?? "").slice(0, 120) || "Designed picture",
  }));
  const filed = await registerUploads(ctx, named, old?.folder_id ?? null, "pictures");
  // All or nothing: a post's pictures stay in the order they were designed in.
  const ids = filed.map((file) => file.id);
  const putAway = (assetIds: string[]) =>
    ctx.supabase.rpc("sort_social_assets", {
      p_tenant_id: ctx.tenant.id,
      p_asset_ids: assetIds,
      p_move: false,
      p_folder_id: null,
      p_add_tags: [],
      p_hidden: true,
    });
  const failed = async (error: string) => {
    if (ids.length > 0) await putAway(ids);
    return { error };
  };
  if (filed.length !== wanted.length) {
    return failed("The picture didn't arrive. Check your connection and try again.");
  }
  for (const [index, file] of filed.entries()) {
    const { error } = await ctx.supabase.rpc("set_social_asset_design", {
      p_tenant_id: ctx.tenant.id,
      p_asset_id: file.id,
      p_design: designs[index],
    });
    if (error) {
      console.error(`Design not kept: ${error.message}`);
      return failed("The picture couldn't be saved. Please try again.");
    }
  }
  const carried = (old?.tags ?? []).filter((tag) => tag !== LOGO_TAG && tag !== LOGO_LIGHT_TAG);
  const tags = [...(options.banner ? [BANNER_TAG] : []), ...carried];
  if (old?.project_id) {
    await ctx.supabase.rpc("file_social_assets", {
      p_tenant_id: ctx.tenant.id,
      p_asset_ids: ids,
      p_project_id: old.project_id,
      p_add_tags: tags,
    });
  } else if (tags.length > 0) {
    await ctx.supabase.rpc("sort_social_assets", {
      p_tenant_id: ctx.tenant.id,
      p_asset_ids: ids,
      p_move: false,
      p_folder_id: null,
      p_add_tags: tags,
      p_hidden: null,
    });
  }

  if (old) {
    // A post that has gone out, or is on its way, keeps the picture it was sent with in view.
    const { data: sent } = await ctx.supabase
      .from("social_posts")
      .select("id")
      .eq("tenant_id", ctx.tenant.id)
      .in("status", ["published", "publishing"])
      .or(`asset_id.eq.${old.id},asset_ids.cs.{${old.id}}`)
      .limit(1);
    if ((sent ?? []).length === 0) await putAway([old.id]);
  }
  done(slug);
  return {
    pictures: filed.map((file) => ({
      id: file.id,
      url: publicAssetUrl(file.path),
      title: named.find((item) => item.path === file.path)?.title ?? "",
    })),
  };
}

// ---------------------------------------------------------------------------
// Slides on a post: drawn into pictures by the person approving or scheduling it
// ---------------------------------------------------------------------------

/** A photo that needs a copy sized for a place, drawn in the browser. */
export type FitNeed = { index: number; id: string; url: string };
export type FitPlan = {
  place: FitPlace;
  /** For each photo in order: what the place gets (the photo or its copy), or null for a need. */
  entries: (string | null)[];
  needs: FitNeed[];
};

export type SendingPlan = {
  /** The post's slides, when it has them and they haven't been drawn as they are now. */
  slides: SlideDesign | null;
  key: string | null;
  /** For each Instagram place the post goes to, what its photos need. Empty for none. */
  fits: FitPlan[];
};

type PlanAsset = {
  id: string;
  storage_path: string;
  mime_type: string;
  width: number | null;
  height: number | null;
  fitted_from: string | null;
  fitted_for: string | null;
};

/**
 * What has to be done in the browser before this post can be scheduled: slides to draw, then
 * photos to size for Instagram. Sizes come from what the server read from each file's own
 * bytes (photos from before that are measured now); nothing the browser says is used.
 */
export async function sendingPlan(
  slug: string,
  postId: string,
): Promise<SendingPlan | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(postId)) return { error: "That post couldn't be found." };
  const { data } = await ctx.supabase
    .from("social_posts")
    .select("channels, asset_id, asset_ids, channel_media, slides, slides_key, slides_drawn")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", postId)
    .maybeSingle();
  if (!data) return { error: "That post couldn't be found." };
  if (data.slides != null && data.slides_drawn !== data.slides_key) {
    const slides = ownDesign(data.slides, publicAssetUrl(`${ctx.tenant.id}/`));
    if (!slides) {
      return { error: "This post's slides couldn't be read. Open the slides and save them again." };
    }
    // The photos are sized once the slides are pictures; ask again after drawing them.
    return { slides, key: data.slides_key as string, fits: [] };
  }

  const channels = (data.channels as string[] | null) ?? [];
  const places = FIT_PLACES.filter((place) => channels.includes(place));
  const photos = (
    (data.asset_ids as string[] | null)?.length
      ? (data.asset_ids as string[])
      : data.asset_id
        ? [data.asset_id as string]
        : []
  ) as string[];
  if (places.length === 0 || photos.length === 0) return { slides: null, key: null, fits: [] };
  const media = (data.channel_media ?? {}) as Partial<Record<FitPlace, string[]>>;
  const wanted = [...new Set([...photos, ...places.flatMap((place) => media[place] ?? [])])];
  const { data: rows } = await ctx.supabase
    .from("social_assets")
    .select("id, storage_path, mime_type, width, height, fitted_from, fitted_for")
    .eq("tenant_id", ctx.tenant.id)
    .in("id", wanted);
  const byId = new Map(((rows ?? []) as PlanAsset[]).map((row) => [row.id, row]));
  // A video goes out as it is.
  if (photos.some((id) => byId.get(id)?.mime_type.startsWith("video/"))) {
    return { slides: null, key: null, fits: [] };
  }
  // Photos from before sizes were kept are measured now, from their own bytes.
  for (const id of photos) {
    const row = byId.get(id);
    if (row && row.width == null && process.env.SUPABASE_SECRET_KEY) {
      const measured = await measureStored(row.storage_path);
      if (measured) {
        await keepSize(ctx.tenant.id, id, measured);
        row.width = measured.width;
        row.height = measured.height;
      }
    }
  }
  const fits: FitPlan[] = places.map((place) => {
    const current = media[place]?.length === photos.length ? media[place] : undefined;
    const entries: (string | null)[] = [];
    const needs: FitNeed[] = [];
    photos.forEach((id, index) => {
      const photo = byId.get(id);
      const copy = current ? byId.get(current[index]) : undefined;
      if (copy && copy.fitted_from === id && copy.fitted_for === place) {
        entries.push(copy.id);
      } else if (
        photo &&
        !needsCopy({ width: photo.width, height: photo.height, mimeType: photo.mime_type }, place)
      ) {
        entries.push(id);
      } else if (photo?.width && photo.height) {
        entries.push(null);
        needs.push({ index, id, url: publicAssetUrl(photo.storage_path) });
      } else {
        // Not measurable: the database will refuse it, with its own words.
        entries.push(id);
      }
    });
    return { place, entries, needs };
  });
  return { slides: null, key: null, fits };
}

/**
 * Keeps the copies the browser drew for each place: each is checked like any upload and
 * measured again from its own bytes, marked as that photo's copy (which the database only
 * allows when it fits), and the post told which copy each place gets. The originals are left
 * exactly as they were. Nothing is changed if a copy doesn't arrive or doesn't fit.
 */
export async function saveFits(
  slug: string,
  postId: string,
  made: { place: string; index: number; path: string }[],
): Promise<{ ok: true } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  const plan = await sendingPlan(slug, postId);
  if ("error" in plan) return plan;
  if (plan.slides) return { error: "The slides need drawing first. Please try again." };
  const copies = (Array.isArray(made) ? made : []).slice(0, 20);
  const filed = await registerUploads(
    ctx,
    copies.map((copy) => ({ path: copy.path, title: "Sized copy" })),
    null,
    "pictures",
  );
  const admin = getAdminClient();
  const sized = "We couldn't make a copy of a photo that Instagram takes. Please try again.";
  // Copies that end up unused are put away, out of the library.
  const failed = async (message: string) => {
    if (filed.length) {
      await ctx.supabase.rpc("sort_social_assets", {
        p_tenant_id: ctx.tenant.id,
        p_asset_ids: filed.map((file) => file.id),
        p_move: false,
        p_folder_id: null,
        p_add_tags: ["sized"],
        p_hidden: true,
      });
    }
    return { error: message };
  };
  const fitsBody: Record<string, string[]> = {};
  for (const fit of plan.fits) {
    const entries = [...fit.entries];
    for (const need of fit.needs) {
      const copy = copies.find((c) => c.place === fit.place && c.index === need.index);
      const file = copy && filed.find((f) => f.path === copy.path);
      if (!file) return failed(sized);
      const { error } = await admin.rpc("mark_social_fitted_copy", {
        p_tenant_id: ctx.tenant.id,
        p_copy_id: file.id,
        p_original_id: need.id,
        p_place: fit.place,
      });
      if (error) return failed(sized);
      entries[need.index] = file.id;
    }
    if (entries.some((entry) => !entry)) return failed(sized);
    fitsBody[fit.place] = entries as string[];
  }
  const { error } = await ctx.supabase.rpc("set_social_post_fits", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_fits: fitsBody,
  });
  if (error) return failed(reviewError(error.message) ?? OOPS);
  return { ok: true };
}

/**
 * Puts the pictures drawn from a post's slides on the post. The browser has sent each to
 * storage with a link from `startUpload`; here each is checked like any upload, kept with its
 * own slide's design, put away out of the library (they live on the post), and attached in
 * order for the version of the slides they were drawn from. Nothing is attached if any fails.
 */
export async function attachSlides(
  slug: string,
  postId: string,
  key: string,
  paths: string[],
): Promise<{ ok: true } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  if (!UUID.test(postId) || typeof key !== "string" || !Array.isArray(paths)) {
    return { error: "That post couldn't be found." };
  }
  const plan = await sendingPlan(slug, postId);
  if ("error" in plan) return plan;
  if (!plan.slides || plan.key !== key) {
    return { error: "The slides changed while they were being drawn. Please try again." };
  }
  const wanted = paths.slice(0, MAX_DESIGN_SLIDES);
  const filed = await registerUploads(
    ctx,
    wanted.map((path, index) => ({ path, title: `Slide ${index + 1}` })),
    null,
    "pictures",
  );
  const ids = filed.map((file) => file.id);
  const putAway = () =>
    ids.length
      ? ctx.supabase.rpc("sort_social_assets", {
          p_tenant_id: ctx.tenant.id,
          p_asset_ids: ids,
          p_move: false,
          p_folder_id: null,
          p_add_tags: ["slides"],
          p_hidden: true,
        })
      : Promise.resolve();
  await putAway();
  if (filed.length !== plan.slides.slides.length || filed.length !== wanted.length) {
    return { error: "Some slides didn't arrive. Check your connection and try again." };
  }
  for (const [index, file] of filed.entries()) {
    await ctx.supabase.rpc("set_social_asset_design", {
      p_tenant_id: ctx.tenant.id,
      p_asset_id: file.id,
      p_design: { v: 1, format: plan.slides.format, slides: [plan.slides.slides[index]] },
    });
  }
  const { error } = await ctx.supabase.rpc("attach_social_slide_pictures", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_key: key,
    p_asset_ids: ids,
  });
  if (error) return { error: reviewError(error.message) ?? OOPS };
  done(slug);
  return { ok: true };
}

export async function saveFolder(
  slug: string,
  folderId: string | null,
  _prev: SocialState,
  formData: FormData,
): Promise<SocialState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const name = String(formData.get("name") ?? "").trim();
  if (!name || name.length > 60) return { error: "Give the folder a name (up to 60 characters)." };
  const { error } = await ctx.supabase.rpc("save_social_folder", {
    p_tenant_id: ctx.tenant.id,
    p_folder_id: folderId,
    p_name: name,
  });
  if (error) {
    return {
      error: error.message.includes("too_many_folders")
        ? "That's the most folders a workspace can have."
        : OOPS,
    };
  }
  done(slug);
  return { message: folderId ? "Renamed." : "Folder added." };
}

/** Removes a folder; what was in it stays in the library. */
export async function removeFolder(slug: string, folderId: string): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx || !UUID.test(folderId)) return;
  await ctx.supabase.rpc("remove_social_folder", {
    p_tenant_id: ctx.tenant.id,
    p_folder_id: folderId,
  });
  done(slug);
  redirect(`/w/${slug}/social/library`);
}

/** Moves, tags or puts away several files at once. */
export async function sortAssets(
  slug: string,
  ids: string[],
  change: { moveTo?: string | null; tags?: string; hidden?: boolean },
): Promise<{ error?: string; changed?: number }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const assets = ids.filter((id) => UUID.test(id)).slice(0, 400);
  if (assets.length === 0) return { error: "Pick some files first." };
  const moving = change.moveTo !== undefined;
  const { data, error } = await ctx.supabase.rpc("sort_social_assets", {
    p_tenant_id: ctx.tenant.id,
    p_asset_ids: assets,
    p_move: moving,
    p_folder_id: moving && change.moveTo && UUID.test(change.moveTo) ? change.moveTo : null,
    p_add_tags: tagsFrom(change.tags ?? ""),
    p_hidden: change.hidden ?? null,
  });
  if (error) return { error: OOPS };
  done(slug);
  return { changed: Number(data ?? 0) };
}

// ---------------------------------------------------------------------------
// The Trash
// ---------------------------------------------------------------------------

const pickedAssets = (ids: string[]) => ids.filter((id) => UUID.test(id)).slice(0, 400);

/**
 * Moves files to the Trash. When something still shows one of them it only
 * says so (`ask`), and does it once the person has said yes.
 */
export async function trashAssets(
  slug: string,
  ids: string[],
  sure = false,
): Promise<{ error?: string; ask?: string; changed?: number }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const assets = pickedAssets(ids);
  if (assets.length === 0) return { error: "Pick some files first." };
  const where = { p_tenant_id: ctx.tenant.id, p_asset_ids: assets };
  if (!sure) {
    const [{ data: uses, error }, { data: logos }] = await Promise.all([
      ctx.supabase.rpc("social_asset_uses", where),
      ctx.supabase
        .from("social_assets")
        .select("id")
        .eq("tenant_id", ctx.tenant.id)
        .eq("hidden", false)
        .in("id", assets)
        .overlaps("tags", ["logo", "logo-light"]),
    ]);
    if (error) return { error: OOPS };
    const ask = trashQuestion((uses ?? []) as AssetUse[], (logos ?? []).length);
    if (ask) return { ask };
  }
  const { data, error } = await ctx.supabase.rpc("trash_social_assets", where);
  if (error) return { error: OOPS };
  done(slug);
  return { changed: Number(data ?? 0) };
}

/** Takes files out of the Trash, back into the library and the folder they were in. */
export async function restoreAssets(
  slug: string,
  ids: string[],
): Promise<{ error?: string; changed?: number }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("restore_social_assets", {
    p_tenant_id: ctx.tenant.id,
    p_asset_ids: pickedAssets(ids),
  });
  if (error) return { error: OOPS };
  done(slug);
  return { changed: Number(data ?? 0) };
}

/** Deletes files in the Trash for good (owners and admins); what is still in use is kept. */
export async function deleteAssets(
  slug: string,
  ids: string[],
): Promise<{ error?: string; note?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const assets = pickedAssets(ids);
  if (assets.length === 0) return { error: "Pick some files first." };
  const { data, error } = await ctx.supabase.rpc("delete_social_assets", {
    p_tenant_id: ctx.tenant.id,
    p_asset_ids: assets,
  });
  if (error) {
    return {
      error: error.code === "42501" ? "Only owners and admins can delete files for good." : OOPS,
    };
  }
  done(slug);
  return { note: deletedNote(assets.length, Number(data ?? 0)) };
}

// ---------------------------------------------------------------------------
// Product photos from the shop
// ---------------------------------------------------------------------------

const PHOTOS_PER_RUN = 30;

/**
 * Copies each product's main photo from the shop into Assets, tagged with
 * "product" and the words of its name, so posts and emails can pick it up.
 * A product already brought in is skipped; a few at a time, so it can be
 * pressed again for the rest.
 */
export async function importProductPhotos(
  slug: string,
): Promise<{ added: number; left: number } | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!process.env.SUPABASE_SECRET_KEY) {
    return { error: "Uploads aren't switched on for this environment yet." };
  }
  const { data: items, error } = await ctx.supabase
    .from("stock_items")
    .select("provider, product_external_id, title, image_url")
    .eq("tenant_id", ctx.tenant.id)
    .not("image_url", "is", null)
    .not("product_external_id", "is", null)
    .order("title")
    .limit(1000);
  if (error) return { error: OOPS };
  // One photo per product, however many sizes or colours it comes in.
  const products = new Map<string, { title: string; address: string }>();
  for (const item of items ?? []) {
    const ref = productSourceRef(String(item.provider), String(item.product_external_id));
    const address = shopPhotoAddress(item.image_url as string);
    if (address && !products.has(ref)) products.set(ref, { title: String(item.title), address });
  }
  if (products.size === 0) {
    return {
      error: "Your shop hasn't shared any product photos yet. They arrive with the next sync.",
    };
  }
  const { data: have } = await ctx.supabase
    .from("social_assets")
    .select("source_ref")
    .eq("tenant_id", ctx.tenant.id)
    .not("source_ref", "is", null)
    .limit(1000);
  const already = new Set((have ?? []).map((row) => row.source_ref as string));
  const todo = [...products].filter(([ref]) => !already.has(ref));

  const admin = getAdminClient();
  let added = 0;
  for (const [ref, product] of todo.slice(0, PHOTOS_PER_RUN)) {
    try {
      // `redirect: "error"`: the address was checked, and it must be the one fetched.
      const response = await fetch(product.address, {
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: "image/jpeg,image/png" },
      });
      const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!response.ok || (type !== "image/jpeg" && type !== "image/png")) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) continue;
      const path = `${ctx.tenant.id}/${randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
      const { error: uploadError } = await admin.storage
        .from("social")
        .upload(path, bytes, { contentType: type });
      if (uploadError) continue;
      const { data: id, error: registerError } = await admin.rpc("register_product_photo", {
        p_tenant_id: ctx.tenant.id,
        p_storage_path: path,
        p_mime_type: type,
        p_bytes: bytes.length,
        p_created_by: ctx.user.id,
        p_title: product.title.slice(0, 120),
        p_tags: productPhotoTags(product.title),
        p_source_ref: ref,
      });
      // Already there (someone pressed at the same moment), or it failed: don't keep the copy.
      if (registerError || !id) await admin.storage.from("social").remove([path]);
      else {
        added += 1;
        const measured = imageSize(new Uint8Array(bytes));
        if (measured) await keepSize(ctx.tenant.id, id as string, measured);
      }
    } catch (err) {
      console.error(`Product photo skipped: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }
  done(slug);
  return { added, left: Math.max(0, todo.length - PHOTOS_PER_RUN) };
}
