"use client";

import { Clapperboard, Copy, Grid3x3, SquareUserRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";

export type PhoneTile = {
  key: string;
  state: "posted" | "scheduled" | "draft";
  kind: "photo" | "carousel" | "reel";
  /** Pictures to show, best first: the next is used when one won't load. */
  pictures: { url: string; video: boolean }[];
  slidesToDraw: number;
  /** The post here, or on Instagram when it wasn't made here. */
  href: string | null;
  external: boolean;
  day: string;
  label: string;
};

export type PhoneProfile = {
  name: string;
  photo: string | null;
  posts: number | null;
  followers: string | null;
  following: string | null;
};

/** The account's Instagram page in a phone, with what's coming already on it. */
export function InstagramPhone({
  profile,
  tiles,
  live,
}: {
  profile: PhoneProfile;
  tiles: PhoneTile[];
  /** Whether Instagram itself told us what is up. */
  live: boolean;
}) {
  const [drafts, setDrafts] = useState(true);
  const [labels, setLabels] = useState(true);
  const shown = drafts ? tiles : tiles.filter((tile) => tile.state !== "draft");
  const count = (state: PhoneTile["state"]) => tiles.filter((t) => t.state === state).length;
  const coming = shown.filter((tile) => tile.state !== "posted").length;
  const posted = profile.posts ?? count("posted");

  return (
    <div className="flex flex-col items-center gap-6 md:flex-row md:items-start md:justify-center">
      <div className="w-full max-w-[22rem] shrink-0 rounded-[2.75rem] bg-black p-2 shadow-xl">
        <div className="bg-card flex h-[46rem] max-h-[85vh] flex-col overflow-hidden rounded-[2.25rem]">
          <div className="mx-auto mt-2 h-5 w-24 shrink-0 rounded-full bg-black" aria-hidden />
          <p className="mt-3 truncate px-4 text-center text-sm font-semibold">{profile.name}</p>
          <div className="flex shrink-0 items-center gap-4 px-4 py-4">
            <Photo url={profile.photo} name={profile.name} />
            <dl className="grid flex-1 grid-cols-3 text-center">
              <Count label="posts" value={(posted + coming).toLocaleString("en-US")} />
              <Count label="followers" value={profile.followers} />
              <Count label="following" value={profile.following} />
            </dl>
          </div>
          <div className="border-border grid shrink-0 grid-cols-3 border-t" aria-hidden>
            <span className="border-foreground flex justify-center border-b-2 py-2.5">
              <Grid3x3 className="size-5" />
            </span>
            <span className="text-muted-foreground flex justify-center py-2.5">
              <Clapperboard className="size-5" />
            </span>
            <span className="text-muted-foreground flex justify-center py-2.5">
              <SquareUserRound className="size-5" />
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {shown.length === 0 ? (
              <p className="text-muted-foreground p-6 text-center text-sm">
                Nothing here yet. Schedule a post for Instagram and it shows up on this page.
              </p>
            ) : (
              <ul className="grid grid-cols-3 gap-0.5" aria-label="Instagram grid">
                {shown.map((tile) => (
                  <li key={tile.key}>
                    <Tile tile={tile} labels={labels} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="flex w-full max-w-[22rem] flex-col gap-4 md:w-72">
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Toggle label="Include drafts" on={drafts} change={setDrafts} />
          <Toggle label="Show labels" on={labels} change={setLabels} />
        </div>
        <div className="border-border bg-card flex flex-col gap-2 rounded-lg border p-4 text-sm">
          <h2 className="font-semibold">In this preview</h2>
          <p>
            <strong>{posted.toLocaleString("en-US")}</strong> already posted
          </p>
          <p>
            <strong>{count("scheduled")}</strong> scheduled
          </p>
          <p>
            <strong>{count("draft")}</strong> {count("draft") === 1 ? "draft" : "drafts"} with a
            time picked out{drafts ? ", marked in yellow" : ", hidden"}
          </p>
          <p className="text-muted-foreground text-meta">
            {live
              ? "What's already posted comes straight from Instagram, newest first, including anything you posted another way."
              : "We couldn't read your page from Instagram just now, so only posts made here show."}
          </p>
          <p className="text-muted-foreground text-meta">
            Your grid is cropped to 3:4, as here. To change the order, open a post and change its
            time.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Whether a picture had already failed by the time the page came alive (no error event then). */
const broken = (img: HTMLImageElement | null) =>
  Boolean(img?.complete && img.getAttribute("src") && img.naturalWidth === 0);

function Tile({ tile, labels }: { tile: PhoneTile; labels: boolean }) {
  const [failed, setFailed] = useState(0);
  const picture = tile.pictures[failed];
  // By this picture's own place, so one failure noticed twice moves on once.
  const next = () => setFailed(failed + 1);
  const Icon = tile.kind === "reel" ? Clapperboard : tile.kind === "carousel" ? Copy : null;
  const body = (
    <>
      {picture?.video ? (
        <video
          src={picture.url}
          muted
          playsInline
          preload="metadata"
          onError={next}
          className="size-full object-cover"
        />
      ) : picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- Instagram's or a user's picture, on another host
        <img
          key={picture.url}
          ref={(img) => {
            if (broken(img)) next();
          }}
          src={picture.url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={next}
          className="size-full object-cover"
        />
      ) : (
        <span className="text-muted-foreground text-tiny flex size-full items-center justify-center p-2 text-center">
          {tile.slidesToDraw > 0
            ? `${tile.slidesToDraw} slides, made when scheduled`
            : "No picture"}
        </span>
      )}
      {Icon && (
        <Icon className="absolute top-1.5 right-1.5 size-4 text-white drop-shadow-md" aria-hidden />
      )}
      {labels && tile.state !== "posted" && (
        <span
          className={cn(
            "text-tiny absolute bottom-1 left-1 rounded-sm px-1.5 py-0.5 font-medium",
            tile.state === "draft" ? "bg-ochre-soft text-ochre-text" : "bg-teal text-white",
          )}
        >
          {tile.day}
          {tile.state === "draft" ? " · draft" : ""}
        </span>
      )}
    </>
  );
  const look = "bg-muted relative block aspect-[3/4] overflow-hidden focus-visible:outline-2";
  if (!tile.href) return <div className={look}>{body}</div>;
  return tile.external ? (
    <a
      href={tile.href}
      target="_blank"
      rel="noreferrer"
      aria-label={`${tile.label}, opens Instagram`}
      className={look}
    >
      {body}
    </a>
  ) : (
    <Link href={tile.href} aria-label={tile.label} className={look}>
      {body}
    </Link>
  );
}

function Photo({ url, name }: { url: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  const look = "ring-ochre size-18 shrink-0 rounded-full ring-2";
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- the account's photo, on Instagram's host
      <img
        ref={(img) => {
          if (broken(img)) setFailed(true);
        }}
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn(look, "object-cover")}
      />
    );
  }
  return (
    <span
      className={cn(
        look,
        "bg-teal flex items-center justify-center text-xl font-semibold text-white uppercase",
      )}
      aria-hidden
    >
      {name.replace(/^@/, "").slice(0, 2)}
    </span>
  );
}

function Count({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-muted-foreground text-meta">{label}</dt>
      <dd className="font-semibold">{value ?? "–"}</dd>
    </div>
  );
}

function Toggle({
  label,
  on,
  change,
}: {
  label: string;
  on: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        role="switch"
        className="accent-teal size-4"
        checked={on}
        onChange={(event) => change(event.target.checked)}
      />
      {label}
    </label>
  );
}
