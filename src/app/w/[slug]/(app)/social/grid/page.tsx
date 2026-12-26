import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { formatTime } from "@/lib/bookings/slots";
import { getMetaPageToken } from "@/lib/connections/meta-token";
import { ACCOUNT_COLUMNS, accountName, type AccountRow } from "@/lib/social/accounts";
import {
  instagramMediaId,
  pageTiles,
  readInstagramPage,
  shortCount,
  type InstagramPage,
} from "@/lib/social/instagram-page";
import { loadPictureUrls } from "@/lib/social/picture-urls";
import { feedTiles, type FeedPost } from "@/lib/social/post-pictures";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { socialAccess } from "../gate";
import { InstagramPhone, type PhoneTile } from "./phone";

export const metadata: Metadata = { title: "Instagram grid" };

const COLUMNS =
  "id, status, review, scheduled_for, planned_for, asset_id, asset_ids, channel_media, slides, slides_key, slides_drawn, results";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type GridPost = FeedPost & { results: unknown };

/** The account's page as Instagram has it, or null when it can't say in good time. */
async function livePage(tenantId: string, account: AccountRow | null) {
  if (!account?.page_id) return null;
  const pageId = account.page_id;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race<InstagramPage | null>([
      getMetaPageToken(tenantId, pageId).then(({ token }) =>
        readInstagramPage({ instagramId: account.platform_id, token }),
      ),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 6_000);
      }),
    ]);
  } catch (err) {
    console.error("Instagram page not read", err instanceof Error ? err.message : err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A mini preview of an Instagram account's page: what is on it now, read from
 * Instagram, with what's scheduled and the drafts pencilled in already in
 * their places. Read only; a tile opens its post.
 */
export default async function InstagramGridPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ account?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const access = await socialAccess(slug, `/w/${slug}/social/grid`);
  if (!access.ok) return access.upsell;
  const { tenant } = access;
  const base = `/w/${tenant.slug}/social`;
  const supabase = await createClient();

  const { data: accountRows } = await supabase
    .from("social_accounts")
    .select(ACCOUNT_COLUMNS)
    .eq("tenant_id", tenant.id)
    .eq("network", "instagram")
    .eq("active", true)
    .order("created_at");
  const accounts = (accountRows ?? []) as AccountRow[];
  const account =
    accounts.find((a) => UUID.test(query.account ?? "") && a.id === query.account) ??
    accounts[0] ??
    null;

  const narrow = <T extends { contains(column: string, value: string[]): T }>(q: T) =>
    account ? q.contains("account_ids", [account.id]) : q;
  const nowIso = new Date().toISOString();
  const [{ data: sent }, { data: drafts }, live] = await Promise.all([
    narrow(
      supabase
        .from("social_posts")
        .select(COLUMNS)
        .eq("tenant_id", tenant.id)
        .contains("channels", ["instagram"])
        .in("status", ["scheduled", "publishing", "published"]),
    )
      .order("scheduled_for", { ascending: false })
      .limit(120),
    narrow(
      supabase
        .from("social_posts")
        .select(COLUMNS)
        .eq("tenant_id", tenant.id)
        .contains("channels", ["instagram"])
        .eq("status", "draft")
        .gte("planned_for", nowIso),
    )
      .order("planned_for")
      .limit(60),
    livePage(tenant.id, account),
  ]);
  const posts = [...((sent ?? []) as GridPost[]), ...((drafts ?? []) as GridPost[])];
  const mediaIds = new Map(
    posts.flatMap((post) => {
      const id = instagramMediaId(post.results, account?.id ?? null);
      return id ? [[post.id, id] as const] : [];
    }),
  );
  const tiles = pageTiles(feedTiles(posts, { drafts: true }), live, mediaIds);
  const pictureOf = await loadPictureUrls(
    supabase,
    tenant.id,
    tiles.flatMap((tile) => (tile.cover ? [tile.cover] : [])),
  );

  const dayFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
  });
  const said = { posted: "Posted", scheduled: "Scheduled for", draft: "Draft for" };
  const phoneTiles = tiles.map((tile): PhoneTile => {
    const own = tile.cover ? pictureOf.get(tile.cover) : undefined;
    const day = dayFormat.format(new Date(tile.when));
    return {
      key: tile.key,
      state: tile.state,
      kind: own?.video ? "reel" : tile.kind,
      pictures: [
        ...(tile.picture ? [{ url: tile.picture, video: false }] : []),
        ...(own ? [own] : []),
      ],
      slidesToDraw: tile.slidesToDraw,
      href: tile.postId ? `${base}/${tile.postId}` : tile.permalink,
      external: !tile.postId,
      day,
      label: `${said[tile.state]} ${day}, ${formatTime(tile.when, tenant.timezone)}`,
    };
  });

  return (
    <>
      <PageHeader
        title="Instagram grid"
        description="Your Instagram page once the planned posts are out. Tap a square to open its post."
      />

      {accounts.length > 1 && (
        <nav aria-label="Instagram account" className="flex flex-wrap gap-2 text-sm">
          {accounts.map((a) => (
            <Link
              key={a.id}
              href={`${base}/grid?account=${a.id}`}
              aria-current={a.id === account?.id ? "page" : undefined}
              className={cn(
                "border-border rounded-full border px-3 py-1",
                a.id === account?.id ? "bg-teal text-white" : "hover:bg-muted",
              )}
            >
              {accountName(a)}
            </Link>
          ))}
        </nav>
      )}

      <InstagramPhone
        key={account?.id ?? "none"}
        profile={{
          name: account ? (account.handle ?? accountName(account)) : tenant.name,
          photo: live?.photo ?? null,
          posts: live?.posts ?? null,
          followers: live?.followers == null ? null : shortCount(live.followers),
          following: live?.following == null ? null : shortCount(live.following),
        }}
        tiles={phoneTiles}
        live={Boolean(live)}
      />
    </>
  );
}
