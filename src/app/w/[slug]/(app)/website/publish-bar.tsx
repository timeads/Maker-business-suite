"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StatusKey, StatusView } from "@/lib/website/types";
import { cn } from "@/lib/utils";
import { previewSite, publishSite, rebuildSite, siteStatus } from "./actions";
import { flushAllSaves, onDraftChanged } from "./use-autosave";

const TONE: Record<StatusKey, BadgeTone> = {
  published: "good",
  unpublished: "waiting",
  preview_building: "open",
  preview_ready: "open",
  publishing: "open",
  live: "good",
};

const POLL_MS = 10_000;

type Said = { kind: "error" | "hook"; text: string; retry?: "publish" | "preview" } | null;

/** The preview address at one page of the site ("/" or "/press"); null when it can't be read. */
export function previewAt(previewUrl: string | null, pagePath?: string): string | null {
  if (!previewUrl) return null;
  if (!pagePath) return previewUrl;
  try {
    return new URL(pagePath, previewUrl).toString();
  } catch {
    return previewUrl;
  }
}

/**
 * The one bar on every Website page: Preview, Publish, and where the site
 * stands. The status is the server's (`siteStatus`), asked again every ten
 * seconds while a build is on its way, when the window comes back into view
 * and shortly after the draft changes. Preview and Publish save what is
 * waiting first. On a phone the bar sits above the tab bar.
 *
 * When the preview address is a live preview server (`livePreview`: it draws
 * the draft on request), Preview just opens it, at `pagePath` when the bar is
 * on a page's editor, in a new tab: no hook is called and nothing builds.
 */
export function PublishBar({
  slug,
  canManage,
  pagePath,
}: {
  slug: string;
  canManage: boolean;
  /** The site page being edited ("/" or "/press"), so Preview opens there. */
  pagePath?: string;
}) {
  const [view, setView] = useState<StatusView | null>(null);
  const [said, setSaid] = useState<Said>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [pending, start] = useTransition();
  const [doing, setDoing] = useState<"publish" | "preview" | null>(null);
  const asking = useRef(false);

  const refresh = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      const next = await siteStatus(slug);
      if ("error" in next) {
        setCheckFailed(true);
      } else {
        setView(next);
        setCheckFailed(false);
      }
    } catch {
      setCheckFailed(true);
    } finally {
      asking.current = false;
    }
  }, [slug]);

  // First look, and again whenever the window comes back.
  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const again = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearTimeout(first);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [refresh]);

  // While something is building, keep asking.
  const building = view?.key === "preview_building" || view?.key === "publishing";
  useEffect(() => {
    if (!building) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [building, refresh]);

  // A draft change: "Unpublished changes" soon after, without asking on every key.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = onDraftChanged(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 1500);
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  // After a build hook failed: call the hook again, and nothing else (no new version).
  const retry = (what: "publish" | "preview") => {
    setSaid(null);
    setDoing(what);
    start(async () => {
      try {
        const result = await rebuildSite(slug, what);
        if ("error" in result) setSaid({ kind: "hook", text: result.error, retry: what });
      } catch {
        setSaid({
          kind: "error",
          text: "We couldn't reach the server. Check your connection, then try again.",
        });
      } finally {
        setDoing(null);
        await refresh();
      }
    });
  };

  const run = (what: "publish" | "preview") => {
    setSaid(null);
    setDoing(what);
    start(async () => {
      try {
        const saved = await flushAllSaves();
        if (!saved) {
          setSaid({
            kind: "error",
            text: "Some of your changes haven't saved yet. Fix what's marked below, then try again.",
          });
          return;
        }
        const result = what === "publish" ? await publishSite(slug) : await previewSite(slug);
        if ("error" in result) {
          setSaid({ kind: "error", text: result.error });
        } else if (result.hookFailed) {
          setSaid({ kind: "hook", text: result.message, retry: what });
        }
      } catch {
        setSaid({
          kind: "error",
          text: "We couldn't reach the server. Check your connection, then try again.",
        });
      } finally {
        setDoing(null);
        await refresh();
      }
    });
  };

  const connected = Boolean(view?.liveUrl && view.publishHookSet);
  const live = Boolean(view?.livePreview && view.previewUrl);
  const previewConnected = live || Boolean(view?.previewUrl && view.previewHookSet);
  const previewHref = previewAt(view?.previewUrl ?? null, pagePath);
  // Nothing waiting to go out: say so, and still offer the preview.
  const allPublished = Boolean(
    view && !view.unpublished && (view.key === "published" || view.key === "live"),
  );
  const settingsHref = `/w/${slug}/settings/website`;
  // The last build call failed and nothing newer has been said.
  const lastHookFailed = Boolean(view?.lastHook && !view.lastHook.ok) && !said;

  return (
    <>
      <div
        role="region"
        aria-label="Preview and publish"
        className={cn(
          "border-border bg-card z-20 flex flex-col gap-2 rounded-xl border px-4 py-3 shadow-sm print:hidden",
          "md:sticky md:top-2",
          "max-md:fixed max-md:inset-x-2 max-md:bottom-[calc(4rem+env(safe-area-inset-bottom))]",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p
            className="text-body flex min-w-0 flex-wrap items-center gap-2"
            role="status"
            aria-live="polite"
          >
            {view ? (
              <>
                <Badge tone={TONE[view.key]}>
                  {allPublished ? "All changes published" : view.words}
                </Badge>
                {view.key === "preview_ready" && previewHref && (
                  <a
                    href={previewHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link font-semibold hover:underline"
                  >
                    Open the preview<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
                {view.key === "preview_building" && (
                  <span className="text-muted-foreground text-meta">About 2 minutes</span>
                )}
                {allPublished && view.canOpenPreview && previewHref && (
                  <a
                    href={previewHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link font-semibold hover:underline"
                  >
                    Open preview<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
                {view.key === "live" && view.liveUrl && (
                  <a
                    href={view.liveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link font-semibold hover:underline"
                  >
                    See your site<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
              </>
            ) : (
              <span className="text-muted-foreground">
                {checkFailed ? "We couldn't check your site just now." : "Checking your site…"}
              </span>
            )}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {live && previewHref ? (
              // A live preview server already shows the draft: open it, save what's waiting.
              <Button asChild variant="outline" size="sm">
                <a
                  href={previewHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void flushAllSaves()}
                >
                  Preview<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending || !view || !previewConnected}
                aria-disabled={pending || !view || !previewConnected}
                title={view && !previewConnected ? "Your preview isn't connected yet" : undefined}
                onClick={() => run("preview")}
              >
                {doing === "preview" ? "Starting…" : "Preview"}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={pending || !view}
              aria-disabled={pending || !view}
              onClick={() => run("publish")}
            >
              {doing === "publish" ? "Publishing…" : "Publish"}
            </Button>
          </div>
        </div>

        {view?.note && <p className="text-muted-foreground text-meta">{view.note}</p>}

        {said?.kind === "error" && (
          <p role="alert" className="text-brick text-meta">
            {said.text}
          </p>
        )}
        {(said?.kind === "hook" || lastHookFailed) && (
          <div role="alert" className="flex flex-wrap items-center gap-2">
            <span className="text-brick text-meta">
              {said?.kind === "hook" && said.text
                ? said.text
                : view?.lastHook?.kind === "preview"
                  ? "Your preview didn't start building. Try again."
                  : "Your site didn't start rebuilding. Try again."}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                retry(said?.retry ?? (view?.lastHook?.kind === "preview" ? "preview" : "publish"))
              }
            >
              Try again
            </Button>
          </div>
        )}

        {view && (!connected || !previewConnected) && (
          <p className="text-muted-foreground text-meta">
            {!connected
              ? "Your site isn't connected yet, so publishing saves a version but your site won't rebuild by itself."
              : "Your preview isn't connected yet."}{" "}
            {canManage ? (
              <Link href={settingsHref} className="text-link font-semibold hover:underline">
                Connect it in Settings → Website
              </Link>
            ) : (
              "Ask an owner or admin to connect your site."
            )}
          </p>
        )}
      </div>
      {/* Room at the end of the page on a phone, so the bar never covers the last field. */}
      <PhoneRoom />
    </>
  );
}

function PhoneRoom() {
  return <div aria-hidden className="order-last h-28 md:hidden" />;
}
