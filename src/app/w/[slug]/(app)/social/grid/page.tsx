import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatTime } from "@/lib/bookings/slots";
import { ACCOUNT_COLUMNS, accountName, type AccountRow } from "@/lib/social/accounts";
import { loadPictureUrls } from "@/lib/social/picture-urls";
import { mergeFeed, sentMediaIds, type GridTile } from "@/lib/social/instagram-feed";
import { readInstagramGrid } from "@/lib/social/instagram-grid-read";
import { feedTiles, type FeedPost } from "@/lib/social/post-pictures";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { socialAccess } from "../gate";

export const metadata: Metadata = { title: "Instagram grid" };

const COLUMNS =
  "id, status, review, scheduled_for, planned_for, asset_id, asset_ids, channel_media, slides, slides_key, slides_drawn, results";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * How an Instagram account's grid will look: what went out from here, what's scheduled
 * and (unless switched off) drafts pencilled in, newest first, three across, each tile
 * cropped the way Instagram's grid crops it. Read only; a tile opens its post.
 */
export default async function InstagramGridPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ account?: string; drafts?: string }>;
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
  const showDrafts = query.drafts !== "0";

  const narrow = <T extends { contains(column: string, value: string[]): T }>(q: T) =>
    account ? q.contains("account_ids", [account.id]) : q;
  const nowIso = new Date().toISOString();
  const [{ data: sent }, { data: drafts }] = await Promise.all([
    narrow(
      supabase
        .from("social_posts")
        .select(COLUMNS)
        .eq("tenant_id", tenant.id)
        .contains("channels", ["instagram"])
        .in("status", ["scheduled", "publishing", "published"]),
    )
      .order("scheduled_for", { ascending: false })
      .limit(60),
    showDrafts
      ? narrow(
          supabase
            .from("social_posts")
            .select(COLUMNS)
            .eq("tenant_id", tenant.id)
            .contains("channels", ["instagram"])
            .eq("status", "draft")
            .gte("planned_for", nowIso),
        )
          .order("planned_for")
          .limit(30)
      : Promise.resolve({ data: [] }),
  ]);
  type Row = FeedPost & { results: Record<string, unknown> | null };
  const ours = feedTiles([...((sent ?? []) as Row[]), ...((drafts ?? []) as Row[])], {
    drafts: showDrafts,
  });
  // What's already on Instagram, read live; posts that went from here show once, as ours.
  const live = account ? await readInstagramGrid(tenant.id, account) : { media: [], problem: null };
  const tiles = mergeFeed(ours, live.media, sentMediaIds((sent ?? []) as Row[], account?.id ?? ""));
  const pictureOf = await loadPictureUrls(
    supabase,
    tenant.id,
    tiles.flatMap((tile) => (tile.from === "here" && tile.cover ? [tile.cover] : [])),
  );
  const coming = tiles.filter((tile) => tile.state !== "posted").length;

  const dayFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
  });
  const whenWords = (tile: GridTile) =>
    `${dayFormat.format(new Date(tile.when))}, ${formatTime(tile.when, tenant.timezone)}`;
  const link = (changes: { account?: string; drafts?: boolean }) => {
    const parts = [
      (changes.account ?? account?.id) ? `account=${changes.account ?? account?.id}` : "",
      (changes.drafts ?? showDrafts) ? "" : "drafts=0",
    ].filter(Boolean);
    return `${base}/grid${parts.length ? `?${parts.join("&")}` : ""}`;
  };

  return (
    <>
      <PageHeader
        title="Instagram grid"
        description="How your Instagram grid will look once what's scheduled goes out. Tap a square to open its post."
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {accounts.length > 1 && (
          <nav aria-label="Instagram account" className="flex flex-wrap gap-2">
            {accounts.map((a) => (
              <Link
                key={a.id}
                href={link({ account: a.id })}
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
        <Link href={link({ drafts: !showDrafts })} className="text-link hover:underline">
          {showDrafts ? "Hide drafts" : "Show drafts pencilled in too"}
        </Link>
      </div>

      <Card>
        {/* The grid is phone-sized, as people see it; the card is the page's full width. */}
        <CardContent className="flex max-w-xl flex-col gap-3 pt-5">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-semibold">{account ? accountName(account) : "Instagram"}</p>
            <p className="text-muted-foreground text-meta">
              {coming === 0
                ? "Nothing coming up"
                : `${coming} coming up${showDrafts ? ", drafts included" : ""}`}
            </p>
          </div>
          {tiles.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Nothing for Instagram yet. Schedule a post that goes to Instagram and it shows here.
            </p>
          ) : (
            <ul className="grid grid-cols-3 gap-0.5">
              {tiles.map((tile) => {
                if (tile.from === "instagram") {
                  const inner = (
                    <>
                      {tile.picture ? (
                        // eslint-disable-next-line @next/next/no-img-element -- Instagram's own picture server
                        <img
                          src={tile.picture}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="size-full object-cover"
                        />
                      ) : (
                        <span className="text-muted-foreground text-tiny flex size-full items-center justify-center p-2 text-center">
                          On Instagram
                        </span>
                      )}
                      {tile.kind !== "photo" && (
                        <span className="text-tiny absolute top-1 right-1 rounded-full bg-black/55 px-1.5 py-0.5 font-medium text-white">
                          {tile.kind === "video" ? "Reel" : "Carousel"}
                        </span>
                      )}
                    </>
                  );
                  const label = `Posted on Instagram ${whenWords(tile)}`;
                  const box = "bg-muted relative block aspect-[3/4] overflow-hidden";
                  return (
                    <li key={tile.id}>
                      {tile.link ? (
                        <a
                          href={tile.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${label} (opens Instagram)`}
                          className={`${box} focus-visible:outline-2`}
                        >
                          {inner}
                        </a>
                      ) : (
                        <span aria-label={label} className={box}>
                          {inner}
                        </span>
                      )}
                    </li>
                  );
                }
                const picture = tile.cover ? pictureOf.get(tile.cover) : undefined;
                const video = picture?.video ?? false;
                return (
                  <li key={tile.id}>
                    <Link
                      href={`${base}/${tile.id}`}
                      aria-label={`${tile.state === "posted" ? "Posted" : tile.state === "draft" ? "Draft for" : "Scheduled for"} ${whenWords(tile)}`}
                      className="bg-muted relative block aspect-[3/4] overflow-hidden focus-visible:outline-2"
                    >
                      {picture ? (
                        video ? (
                          <video
                            src={picture.url}
                            muted
                            playsInline
                            preload="metadata"
                            className="size-full object-cover"
                          />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element -- a user upload on another host
                          <img
                            src={picture.url}
                            alt=""
                            loading="lazy"
                            className={cn(
                              "size-full object-cover",
                              tile.state === "draft" && "opacity-70",
                            )}
                          />
                        )
                      ) : (
                        <span className="text-muted-foreground text-tiny flex size-full items-center justify-center p-2 text-center">
                          {tile.slidesToDraw > 0
                            ? `${tile.slidesToDraw} slides, made when scheduled`
                            : "No picture"}
                        </span>
                      )}
                      {(tile.count > 1 || video) && (
                        <span className="text-tiny absolute top-1 right-1 rounded-full bg-black/55 px-1.5 py-0.5 font-medium text-white">
                          {video ? "Reel" : `1/${tile.count}`}
                        </span>
                      )}
                      {tile.state !== "posted" && (
                        <span
                          className={cn(
                            "text-tiny absolute inset-x-0 bottom-0 px-1.5 py-1 font-medium",
                            tile.state === "draft"
                              ? "bg-ochre-soft text-ochre-text"
                              : "bg-teal text-white",
                          )}
                        >
                          {tile.state === "draft" ? "Draft · " : ""}
                          {whenWords(tile)}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-muted-foreground text-meta">
            {live.problem ??
              "Your latest 30 posts come straight from Instagram each time you open this page. Tap one of those to open it on Instagram."}
          </p>
        </CardContent>
      </Card>
    </>
  );
}
