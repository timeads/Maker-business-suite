"use client";

import Link from "next/link";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ExternalLink, Monitor, RotateCw, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { previewBus } from "@/lib/website/preview-bus";
import {
  framePath,
  parseIncoming,
  previewOrigin,
  reloadMessage,
  showMessage,
} from "@/lib/website/preview-messages";
import { cn } from "@/lib/utils";

/** How long a frame may take to say it loaded before we say we couldn't show it. */
const LOAD_TIMEOUT_MS = 12_000;
/** Saves come in bursts; the site is asked to reload once they settle. */
const RELOAD_DEBOUNCE_MS = 300;
/** The width the site is laid out at in "Desktop", scaled down to fit. */
const DESKTOP_WIDTH = 1100;
/** The width of "Phone". */
const PHONE_WIDTH = 390;

type Width = "phone" | "desktop";

const noSubscribe = () => () => {};

/** Our own origin, known only in the browser (null while rendering on the server). */
function useAppOrigin(): string | null {
  return useSyncExternalStore(
    noSubscribe,
    () => window.location.origin,
    () => null,
  );
}

/**
 * The live preview pane (docs/website-v2.md, "Live preview pane"): the
 * workspace's preview address framed at the page being edited, with a phone /
 * desktop toggle. After each saved change it asks the site to reload, opening
 * a section card asks it to show that section, and a section clicked in the
 * site opens its card (`previewBus`). Messages go only to the preview's exact
 * origin and are taken only from it, from our own frame. If the frame can't
 * load, one line says so; the editor beside it is never held up.
 */
export function LivePreview({
  previewUrl,
  pagePath,
  className,
  settingsHref,
  canSetUp = false,
}: {
  previewUrl: string | null;
  /** "" for home, else the page's slug. */
  pagePath: string;
  className?: string;
  /** Settings → Website, where the preview address is set. */
  settingsHref?: string;
  /** Whether this person can set the preview address (owners and admins). */
  canSetUp?: boolean;
}) {
  const [width, setWidth] = useState<Width>("desktop");
  const [attempt, setAttempt] = useState(0);
  const appOrigin = useAppOrigin();

  const hasAddress = Boolean(previewUrl?.trim());
  const origin = previewOrigin(previewUrl);
  const src = framePath(previewUrl, pagePath);
  // A preview address on our own origin would let a framed page with scripts
  // and same-origin reach into the app, so it's never framed.
  const usable = Boolean(origin && src && appOrigin && origin !== appOrigin);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (!hasAddress) {
    return (
      <div className={cn("bg-surface flex flex-col rounded-2xl p-4", className)}>
        <p className="text-meta text-muted-foreground">
          {canSetUp ? (
            <>
              Add your preview address in{" "}
              {settingsHref ? (
                <Link href={settingsHref} className="text-link underline-offset-2 hover:underline">
                  Settings → Website
                </Link>
              ) : (
                "Settings → Website"
              )}{" "}
              to see your site here as you edit.
            </>
          ) : (
            "Your site will show here once an owner or admin adds its preview address in Settings → Website."
          )}
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "bg-surface border-border flex min-h-0 flex-col overflow-hidden rounded-2xl border",
        className,
      )}
    >
      <div
        role="toolbar"
        aria-label="Preview"
        className="border-border flex flex-wrap items-center gap-1 border-b px-2 py-1.5"
      >
        <div role="group" aria-label="Width" className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={width === "phone" ? "secondary" : "ghost"}
            aria-pressed={width === "phone"}
            onClick={() => setWidth("phone")}
          >
            <Smartphone aria-hidden />
            Phone
          </Button>
          <Button
            type="button"
            size="sm"
            variant={width === "desktop" ? "secondary" : "ghost"}
            aria-pressed={width === "desktop"}
            onClick={() => setWidth("desktop")}
          >
            <Monitor aria-hidden />
            Desktop
          </Button>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={retry}
            disabled={!usable}
            aria-label="Reload the preview"
          >
            <RotateCw aria-hidden />
            Reload
          </Button>
          {usable && src ? (
            <Button asChild size="sm" variant="ghost">
              <a href={src} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden />
                Open in a new tab
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      {appOrigin === null ? (
        // Rendering on the server: the frame comes once we're in the browser.
        <div className="bg-sunken min-h-0 flex-1" />
      ) : usable && origin && src ? (
        <PreviewFrame
          key={`${src}|${attempt}`}
          src={src}
          origin={origin}
          width={width}
          onRetry={retry}
        />
      ) : (
        <CouldNotShow
          onRetry={null}
          settingsHref={canSetUp ? settingsHref : undefined}
          detail={
            origin && origin === appOrigin
              ? "Your preview address can't be this app's own address."
              : "The preview address needs to start with https://."
          }
        />
      )}
    </div>
  );
}

function CouldNotShow({
  onRetry,
  settingsHref,
  detail,
}: {
  onRetry: (() => void) | null;
  settingsHref?: string;
  detail?: string;
}) {
  return (
    <div className="bg-sunken flex min-h-0 flex-1 items-start p-4" role="status">
      <p className="text-meta text-muted-foreground">
        We couldn&apos;t show your site here. It may not allow being shown in this app, or it may be
        down.{detail ? ` ${detail}` : null}{" "}
        {onRetry ? (
          <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
        {settingsHref ? (
          <Link href={settingsHref} className="text-link underline-offset-2 hover:underline">
            Settings → Website
          </Link>
        ) : null}
      </p>
    </div>
  );
}

/**
 * One frame of the preview at one address. A new address or "Try again"
 * mounts a fresh one (the parent's key), so its state starts over.
 */
function PreviewFrame({
  src,
  origin,
  width,
  onRetry,
}: {
  src: string;
  origin: string;
  width: Width;
  onRetry: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const loadedRef = useRef(false);
  const pendingShow = useRef<string | null>(null);
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);

  const post = useCallback(
    (message: object) => {
      const target = frameRef.current?.contentWindow;
      if (!target) return;
      // Only ever to the preview's own origin: if the frame has gone somewhere
      // else, the browser drops the message.
      target.postMessage(message, origin);
    },
    [origin],
  );

  // The size of the space the frame sits in, for scaling the desktop view.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width: w, height: h } = entry.contentRect;
      setStage((prev) =>
        prev && prev.width === w && prev.height === h ? prev : { width: w, height: h },
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A frame that never says it loaded is taken as one that couldn't be shown.
  // The clock starts once the frame is on screen, since a lazy frame out of
  // sight (the phone's Preview tab not open) doesn't load at all.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting) || timer || loadedRef.current) return;
      timer = setTimeout(() => {
        if (!loadedRef.current) setState("failed");
      }, LOAD_TIMEOUT_MS);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Saved changes: ask the site to reload once a burst of saves settles.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = previewBus.on("saved", () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (loadedRef.current) post(reloadMessage());
      }, RELOAD_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [post]);

  // A section card opened: ask the site to show it (once loaded, if not yet).
  useEffect(() => {
    return previewBus.on("show", (section) => {
      const message = showMessage(section);
      if (!message) return;
      if (loadedRef.current) post(message);
      else pendingShow.current = message.section;
    });
  }, [post]);

  // A section clicked in the site: only from the preview's origin, only from
  // this frame's own window, only in the protocol's exact shape.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const frameWindow = frameRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const message = parseIncoming(event, origin);
      if (!message) return;
      previewBus.emit("select", { section: message.section, page: message.page });
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin]);

  function onLoad() {
    loadedRef.current = true;
    setState((s) => (s === "failed" ? s : "loaded"));
    const section = pendingShow.current;
    pendingShow.current = null;
    if (section) {
      const message = showMessage(section);
      if (message) post(message);
    }
  }

  if (state === "failed") return <CouldNotShow onRetry={onRetry} />;

  const scale =
    width === "desktop" && stage && stage.width > 0 && stage.width < DESKTOP_WIDTH
      ? stage.width / DESKTOP_WIDTH
      : 1;
  const frameStyle: CSSProperties =
    width === "phone"
      ? { width: PHONE_WIDTH, maxWidth: "100%" }
      : scale < 1 && stage
        ? {
            width: DESKTOP_WIDTH,
            height: stage.height / scale,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }
        : { width: "100%", height: "100%" };

  return (
    <div
      ref={stageRef}
      className={cn(
        "bg-sunken relative min-h-0 flex-1 overflow-hidden",
        width === "phone" && "flex justify-center py-3",
      )}
    >
      {state === "loading" ? (
        <p className="text-meta text-muted-foreground absolute top-3 left-4" aria-live="polite">
          Loading your site…
        </p>
      ) : null}
      <iframe
        ref={frameRef}
        src={src}
        title="Preview of your site"
        // The frame is the preview's own origin, never ours (checked above), so
        // its scripts keep to it and can't reach this page. No top navigation.
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
        referrerPolicy="no-referrer"
        loading="lazy"
        onLoad={onLoad}
        style={frameStyle}
        className={cn(
          "relative block border-0 bg-white",
          width === "phone" && "border-border rounded-2xl border shadow-sm",
        )}
      />
    </div>
  );
}
