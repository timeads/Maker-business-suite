"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import { SlidePreview } from "@/components/slides/SlideStudio";
import type { BrandKit } from "@/lib/design/brands";
import type { SlideDesign } from "@/lib/design/slide-design";
import {
  monthWeeks,
  nextToReview,
  previousInOrder,
  reviewOrder,
  type ReviewState,
} from "@/lib/social/month-review";
import { approvePosts, savePostCaption, sendBackInPlace } from "../actions";
import { redraftInPlace } from "../draft-actions";
import { getReadyToSend } from "../send-prep";

export type MonthPost = {
  id: string;
  state: ReviewState;
  /** Sent for review (as against a plain draft). */
  waiting: boolean;
  /** "2027-01-14" on the workspace's clocks. */
  day: string;
  when: string;
  whenWords: string;
  caption: string;
  updatedAt: string;
  /** Claude wrote it, so it can be written again. */
  drafted: boolean;
  note: string | null;
  photos: { url: string; video: boolean }[];
  slides: SlideDesign | null;
  brandId: string | null;
  brandName: string | null;
};

const STATE_WORDS: Record<ReviewState, string> = {
  to_review: "To review",
  sent_back: "Sent back",
  scheduled: "Approved",
  out: "Posted",
  failed: "Didn't post",
};
const STATE_TONE = {
  to_review: "waiting",
  sent_back: "bad",
  scheduled: "good",
  out: "closed",
  failed: "bad",
} as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const textarea =
  "border-input bg-card focus-visible:border-foreground focus-visible:ring-foreground/15 font-read w-full rounded-md border px-3 py-2 text-read outline-none focus-visible:ring-2";

const snippet = (caption: string) => caption.replace(/\s+/g, " ").slice(0, 40) || "Photo post";

/** What changed on this page since it was read: kept over the server's rows until a reload. */
type Change = Partial<Pick<MonthPost, "state" | "caption" | "updatedAt" | "slides" | "note">>;

export function MonthReview({
  slug,
  month,
  monthWords,
  earlier,
  later,
  today,
  posts: given,
  canApprove,
  canWrite,
  reviewRequired,
  kit,
  kits,
}: {
  slug: string;
  month: string;
  monthWords: string;
  earlier: string;
  later: string;
  today: string;
  posts: MonthPost[];
  canApprove: boolean;
  canWrite: boolean;
  reviewRequired: boolean;
  kit: BrandKit | null;
  kits: Record<string, BrandKit | null>;
}) {
  const router = useRouter();
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const posts = useMemo(
    () => given.map((post) => ({ ...post, ...changes[post.id] })),
    [given, changes],
  );
  const change = (id: string, what: Change) =>
    setChanges((now) => ({ ...now, [id]: { ...now[id], ...what } }));

  // The order is fixed when the page is read, so a post approved stays in its place.
  const order = useMemo(
    () =>
      reviewOrder(
        given.map((p) => ({
          id: p.id,
          status: p.state === "to_review" ? "draft" : "x",
          review: null,
          planned_for: p.when,
          scheduled_for: null,
        })),
      ).map((p) => p.id),
    [given],
  );
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const dealtWith = useMemo(() => {
    const out = new Set(skipped);
    for (const post of posts) if (post.state !== "to_review") out.add(post.id);
    return out;
  }, [posts, skipped]);

  const [current, setCurrent] = useState<string | null>(() => order[0] ?? null);
  const post = posts.find((p) => p.id === current) ?? null;
  const left = order.filter((id) => !dealtWith.has(id));
  // Every draft not yet dealt with; ones skipped on purpose stay for later.
  const rest = order.filter(
    (id) => posts.find((p) => p.id === id)?.state === "to_review" && !skipped.has(id),
  );

  // Words typed for each post, kept while moving between them.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const words = post ? (typed[post.id] ?? post.caption) : "";
  const setWords = (value: string) => {
    if (post) setTyped((now) => ({ ...now, [post.id]: value }));
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok?: string; error?: string }>({});
  const [backFor, setBackFor] = useState<string | null>(null);
  const sendingBack = !!post && backFor === post.id;
  const setSendingBack = (on: boolean) => setBackFor(on && post ? post.id : null);
  const [backNote, setBackNote] = useState("");
  const dirty = !!post && words.trim() !== post.caption.trim();

  const kitFor = (id: string) => {
    const brand = posts.find((p) => p.id === id)?.brandId;
    return brand && brand in kits ? kits[brand] : kit;
  };

  const go = (id: string | null) => {
    setMessage({});
    setCurrent(id);
  };

  /** Saves the words if they changed; false if they couldn't be saved. */
  const saveWords = async (): Promise<boolean> => {
    if (!post || !dirty) return true;
    const saved = await savePostCaption(slug, post.id, post.updatedAt, words);
    if ("error" in saved) {
      setMessage({ error: saved.error });
      return false;
    }
    change(post.id, { caption: words.trim(), updatedAt: saved.updatedAt });
    setTyped(({ [post.id]: _gone, ...others }) => others);
    return true;
  };

  /** Draws slides and sizes photos in this browser, then approves: each is a person's press. */
  const approve = async (ids: string[]) => {
    const problems: string[] = [];
    const ready: string[] = [];
    for (const id of ids) {
      const got = await getReadyToSend(slug, id, kitFor(id));
      if (got.error)
        problems.push(`“${snippet(posts.find((p) => p.id === id)?.caption ?? "")}”: ${got.error}`);
      else ready.push(id);
    }
    if (ready.length === 0) return { approved: [] as string[], problems };
    const result = await approvePosts(slug, ready, null);
    if (result.error) return { approved: [], problems: [...problems, result.error] };
    const skippedIds = new Set((result.skipped ?? []).map((s) => s.id));
    for (const skip of result.skipped ?? []) {
      problems.push(
        `“${snippet(posts.find((p) => p.id === skip.id)?.caption ?? "")}”: ${skip.reason}`,
      );
    }
    const approved = ready.filter((id) => !skippedIds.has(id));
    for (const id of approved) change(id, { state: "scheduled" });
    return { approved, problems };
  };

  const approveThis = async () => {
    if (!post || post.state !== "to_review" || busy) return;
    setBusy("approve");
    setMessage({});
    try {
      if (!(await saveWords())) return;
      const { approved, problems } = await approve([post.id]);
      if (approved.length) {
        const after = new Set(dealtWith).add(post.id);
        setMessage({ ok: "Approved. It goes out at its time." });
        setCurrent(nextToReview(order, post.id, after));
        router.refresh();
      } else setMessage({ error: problems.join(" ") });
    } finally {
      setBusy(null);
    }
  };

  const approveRest = async () => {
    if (busy || rest.length === 0) return;
    setBusy("rest");
    setMessage({});
    try {
      if (!(await saveWords())) return;
      const { approved, problems } = await approve(rest);
      const n = approved.length;
      setMessage({
        ok: n ? `${n} post${n === 1 ? "" : "s"} approved. Each goes out at its time.` : undefined,
        error: problems.length
          ? `${problems.length} couldn't be approved. ${problems.join(" ")}`
          : undefined,
      });
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const writeAgain = async () => {
    if (!post || !post.drafted || post.state !== "to_review" || busy) return;
    if (
      dirty &&
      !window.confirm("Claude will write new words over the ones you changed. Go ahead?")
    )
      return;
    setBusy("redraft");
    setMessage({});
    try {
      const got = await redraftInPlace(slug, post.id, post.updatedAt);
      if ("error" in got) {
        setMessage({ error: got.error });
        return;
      }
      change(post.id, { caption: got.caption, slides: got.slides, updatedAt: got.updatedAt });
      setTyped(({ [post.id]: _gone, ...others }) => others);
      setMessage({ ok: "Written again. The earlier words are kept on the post's own page." });
    } finally {
      setBusy(null);
    }
  };

  const saveOnly = async () => {
    if (busy) return;
    setBusy("save");
    setMessage({});
    try {
      if (await saveWords()) setMessage({ ok: "Saved." });
    } finally {
      setBusy(null);
    }
  };

  const sendBack = async () => {
    if (!post || busy) return;
    setBusy("back");
    setMessage({});
    try {
      if (!(await saveWords())) return;
      const got = await sendBackInPlace(slug, post.id, backNote);
      if (got.error) {
        setMessage({ error: got.error });
        return;
      }
      change(post.id, { state: "sent_back", note: backNote.trim() });
      setBackNote("");
      setMessage({ ok: "Sent back with your note." });
      setCurrent(nextToReview(order, post.id, new Set(dealtWith).add(post.id)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const skip = () => {
    if (!post) return;
    const after = new Set(skipped).add(post.id);
    setSkipped(after);
    const dealt = new Set(dealtWith).add(post.id);
    go(nextToReview(order, post.id, dealt) ?? post.id);
  };
  const back = () => {
    const before = previousInOrder(order, current);
    if (before) go(before);
  };
  const editorHref = post ? `/w/${slug}/social/${post.id}` : null;

  // Keys, while not typing: A approve, R write again, S or → skip, ← back, E open the editor.
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (target &&
          (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)))
      )
        return;
      const key = event.key.toLowerCase();
      if (key === "a" && canApprove) void approveThis();
      else if (key === "r" && canWrite) void writeAgain();
      else if (key === "s" || key === "arrowright") skip();
      else if (key === "arrowleft") back();
      else if (key === "e" && editorHref) router.push(editorHref);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  });

  const byDay = useMemo(() => {
    const out = new Map<string, MonthPost[]>();
    for (const p of [...posts].sort((a, b) => a.when.localeCompare(b.when))) {
      out.set(p.day, [...(out.get(p.day) ?? []), p]);
    }
    return out;
  }, [posts]);
  const counts = posts.reduce(
    (n, p) => ({ ...n, [p.state]: (n[p.state] ?? 0) + 1 }),
    {} as Partial<Record<ReviewState, number>>,
  );
  const position = post ? order.indexOf(post.id) : -1;
  const editable = !!post && post.state === "to_review" && canWrite;
  const postKit = post ? kitFor(post.id) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href={earlier} aria-label="The month before">
            ‹
          </Link>
        </Button>
        <h2 className="text-title">{monthWords}</h2>
        <Button asChild variant="ghost" size="sm">
          <Link href={later} aria-label="The month after">
            ›
          </Link>
        </Button>
        <p className="text-muted-foreground text-meta">
          {order.length === 0
            ? "No drafts to go through this month."
            : left.length === 0
              ? `All ${order.length} drafts gone through.`
              : `${order.length - left.length} of ${order.length} drafts gone through`}
          {counts.scheduled ? ` · ${counts.scheduled} approved` : ""}
          {counts.out ? ` · ${counts.out} posted` : ""}
        </p>
        {canApprove && rest.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={!!busy}
            onClick={() => void approveRest()}
          >
            {busy === "rest" ? "Approving…" : `Approve the rest (${rest.length})`}
          </Button>
        )}
      </div>

      {message.ok && <FormMessage kind="success">{message.ok}</FormMessage>}
      {message.error && <FormMessage>{message.error}</FormMessage>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardContent className="flex flex-col gap-4 pt-6">
            {!post ? (
              <div className="flex flex-col gap-2 py-8 text-center">
                <p className="text-title-sm">Nothing to go through for {monthWords}.</p>
                <p className="text-muted-foreground">
                  Drafts the monthly run writes, or ones you start, show up here on their day.{" "}
                  <Link href={`/w/${slug}/social/plan`} className="text-link hover:underline">
                    See your content plan
                  </Link>
                  .
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STATE_TONE[post.state]}>
                    {post.state === "to_review" && post.waiting
                      ? "Waiting for review"
                      : STATE_WORDS[post.state]}
                  </Badge>
                  <span className="text-label">{post.whenWords}</span>
                  {post.brandName && (
                    <span className="text-muted-foreground text-meta">{post.brandName}</span>
                  )}
                  {position >= 0 && (
                    <span className="text-muted-foreground text-meta ml-auto">
                      {position + 1} of {order.length}
                    </span>
                  )}
                </div>

                {post.slides && postKit ? (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {post.slides.slides.map((slide, i) => (
                      <SlidePreview
                        key={`${post.id}-${post.updatedAt}-${i}`}
                        slide={slide}
                        format={post.slides!.format}
                        kit={postKit}
                        width={160}
                      />
                    ))}
                  </div>
                ) : post.slides ? (
                  <p className="text-muted-foreground text-meta">
                    {post.slides.slides.length} slides. Set up your brand kit to see them here.
                  </p>
                ) : null}
                {post.photos.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {post.photos.map((photo) =>
                      photo.video ? (
                        <video
                          key={photo.url}
                          src={photo.url}
                          muted
                          controls
                          preload="metadata"
                          className="border-border h-40 shrink-0 rounded-md border"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- a user upload on another host
                        <img
                          key={photo.url}
                          src={photo.url}
                          alt=""
                          className="border-border size-40 shrink-0 rounded-md border object-cover"
                        />
                      ),
                    )}
                  </div>
                )}

                {post.state === "sent_back" && post.note && (
                  <p className="bg-note font-read rounded-md px-3 py-2 text-sm">{post.note}</p>
                )}

                {editable ? (
                  <textarea
                    aria-label="The post's words"
                    value={words}
                    onChange={(event) => setWords(event.target.value)}
                    rows={8}
                    maxLength={2200}
                    className={textarea}
                  />
                ) : (
                  <p className="font-read text-read whitespace-pre-wrap">
                    {post.caption || "No words, just the photos."}
                  </p>
                )}

                {editable && (
                  <div className="flex flex-wrap items-center gap-2">
                    {canApprove && (
                      <Button disabled={!!busy} onClick={() => void approveThis()}>
                        {busy === "approve" ? "Approving…" : "Approve"}
                      </Button>
                    )}
                    {dirty && (
                      <Button variant="outline" disabled={!!busy} onClick={() => void saveOnly()}>
                        {busy === "save" ? "Saving…" : "Save the words"}
                      </Button>
                    )}
                    {post.drafted && (
                      <Button variant="outline" disabled={!!busy} onClick={() => void writeAgain()}>
                        {busy === "redraft" ? "Writing…" : "Write it again"}
                      </Button>
                    )}
                    <Button variant="ghost" disabled={!!busy} onClick={skip}>
                      Skip for now
                    </Button>
                    {editorHref && (
                      <Button asChild variant="ghost">
                        <Link href={editorHref}>Change photos or time</Link>
                      </Button>
                    )}
                    {canApprove && post.waiting && !sendingBack && (
                      <Button
                        variant="ghost"
                        disabled={!!busy}
                        onClick={() => setSendingBack(true)}
                      >
                        Send back
                      </Button>
                    )}
                  </div>
                )}
                {editable && sendingBack && (
                  <div className="flex flex-col gap-2">
                    <textarea
                      aria-label="What should change?"
                      placeholder="What should change?"
                      value={backNote}
                      onChange={(event) => setBackNote(event.target.value)}
                      rows={2}
                      maxLength={1000}
                      className={textarea}
                    />
                    <div className="flex gap-2">
                      <Button variant="outline" disabled={!!busy} onClick={() => void sendBack()}>
                        {busy === "back" ? "Sending back…" : "Send it back"}
                      </Button>
                      <Button variant="ghost" onClick={() => setSendingBack(false)}>
                        Never mind
                      </Button>
                    </div>
                  </div>
                )}
                {!editable && editorHref && (
                  <div className="flex flex-wrap gap-2">
                    <Button asChild variant="outline">
                      <Link href={editorHref}>Open it</Link>
                    </Button>
                    {left.length > 0 && (
                      <Button
                        variant="ghost"
                        onClick={() => go(nextToReview(order, null, dealtWith))}
                      >
                        Next draft to go through
                      </Button>
                    )}
                  </div>
                )}
                {editable && !canApprove && (
                  <p className="text-muted-foreground text-meta">
                    {reviewRequired
                      ? "An approver schedules these. Change what you like; they'll see it."
                      : "Only owners and admins approve here. Open it to schedule it yourself."}
                  </p>
                )}
                <p className="text-muted-foreground text-tiny max-md:hidden">
                  Keys: {canApprove ? "A approve · " : ""}
                  {canWrite ? "R write it again · " : ""}S or → skip · ← back · E open
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="grid grid-cols-7 gap-1" role="grid" aria-label={monthWords}>
              {WEEKDAYS.map((d) => (
                <div key={d} className="text-muted-foreground text-tiny text-center">
                  {d}
                </div>
              ))}
              {monthWeeks(month)
                .flat()
                .map((day, i) =>
                  day ? (
                    <div
                      key={day}
                      className={`border-border flex min-h-16 flex-col gap-0.5 rounded-md border p-1 ${day === today ? "ring-foreground/40 ring-2" : ""}`}
                    >
                      <span className="text-muted-foreground text-tiny">
                        {Number(day.slice(8))}
                      </span>
                      {(byDay.get(day) ?? []).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => go(p.id)}
                          title={`${STATE_WORDS[p.state]}: ${snippet(p.caption)}`}
                          className={`text-tiny truncate rounded-sm px-1 text-left ${
                            {
                              to_review: "bg-ochre-soft text-ochre-text",
                              sent_back: "bg-brick-soft text-brick",
                              scheduled: "bg-mint-soft text-mint-ink",
                              out: "bg-sunken text-muted-foreground",
                              failed: "bg-brick-soft text-brick",
                            }[p.state]
                          } ${p.id === current ? "ring-foreground ring-2" : ""} ${skipped.has(p.id) && p.state === "to_review" ? "opacity-60" : ""}`}
                        >
                          <span className="sr-only">{STATE_WORDS[p.state]}: </span>
                          {snippet(p.caption)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div key={`blank-${i}`} />
                  ),
                )}
            </div>
            <div className="text-tiny text-muted-foreground mt-3 flex flex-wrap gap-3">
              <span>
                <span className="bg-ochre-soft mr-1 inline-block size-2 rounded-full" />
                To review
              </span>
              <span>
                <span className="bg-mint-soft mr-1 inline-block size-2 rounded-full" />
                Approved
              </span>
              <span>
                <span className="bg-brick-soft mr-1 inline-block size-2 rounded-full" />
                Sent back or didn&apos;t post
              </span>
              <span>
                <span className="bg-sunken mr-1 inline-block size-2 rounded-full" />
                Posted
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
