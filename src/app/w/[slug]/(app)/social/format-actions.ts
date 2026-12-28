"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadBrandKit } from "@/lib/brand/brands";
import { toDesignKit } from "@/lib/brand/kit";
import type { SlideDesign } from "@/lib/design/slide-design";
import { getEntitlements } from "@/lib/entitlements";
import {
  ALLOWANCE_USED,
  NO_DRAFTING,
  allowanceLeft,
  draftDeps,
  draftingOn,
  libraryPhotos,
  meter,
  writingContext,
} from "@/lib/social/draft-context";
import { isCopySize, reshapePost, type CopyAsset } from "@/lib/social/reshape";
import { storyFor, storyPayload, type StoryAsset } from "@/lib/social/story";
import { publicAssetUrl } from "@/lib/social/worker";
import { writeDraft } from "@/lib/social/write-draft";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";

/**
 * One post, more formats: "Duplicate" (as it is, or at another size, by rule),
 * "Add a Story" beside a feed post (made by rule
 * from the post, no model) and "Post it again" for a post that did well
 * (the same pictures, fresh words from Claude). All only ever file a draft
 * through a checked database function; nothing here schedules or posts.
 */

export type FormatState = { error?: string };

const NO_ACCESS = "Social isn't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const UUID = /^[0-9a-f-]{36}$/i;

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/social`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return { tenant: ctx.tenant, entitlements, supabase: await createClient() } as const;
}

const STORY_ERRORS: Record<string, string> = {
  not_a_feed_post: "A Story goes beside a Facebook or Instagram post that hasn't failed.",
  slides_not_valid: "That Story couldn't be laid out. Please try again.",
  "Photo not found": "That photo isn't in your library any more.",
  no_photos: "This post has no photo or video for a Story.",
};
const wordsFor = (table: Record<string, string>, message: string) =>
  Object.entries(table).find(([key]) => message.includes(key))?.[1] ??
  "That didn't save. Please try again.";

/** "Add a Story": the Story beside this post, made from it; opens the Story. */
export async function addStory(
  slug: string,
  postId: string,
  _prev: FormatState,
  _formData: FormData,
): Promise<FormatState> {
  if (!UUID.test(postId)) return { error: "That post wasn't found." };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const { data: post } = await ctx.supabase
    .from("social_posts")
    .select("id, caption, asset_id, asset_ids, slide_asset_ids, slides, brand_id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", postId)
    .maybeSingle();
  if (!post) return { error: "That post wasn't found." };

  const ownIds = [
    ...new Set(
      [post.asset_id as string | null, ...((post.asset_ids as string[] | null) ?? [])].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  const [picked, { data: own }, library] = await Promise.all([
    loadBrandKit(ctx.supabase, ctx.tenant.id, (post.brand_id as string | null) ?? null),
    ownIds.length
      ? ctx.supabase
          .from("social_assets")
          .select("id, storage_path, mime_type, hidden, design")
          .eq("tenant_id", ctx.tenant.id)
          .in("id", ownIds)
      : Promise.resolve({ data: [] }),
    post.slides ? libraryPhotos(ctx.supabase, ctx.tenant.id) : Promise.resolve([]),
  ]);
  const mine = (own ?? []) as StoryAsset[];
  const assets: StoryAsset[] = [
    ...mine,
    ...library
      .filter((asset) => !mine.some((each) => each.id === asset.id))
      .map(({ id, storage_path, mime_type }) => ({ id, storage_path, mime_type })),
  ];
  const story = storyFor(
    {
      caption: (post.caption as string | null) ?? "",
      asset_ids: ownIds,
      slide_asset_ids: (post.slide_asset_ids as string[] | null) ?? [],
      slides: (post.slides as SlideDesign | null) ?? null,
    },
    {
      kit: picked.kit ? toDesignKit(picked.kit) : null,
      assets,
      assetUrl: publicAssetUrl,
      home: publicAssetUrl(`${ctx.tenant.id}/`),
    },
  );
  if (!story) return { error: STORY_ERRORS.no_photos };

  const { data: id, error } = await ctx.supabase.rpc("file_social_story_draft", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_draft: storyPayload(story),
  });
  if (error) return { error: wordsFor(STORY_ERRORS, error.message) };
  if (!id) {
    return {
      error:
        "This brand has no Instagram account in use. Choose one under Settings → Social accounts.",
    };
  }
  revalidatePath(`/w/${slug}/social`, "layout");
  redirect(`/w/${slug}/social/${id as string}?story=1`);
}

const COPY_ERRORS: Record<string, string> = {
  slides_not_valid: "Those pictures couldn't be laid out at that size. Please try again.",
  "Post not found": "That post wasn't found.",
};

/**
 * "Duplicate": a new draft from any post, one that went out included, as it is or with its
 * pictures at another size. Opens the copy; the post itself is never changed. A Story is one
 * picture, so every picture of a carousel makes a Story each.
 */
export async function duplicatePost(
  slug: string,
  postId: string,
  key: string,
  _prev: FormatState,
  formData: FormData,
): Promise<FormatState> {
  if (!UUID.test(postId) || !UUID.test(key)) return { error: "That post wasn't found." };
  const size = formData.get("size");
  if (!isCopySize(size)) return { error: "Pick a size for the copy." };
  const first = formData.get("pictures") === "first";
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };

  let place: "same" | "feed" | "story" = "same";
  let designs: SlideDesign[] = [];
  if (size !== "same") {
    place = size === "9:16" ? "story" : "feed";
    const { data: post } = await ctx.supabase
      .from("social_posts")
      .select("asset_id, asset_ids, slide_asset_ids, slides, brand_id")
      .eq("tenant_id", ctx.tenant.id)
      .eq("id", postId)
      .maybeSingle();
    if (!post) return { error: "That post wasn't found." };
    const ids = ((post.asset_ids as string[] | null) ?? []).length
      ? (post.asset_ids as string[])
      : post.asset_id
        ? [post.asset_id as string]
        : [];
    const [picked, { data: rows }] = await Promise.all([
      loadBrandKit(ctx.supabase, ctx.tenant.id, (post.brand_id as string | null) ?? null),
      ids.length
        ? ctx.supabase
            .from("social_assets")
            .select("id, storage_path, mime_type, design")
            .eq("tenant_id", ctx.tenant.id)
            .in("id", ids)
        : Promise.resolve({ data: [] }),
    ]);
    const assets = (rows ?? []) as CopyAsset[];
    if (assets.some((asset) => asset.mime_type.startsWith("video/"))) {
      if (place === "feed") {
        return { error: "A video keeps its own shape. Duplicate it as it is, or as a Story." };
      }
    } else {
      const design = reshapePost(
        {
          asset_ids: ids,
          slide_asset_ids: (post.slide_asset_ids as string[] | null) ?? [],
          slides: (post.slides as SlideDesign | null) ?? null,
        },
        size,
        {
          kit: picked.kit ? toDesignKit(picked.kit) : null,
          assets,
          assetUrl: publicAssetUrl,
          home: publicAssetUrl(`${ctx.tenant.id}/`),
          first,
        },
      );
      if (!design) {
        return { error: "This post has no picture to put at another size. Duplicate it as it is." };
      }
      designs =
        place === "story"
          ? design.slides.map((slide) => ({ ...design, slides: [slide] }))
          : [design];
    }
  }

  const { data, error } = await ctx.supabase.rpc("file_social_post_copies", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_key: `${key}.${size.replace(":", "x")}.${first ? "first" : "all"}`,
    p_place: place,
    p_designs: designs,
  });
  const made = (data as string[] | null) ?? [];
  if (error || made.length === 0) return { error: wordsFor(COPY_ERRORS, error?.message ?? "") };
  revalidatePath(`/w/${slug}/social`, "layout");
  redirect(`/w/${slug}/social/${made[0]}?copied=${made.length}`);
}

const AGAIN_ERRORS: Record<string, string> = {
  not_published: "Only a post that went out can be posted again.",
  no_photos: "The pictures from that post aren't in your library any more.",
  bad_caption: "Claude couldn't write this one again. You can write it yourself.",
};

/** "Post it again": the same pictures with fresh words, as a draft; opens it. */
export async function postAgain(
  slug: string,
  postId: string,
  _prev: FormatState,
  _formData: FormData,
): Promise<FormatState> {
  if (!UUID.test(postId)) return { error: "That post wasn't found." };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!draftingOn()) return { error: NO_DRAFTING };
  const left = await allowanceLeft(
    ctx.supabase,
    ctx.tenant.id,
    ctx.entitlements.limit("ai_credits"),
  );
  if (left <= 0) return { error: ALLOWANCE_USED };

  const { data: post } = await ctx.supabase
    .from("social_posts")
    .select("id, status, caption, asset_ids, brand_id, topic")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", postId)
    .maybeSingle();
  if (!post) return { error: "That post wasn't found." };
  if (post.status !== "published") return { error: AGAIN_ERRORS.not_published };
  // A draft already made from it opens instead of asking Claude again.
  const { data: made } = await ctx.supabase
    .from("social_posts")
    .select("id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("again_of", postId)
    .in("status", ["draft", "scheduled"])
    .limit(1)
    .maybeSingle();
  if (made) redirect(`/w/${slug}/social/${made.id as string}`);

  const ids = (post.asset_ids as string[] | null) ?? [];
  const [{ data: assets }, writing] = await Promise.all([
    ids.length
      ? ctx.supabase
          .from("social_assets")
          .select("id, storage_path, mime_type, title, tags")
          .eq("tenant_id", ctx.tenant.id)
          .eq("hidden", false)
          .in("id", ids)
      : Promise.resolve({ data: [] }),
    writingContext(ctx.supabase, ctx.tenant, (post.brand_id as string | null) ?? null),
  ]);
  const shown = (
    (assets ?? []) as {
      id: string;
      storage_path: string;
      mime_type: string;
      title: string | null;
      tags: string[] | null;
    }[]
  )
    .filter((asset) => asset.mime_type.startsWith("image/"))
    .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (!assets?.length) return { error: AGAIN_ERRORS.no_photos };
  const topic = writing.plan.topics.find((t) => t.id === post.topic) ?? null;

  let caption: string | null = null;
  let sees = "";
  try {
    const written = await writeDraft(
      {
        about: {
          ...writing.voice,
          topic: topic ? { name: topic.name, about: topic.about } : null,
          project: null,
          again: (post.caption as string | null) ?? "",
        },
        makes: "caption",
        kit: writing.kit,
        assets: shown,
      },
      draftDeps(ctx.tenant.id, await libraryPhotos(ctx.supabase, ctx.tenant.id), writing.logos),
    );
    await meter(ctx.tenant.id, written.tokens);
    caption = written.draft?.caption ?? null;
    sees = written.draft?.photos_show ?? "";
  } catch (err) {
    console.error("Post again failed", err instanceof Error ? err.message : err);
    return { error: "Drafting didn't work just now. Please try again." };
  }
  if (!caption) return { error: AGAIN_ERRORS.bad_caption };

  const { data: id, error } = await ctx.supabase.rpc("file_social_again_draft", {
    p_tenant_id: ctx.tenant.id,
    p_post_id: postId,
    p_draft: { caption, photos_show: sees },
  });
  if (error || !id) return { error: wordsFor(AGAIN_ERRORS, error?.message ?? "") };
  revalidatePath(`/w/${slug}/social`, "layout");
  redirect(`/w/${slug}/social/${id as string}?again=1`);
}
