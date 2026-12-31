"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { APP_VERSION, VERSION_CHECK_MS, isNewVersion } from "@/lib/app-version/version";

/**
 * A bar across the top once the app has been updated while this page was
 * open. Its buttons would otherwise point at the old version and fail, so it
 * asks for a reload. It never reloads by itself: a person may be mid-way
 * through something.
 */
export function NewVersionNotice() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (!APP_VERSION) return;
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const body: unknown = await res.json();
        const served = (body as { version?: unknown } | null)?.version;
        if (!stopped && isNewVersion(APP_VERSION, served)) setStale(true);
      } catch {
        // Offline or the server is restarting: ask again later.
      }
    };
    const timer = window.setInterval(check, VERSION_CHECK_MS);
    const onShow = () => void check();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, []);

  if (!stale) return null;
  return (
    <div
      role="status"
      className="bg-ochre-soft text-ochre-text border-ochre/40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm"
    >
      <span>
        The app has been updated since you opened this page. Reload before you send or save
        anything. Replies you&apos;ve started in the help desk are kept.
      </span>
      <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
        Reload now
      </Button>
    </div>
  );
}
