"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ensurePages } from "../page-actions";

/**
 * The first time Pages opens on a workspace with no pages: makes the home
 * page from the site's words (`website_ensure_pages`, a write, so never while
 * the server draws the page), then draws the page again with it.
 */
export function SetUpPages({ slug }: { slug: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    ensurePages(slug)
      .then((done) => {
        if ("error" in done) setError(done.error);
        else router.refresh();
      })
      .catch(() =>
        setError("We couldn't reach the server. Check your connection, then reload the page."),
      );
  }, [slug, router]);

  return error ? (
    <p role="alert" className="text-brick text-meta">
      {error}
    </p>
  ) : (
    <p role="status" className="text-meta text-muted-foreground">
      Setting up your pages…
    </p>
  );
}
