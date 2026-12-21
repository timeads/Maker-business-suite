import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { loadBrands } from "@/lib/brand/brands";
import type { BrandKit } from "@/lib/design/brands";
import type { SlideDesign } from "@/lib/design/slide-design";
import {
  MONTH_KEY,
  dayKeyOf,
  monthKeyOf,
  monthLabel,
  reviewState,
  shiftMonth,
  startingMonth,
  whenOf,
} from "@/lib/social/month-review";
import { publicAssetUrl } from "@/lib/social/worker";
import { createClient } from "@/lib/supabase/server";
import { socialAccess } from "../gate";
import { PostFilterBar, filterQuery, narrow, postFilterOf } from "../post-filter";
import { loadDesignKit, reviewFor } from "../shared";
import { MonthReview, type MonthPost } from "./month-review";

export const metadata: Metadata = { title: "Your month" };

type Row = {
  id: string;
  status: string;
  review: string | null;
  review_note: string | null;
  planned_for: string | null;
  scheduled_for: string | null;
  caption: string | null;
  drafted: unknown;
  asset_id: string | null;
  asset_ids: string[] | null;
  slide_asset_ids: string[] | null;
  slides: SlideDesign | null;
  brand_id: string | null;
  updated_at: string;
};

const COLUMNS =
  "id, status, review, review_note, planned_for, scheduled_for, caption, drafted:ai_draft, asset_id, asset_ids, slide_asset_ids, slides, brand_id, updated_at";

/**
 * Social → Your month: the month's posts on a calendar, and its drafts gone
 * through one at a time (approve, change the words, write it again, skip),
 * then "Approve the rest". Approving is always a person's press.
 */
export default async function MonthPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ m?: string; brand?: string; account?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const filter = postFilterOf(query);
  const access = await socialAccess(slug, `/w/${slug}/social/month`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const tz = tenant.timezone;
  const supabase = await createClient();
  const now = new Date();
  const thisMonth = monthKeyOf(now.toISOString(), tz);

  let month = MONTH_KEY.test(query.m ?? "") ? (query.m as string) : null;
  if (!month) {
    // Open on the month the drafts are waiting in (the review day drafts the month ahead).
    const { data: waiting } = await narrow(
      supabase.from("social_posts").select("planned_for").eq("tenant_id", tenant.id),
      filter,
    )
      .eq("status", "draft")
      .not("planned_for", "is", null)
      .gte("planned_for", new Date(now.getTime() - 40 * 86_400_000).toISOString())
      .or("review.is.null,review.eq.waiting")
      .order("planned_for", { ascending: true })
      .limit(200);
    month = startingMonth(
      thisMonth,
      ((waiting ?? []) as { planned_for: string }[]).map((r) => monthKeyOf(r.planned_for, tz)),
    );
  }

  // A day either side in UTC, then each post is placed on the workspace's clocks.
  const [year, mon] = month.split("-").map(Number);
  const from = new Date(Date.UTC(year, mon - 1, 1) - 86_400_000).toISOString();
  const to = new Date(Date.UTC(year, mon, 1) + 86_400_000).toISOString();
  const window = `and(planned_for.gte.${from},planned_for.lt.${to}),and(scheduled_for.gte.${from},scheduled_for.lt.${to})`;

  const [{ data }, review, kit, brands] = await Promise.all([
    narrow(supabase.from("social_posts").select(COLUMNS).eq("tenant_id", tenant.id), filter)
      .or(window)
      .limit(300),
    reviewFor(supabase, tenant.id, role),
    loadDesignKit(supabase, tenant.id),
    loadBrands(supabase, tenant.id),
  ]);
  const rows = ((data ?? []) as unknown as Row[]).filter((row) => {
    const when = whenOf(row);
    return when ? monthKeyOf(when, tz) === month : false;
  });

  const kits: Record<string, BrandKit | null> = {};
  if (brands.length > 1) {
    for (const brand of brands) kits[brand.id] = await loadDesignKit(supabase, tenant.id, brand.id);
  }
  const brandName = new Map(brands.map((b) => [b.id, b.name]));

  // Each post's own photos (not the pictures its slides were drawn into).
  const photosOf = (row: Row) => {
    const drawn = new Set(row.slide_asset_ids ?? []);
    const ids = row.asset_ids?.length ? row.asset_ids : row.asset_id ? [row.asset_id] : [];
    return ids.filter((id) => !drawn.has(id) || !row.slides);
  };
  const assetIds = [...new Set(rows.flatMap(photosOf))];
  const { data: assets } = assetIds.length
    ? await supabase
        .from("social_assets")
        .select("id, storage_path, mime_type")
        .eq("tenant_id", tenant.id)
        .in("id", assetIds)
    : { data: [] };
  const assetOf = new Map(
    ((assets ?? []) as { id: string; storage_path: string; mime_type: string }[]).map((a) => [
      a.id,
      { url: publicAssetUrl(a.storage_path), video: a.mime_type.startsWith("video/") },
    ]),
  );

  const timeWords = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));

  const posts: MonthPost[] = rows.map((row) => {
    const when = whenOf(row) as string;
    return {
      id: row.id,
      state: reviewState(row),
      waiting: row.review === "waiting",
      day: dayKeyOf(when, tz),
      when,
      whenWords: timeWords(when),
      caption: row.caption ?? "",
      updatedAt: row.updated_at,
      drafted: row.drafted != null,
      note: row.review_note,
      photos: photosOf(row)
        .map((id) => assetOf.get(id))
        .filter((a): a is { url: string; video: boolean } => !!a),
      slides: row.status === "draft" ? row.slides : null,
      brandId: row.brand_id,
      brandName: brands.length > 1 && row.brand_id ? (brandName.get(row.brand_id) ?? null) : null,
    };
  });

  const keep = filterQuery(filter);
  return (
    <>
      <PageHeader
        title="Your month"
        description="Go through the month's drafts one at a time, then approve the rest in one go. Nothing goes out until you approve it."
      />
      <PostFilterBar
        supabase={supabase}
        tenantId={tenant.id}
        action={`/w/${tenant.slug}/social/month`}
        filter={filter}
      />
      <MonthReview
        key={month}
        slug={tenant.slug}
        month={month}
        monthWords={monthLabel(month)}
        earlier={`/w/${tenant.slug}/social/month?m=${shiftMonth(month, -1)}${keep}`}
        later={`/w/${tenant.slug}/social/month?m=${shiftMonth(month, 1)}${keep}`}
        today={dayKeyOf(now.toISOString(), tz)}
        posts={posts}
        canApprove={review.canApprove && entitlements.canWrite}
        canWrite={entitlements.canWrite}
        reviewRequired={review.required}
        kit={kit}
        kits={kits}
      />
    </>
  );
}
