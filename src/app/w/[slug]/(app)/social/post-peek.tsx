"use client";

import Link from "next/link";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { DuplicateForm, type CopyOf } from "./format-forms";

export type PeekPicture = { url: string; video: boolean };

export type PeekPost = {
  id: string;
  href: string;
  time: string;
  /** "Wed, Dec 23 at 1:00 PM ET". */
  whenWords: string;
  /** Written out beside the time ("Draft", "Waiting for review"); null when scheduled. */
  status: string | null;
  places: string[];
  caption: string;
  pictures: PeekPicture[];
  /** Slides still to be made into pictures (a draft), shown as a count. */
  slidesToDraw: number;
  chipClass: string;
  /** What "Duplicate" copies; null where the person can't change anything. */
  copy: CopyOf | null;
};

/**
 * A post on the calendar: its first picture, time and opening words. Pressing it opens a
 * preview of the whole post (every picture, the words, where it goes) without leaving
 * the calendar; "Open the post" goes to the post itself.
 */
export function PostPeek({ slug, post }: { slug: string; post: PeekPost }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const cover = post.pictures[0];
  const titleId = `peek-${post.id}`;
  return (
    <>
      <button
        type="button"
        onClick={() => sheet.current?.showModal()}
        className={cn(
          "hover:border-primary flex w-full items-start gap-1.5 rounded border px-1.5 py-1 text-left text-xs leading-snug",
          post.chipClass,
        )}
      >
        {cover && <Thumb picture={cover} className="size-9 shrink-0 rounded-sm object-cover" />}
        <span className="min-w-0">
          <span className="font-medium tabular-nums">{post.time}</span>{" "}
          {post.status && <span>· {post.status} </span>}
          <span className="line-clamp-2">{snippet(post.caption)}</span>
        </span>
      </button>
      <dialog
        ref={sheet}
        aria-labelledby={titleId}
        onClick={(event) => {
          // A press on the dimmed backdrop closes it.
          if (event.target === sheet.current) sheet.current?.close();
        }}
        className="border-border bg-card text-foreground backdrop:bg-teal/40 m-auto max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border p-0 shadow-lg"
      >
        <div className="flex flex-col gap-3 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={titleId} className="text-title-sm font-display">
                {post.whenWords}
              </h2>
              <p className="text-muted-foreground text-meta">
                {[post.status ?? "Scheduled", post.places.join(", ")].filter(Boolean).join(" · ")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => sheet.current?.close()}
              aria-label="Close the preview"
              className="text-muted-foreground hover:text-foreground -mt-1 -mr-1 rounded-full px-2 text-xl leading-none"
            >
              ×
            </button>
          </div>
          {post.pictures.length > 0 && (
            <div className="-mx-5 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5 pb-1">
              {post.pictures.map((picture, index) => (
                <Thumb
                  key={`${picture.url}-${index}`}
                  picture={picture}
                  controls
                  className={cn(
                    "border-border shrink-0 snap-center rounded-md border object-cover",
                    post.pictures.length === 1 ? "w-full" : "w-[85%]",
                  )}
                />
              ))}
            </div>
          )}
          {post.pictures.length > 1 && (
            <p className="text-muted-foreground text-meta">
              {post.pictures.length} pictures. Swipe to see them all.
            </p>
          )}
          {post.slidesToDraw > 0 && (
            <p className="bg-note rounded-md px-3 py-2 text-sm">
              {post.slidesToDraw} slides. They&apos;re made into pictures when the post is
              scheduled; open the post to see them.
            </p>
          )}
          <p className="font-read text-read whitespace-pre-wrap">
            {post.caption || "No words, just the pictures."}
          </p>
          {post.copy && (
            <details className="border-border border-t pt-3">
              <summary className="text-link cursor-pointer text-sm font-medium">
                Duplicate this post
              </summary>
              <div className="pt-3">
                <DuplicateForm slug={slug} of={post.copy} />
              </div>
            </details>
          )}
          <div className="flex justify-end">
            <Link href={post.href} className="text-link text-sm font-medium hover:underline">
              Open the post
            </Link>
          </div>
        </div>
      </dialog>
    </>
  );
}

const snippet = (caption: string) => caption.replace(/\s+/g, " ").slice(0, 60) || "Photo";

function Thumb({
  picture,
  className,
  controls = false,
}: {
  picture: PeekPicture;
  className: string;
  controls?: boolean;
}) {
  return picture.video ? (
    <video
      src={picture.url}
      muted
      playsInline
      controls={controls}
      preload="metadata"
      className={className}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- a user upload on another host
    <img src={picture.url} alt="" loading="lazy" className={className} />
  );
}
