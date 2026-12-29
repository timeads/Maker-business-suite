"use client";

import { useEffect, useRef } from "react";
import { getBrowserClient } from "@/lib/supabase/browser";
import { finishUpload, startUpload } from "../../(app)/social/actions";

type Sent = { ok: true } | { error: string };
/** What the studio's page finds on the window around it (`host` in `render/studio/index.html`). */
type StudioHost = { send?: (film: Blob, title: string) => Promise<Sent> };

/** One recording into Assets: a one-time link, straight to storage, then checked on the server. */
async function sendToAssets(slug: string, film: Blob, title: string): Promise<Sent> {
  // The recorder's type names its codecs too; storage and the checks want the plain one.
  const type = film.type.split(";")[0];
  const started = await startUpload(slug, [{ type, size: film.size }]);
  if ("error" in started) return started;
  const ticket = started.tickets[0];
  const { error } = await getBrowserClient()
    .storage.from("social")
    .uploadToSignedUrl(ticket.path, ticket.token, new Blob([film], { type }), {
      contentType: type,
    });
  if (error) return { error: "That didn't upload. Check your connection and try again." };
  const filed = await finishUpload(slug, [{ path: ticket.path, title }], null, "recording");
  return "error" in filed ? filed : { ok: true };
}

export function StudioFrame({
  slug,
  name,
  canSend,
}: {
  slug: string;
  name: string;
  canSend: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    // The studio looks for its host as it opens, so the host is there before the page is asked for.
    const holder = window as Window & { studioHost?: StudioHost };
    holder.studioHost = canSend ? { send: (film, title) => sendToAssets(slug, film, title) } : {};
    if (frame.current && !frame.current.src) frame.current.src = `/w/${slug}/studio/index.html`;
    return () => {
      delete holder.studioHost;
    };
  }, [slug, canSend]);
  return (
    <iframe
      ref={frame}
      title={name}
      allow="autoplay; fullscreen; screen-wake-lock; clipboard-write"
      className="min-h-0 w-full flex-1 border-0"
    />
  );
}
