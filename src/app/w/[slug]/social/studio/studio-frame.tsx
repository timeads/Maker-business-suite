"use client";

import { unstable_isUnrecognizedActionError as isOldPage } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { getBrowserClient } from "@/lib/supabase/browser";
import { designKeeper, type DesignKeeper } from "@/lib/social/design-keeper";
import { openDesigns, type UnwellLink } from "@/lib/social/unwell-account";
import { finishUpload, startUpload } from "../../(app)/social/actions";
import {
  composeStudioClips,
  draftStudioFilm,
  keepStudioDoc,
  loadStudioKept,
  type KeptDoc,
} from "./actions";

type Sent = { ok: true } | { error: string };
type Drafted = { ok: true; url: string } | { error: string };
/** The brand the workspace's apps are for, as the studio draws with it. `logo` is a picture as text. */
type StudioBrand = { name: string; colors: string[] | null; logo?: string };
/** What the studio's page finds on the window around it (`host` in `render/studio/index.html`). */
type StudioHost = {
  send?: (film: Blob, title: string) => Promise<Sent>;
  draft?: (
    film: Blob,
    about: { title: string; caption: string; cover: number },
  ) => Promise<Drafted>;
  /** "Ask Claude" under Sound: tracks written from a description, as recipes the studio plays. */
  compose?: (wanted: {
    ask: string;
    from?: string;
  }) => Promise<{ clips: string[] } | { error: string }>;
  brand?: StudioBrand;
  use?: (name: string) => unknown;
  designs?: DesignKeeper;
  /** The person's own Unwell account, for My designs only: signed in to here, never in the studio. */
  account?: UnwellLink;
};

/**
 * What to say when a send stops before it has an answer. A page left open across an update can
 * be too old for the server to understand, and that isn't the person's connection.
 */
async function orSay<T>(
  send: () => Promise<T>,
  old = "The app was updated while this page was open. Your film is kept in Takes: reload the page, then send it from there.",
  lost = "That didn't send. Your film is kept in Takes. Check your connection and try again.",
): Promise<T | { error: string }> {
  try {
    return await send();
  } catch (error) {
    return { error: isOldPage(error) ? old : lost };
  }
}

/** One recording to storage: a one-time link, then straight there. What arrived is checked after. */
async function upload(slug: string, film: Blob): Promise<{ path: string } | { error: string }> {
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
  return { path: ticket.path };
}

async function sendToAssets(slug: string, film: Blob, title: string): Promise<Sent> {
  const sent = await upload(slug, film);
  if ("error" in sent) return sent;
  const filed = await finishUpload(slug, [{ path: sent.path, title }], null, "recording");
  return "error" in filed ? filed : { ok: true };
}

/** The logo as a small PNG in text, so the studio (which fetches nothing) can draw it. */
async function logoText(address: string): Promise<string | undefined> {
  try {
    const picture = new Image();
    picture.crossOrigin = "anonymous";
    picture.src = address;
    await picture.decode();
    for (const most of [640, 420, 260]) {
      const k = Math.min(1, most / Math.max(picture.naturalWidth, picture.naturalHeight, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(picture.naturalHeight * k));
      canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const text = canvas.toDataURL("image/png");
      if (text.length < 300_000) return text;
    }
  } catch {
    // No logo then; the person can still add one there.
  }
  return undefined;
}

/**
 * The studio keeps a person's scenes and films through a small store of documents under
 * `data/users/<them>/lists/<list>`. Here that is `social_studio_kept`, which only ever answers
 * for the person signed in.
 */
function keeper(slug: string) {
  const listOf = (path: string) => /\/lists\/([a-z]+)(?:\/(.+))?$/.exec(path);
  return {
    collection: (path: string) => ({
      onSnapshot(
        tell: (all: { docs: { id: string; data: () => Record<string, unknown> }[] }) => void,
        trouble?: () => void,
      ) {
        const list = listOf(path)?.[1] ?? "";
        let over = false;
        const read = () =>
          loadStudioKept(slug, list).then(
            (rows: KeptDoc[] | null) => {
              if (over) return;
              if (!rows) return trouble?.();
              tell({ docs: rows.map((row) => ({ id: row.id, data: () => row.body })) });
            },
            () => trouble?.(),
          );
        void read();
        // Coming back to this window is when another device may have changed something.
        let last = Date.now();
        const back = () => {
          if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
          last = Date.now();
          void read();
        };
        document.addEventListener("visibilitychange", back);
        return () => {
          over = true;
          document.removeEventListener("visibilitychange", back);
        };
      },
    }),
    doc(path: string) {
      const [, list = "", id = ""] = listOf(path) ?? [];
      const put = async (body: Record<string, unknown> | null) => {
        // A plain copy: what the studio hands over belongs to its own window.
        const plain = body && (JSON.parse(JSON.stringify(body)) as Record<string, unknown>);
        if (!(await keepStudioDoc(slug, list, id, plain))) throw new Error("not kept");
      };
      return { set: put, delete: () => put(null) };
    },
  };
}

export function StudioFrame({
  slug,
  who,
  name,
  canSend,
  brand,
}: {
  slug: string;
  /** This person in this workspace, as one word: what they add in the studio is kept under it. */
  who: string;
  name: string;
  canSend: boolean;
  brand: { name: string; colors: string[] | null; logoUrl: string | null };
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Connecting an Unwell account, or leaving one, opens the studio again with the other list.
  const [turn, setTurn] = useState(0);
  const opened = useRef(-1);
  const { name: brandName, colors, logoUrl } = brand;
  const inks = colors?.join();
  useEffect(() => {
    // The studio looks for its host as it opens, so the host is there before the page is asked for.
    const holder = window as Window & { studioHost?: StudioHost };
    const own: StudioBrand = { name: brandName, colors: inks ? inks.split(",") : null };
    if (logoUrl) void logoText(logoUrl).then((logo) => Object.assign(own, logo ? { logo } : {}));
    const store = keeper(slug);
    const host: StudioHost = {
      ...(own.colors || logoUrl ? { brand: own } : {}),
      ...(canSend
        ? {
            send: (film, title) => orSay(() => sendToAssets(slug, film, title)),
            draft: (film, about) =>
              orSay(async () => {
                const sent = await upload(slug, film);
                return "error" in sent
                  ? sent
                  : await draftStudioFilm(slug, {
                      path: sent.path,
                      title: about.title,
                      caption: about.caption,
                      cover: about.cover,
                    });
              }),
            compose: (wanted) =>
              orSay(
                // A plain copy: what the studio hands over belongs to its own window.
                () =>
                  composeStudioClips(slug, {
                    ask: String(wanted.ask),
                    ...(wanted.from ? { from: String(wanted.from) } : {}),
                  }),
                "The app was updated while this page was open. Reload the page, then ask again.",
                "That didn't work. Check your connection and try again.",
              ),
            use: (what) => (what === "db" ? store : what === "user" ? { id: () => "me" } : null),
          }
        : {}),
    };
    let over = false;
    let stop: (() => void) | null = null;
    const open = () => {
      holder.studioHost = host;
      // Only for that: anything else changing around it must not stop what someone is making.
      if (!frame.current || opened.current === turn) return;
      opened.current = turn;
      frame.current.src = `/w/${slug}/studio/index.html`;
    };
    if (canSend) {
      const kept = designKeeper(slug, who);
      void openDesigns(who, kept, () => setTurn((n) => n + 1)).then(
        (got) => {
          if (over) return got.stop();
          stop = got.stop;
          Object.assign(host, { designs: got.designs, account: got.account });
          open();
        },
        () => {
          if (over) return kept.stop();
          stop = kept.stop;
          Object.assign(host, { designs: kept });
          open();
        },
      );
    } else open();
    return () => {
      over = true;
      delete holder.studioHost;
      stop?.();
    };
  }, [slug, who, canSend, brandName, inks, logoUrl, turn]);
  return (
    <iframe
      ref={frame}
      title={name}
      allow="autoplay; fullscreen; screen-wake-lock; clipboard-write"
      className="min-h-0 w-full flex-1 border-0"
    />
  );
}
