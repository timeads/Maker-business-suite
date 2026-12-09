"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import {
  embeddedPictures,
  pagesFromExport,
  pageTooBig,
  swapPictures,
  type ExportedPage,
} from "@/lib/stitch/export-file";
import { getBrowserClient } from "@/lib/supabase/browser";
import { finishUpload, startUpload } from "../actions";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  chooseStitchStyle,
  dismissStitchDesign,
  importStitchDesigns,
  listStitchStyles,
  listStitchStylesIn,
  requestStitchDesign,
  type StitchAskState,
  type StitchStyleOption,
} from "../../../emails/stitch-actions";

export type StitchStyleState = {
  /** The brand the style is for (the one picked on this page). */
  brandId: string | null;
  brandName: string;
  /** The picked style's name, or null for the brand kit. */
  picked: string | null;
  canChoose: boolean;
};

export type StitchDesignRow = {
  id: string;
  prompt: string;
  status: "queued" | "working" | "ready" | "failed" | "kept";
  title: string;
  problem: string;
  email_id: string | null;
};

/** Ask Stitch for a design, and see the ones it is working on or has finished. */
export function DesignWithStitch({
  slug,
  brandId,
  designs,
  style,
  connected,
}: {
  slug: string;
  brandId: string | null;
  designs: StitchDesignRow[];
  style: StitchStyleState;
  connected: boolean;
}) {
  const router = useRouter();
  const [state, action] = useActionState<StitchAskState, FormData>(
    requestStitchDesign.bind(null, slug),
    {},
  );
  const waiting = designs.some((d) => d.status === "queued" || d.status === "working");
  // While Stitch is drawing, look again every 20 seconds.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(timer);
  }, [waiting, router]);

  return (
    <div className="flex flex-col gap-4">
      {connected && <StylePicker slug={slug} style={style} />}
      {connected ? (
        <form action={action} className="flex flex-col gap-3">
          {brandId && <input type="hidden" name="brand_id" value={brandId} />}
          <label className="flex flex-col gap-1.5">
            <span className="text-xs leading-tight font-semibold">What is this email about?</span>
            <textarea
              name="prompt"
              rows={3}
              required
              minLength={8}
              maxLength={2000}
              placeholder="A spring workshop announcement: three dates in South Philly, a photo of a finished rug, and a button to book."
              className="border-input bg-card rounded-sm border px-3 py-2 text-sm"
            />
          </label>
          <p className="text-muted-foreground text-xs">
            Stitch usually takes a few minutes; you can leave this page and come back.
          </p>
          <FormMessage>{state.error}</FormMessage>
          {state.asked && (
            <p className="text-sm">Asked. It will show up below when Stitch is done.</p>
          )}
          <SubmitButton variant="outline" pendingText="Asking…" className="sm:w-fit">
            Design with Stitch
          </SubmitButton>
        </form>
      ) : (
        <p className="text-sm">
          To ask Stitch from here,{" "}
          <Link href={`/w/${slug}/connections`} className="text-link hover:underline">
            connect Stitch
          </Link>
          . You can still bring in a design you made on Stitch&apos;s site.
        </p>
      )}
      <ImportFromStitch slug={slug} brandId={brandId} />
      {designs.length > 0 && (
        <ul className="divide-border divide-y rounded-lg border">
          {designs.map((d) => (
            <DesignRow key={d.id} slug={slug} design={d} />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * "Bring in a design from Stitch": the page (or zip) Stitch's export gave the
 * person, read here in the browser; only the pages' text is sent.
 */
function ImportFromStitch({ slug, brandId }: { slug: string; brandId: string | null }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [pending, start] = useTransition();
  const bring = (file: File | undefined) => {
    if (!file) return;
    start(async () => {
      setError("");
      setDone("");
      const read = await pagesFromExport(file);
      if ("error" in read) {
        setError(read.error);
        return;
      }
      const pages: ExportedPage[] = [];
      for (const page of read.pages) {
        setDone(read.pages.length > 1 ? `Bringing in “${page.name}”…` : "");
        const moved = await movePictures(slug, page);
        if ("error" in moved) {
          setError(moved.error);
          return;
        }
        if (pageTooBig(moved.html)) {
          setError(
            `“${page.name}” is too big to bring across, even with its pictures moved to your Assets.`,
          );
          return;
        }
        pages.push({ name: page.name, html: moved.html });
      }
      setDone("");
      const result = await importStitchDesigns(slug, brandId, pages);
      if (result.error) setError(result.error);
      if (result.count) {
        setDone(
          result.count === 1
            ? "Brought in. It's in the list below: press “Look at it”."
            : `Brought in ${result.count} designs. They're in the list below.`,
        );
        router.refresh();
      }
    });
  };
  return (
    <div className="bg-muted/40 flex flex-col gap-2 rounded-lg border px-3 py-2.5">
      <p className="text-sm">
        <span className="font-semibold">Made it on Stitch&apos;s site? </span>
        Export the screen&apos;s code there (the HTML file, or the zip Stitch downloads) and bring
        it in here.
      </p>
      <label className="sm:w-fit">
        <span className="sr-only">Choose the file Stitch exported</span>
        <input
          type="file"
          accept=".html,.htm,.zip,text/html,application/zip"
          disabled={pending}
          onChange={(e) => {
            bring(e.target.files?.[0]);
            e.target.value = "";
          }}
          className="text-sm file:mr-3 file:rounded-full file:border file:border-current file:bg-transparent file:px-3 file:py-1 file:text-sm file:font-semibold"
        />
      </label>
      {pending && <p className="text-sm">Bringing it in…</p>}
      <FormMessage>{error}</FormMessage>
      {done && <p className="text-sm">{done}</p>}
    </div>
  );
}

/**
 * Lifts the pictures carried inside a page into Assets (through the same
 * checked upload as any photo) and points the page at them.
 */
async function movePictures(
  slug: string,
  page: ExportedPage,
): Promise<{ html: string } | { error: string }> {
  const pictures = embeddedPictures(page.html);
  if (pictures.length === 0) return { html: page.html };
  const failed = {
    error: "We couldn't move that page's pictures to your Assets. Please try again.",
  };
  const started = await startUpload(
    slug,
    pictures.map((p) => ({ type: p.type, size: p.bytes.length })),
  );
  if ("error" in started) return { error: started.error };
  const storage = getBrowserClient().storage.from("social");
  const items: { path: string; title: string }[] = [];
  const addressOf = new Map<string, string>();
  for (const [n, picture] of pictures.entries()) {
    const ticket = started.tickets[n];
    const { error } = await storage.uploadToSignedUrl(
      ticket.path,
      ticket.token,
      new Blob([picture.bytes as BlobPart], { type: picture.type }),
      { contentType: picture.type },
    );
    if (error) return failed;
    items.push({ path: ticket.path, title: `${page.name || "Stitch design"} picture ${n + 1}` });
    addressOf.set(ticket.path, picture.address);
  }
  const filed = await finishUpload(slug, items, null, "");
  if ("error" in filed) return { error: filed.error };
  const moved = new Map<string, string>();
  for (const file of filed.filed) {
    const address = addressOf.get(file.path);
    if (address) moved.set(address, file.url);
  }
  if (moved.size < pictures.length) return failed;
  return { html: swapPictures(page.html, moved) };
}

function DesignRow({ slug, design }: { slug: string; design: StitchDesignRow }) {
  const [pending, start] = useTransition();
  const label = design.title || design.prompt;
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{label}</p>
        {design.status === "failed" && design.problem && (
          <p className="text-muted-foreground text-xs">{design.problem}</p>
        )}
      </div>
      {design.status === "queued" && <Badge tone="waiting">Waiting for Stitch</Badge>}
      {design.status === "working" && <Badge tone="open">Stitch is drawing it</Badge>}
      {design.status === "failed" && <Badge tone="bad">Didn&apos;t work</Badge>}
      {design.status === "ready" && (
        <Button asChild size="sm" variant="outline">
          <Link href={`/w/${slug}/emails/stitch/${design.id}`}>Look at it</Link>
        </Button>
      )}
      {design.status === "kept" && design.email_id && (
        <Button asChild size="sm" variant="ghost">
          <Link href={`/w/${slug}/emails/${design.email_id}`}>Open the email</Link>
        </Button>
      )}
      {(design.status === "ready" || design.status === "failed" || design.status === "kept") && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => start(() => dismissStitchDesign(slug, design.id))}
        >
          Take off the list
        </Button>
      )}
    </li>
  );
}

/** Which Stitch style the emails are drawn in, and (owners and admins) a way to change it. */
function StylePicker({ slug, style }: { slug: string; style: StitchStyleState }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<StitchStyleOption[] | null>(null);
  const [chosen, setChosen] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [askForLink, setAskForLink] = useState(false);
  const [link, setLink] = useState("");
  const [pending, start] = useTransition();

  const look = () =>
    start(async () => {
      setError("");
      setOpen(true);
      const result = await listStitchStyles(slug);
      if (result.error) setError(result.error);
      setAskForLink(Boolean(result.askForLink));
      setOptions(result.styles ?? []);
    });
  const lookIn = () =>
    start(async () => {
      setError("");
      const result = await listStitchStylesIn(slug, link);
      if (result.error) {
        setError(result.error);
        return;
      }
      const found = result.styles ?? [];
      if (!found.length) {
        setError(
          "That project has no style of its own yet. On Stitch, open the project's design system and save it, then look again.",
        );
        return;
      }
      setOptions((now) => [
        ...found,
        ...(now ?? []).filter((o) => !found.some((f) => f.asset === o.asset)),
      ]);
      setChosen(found[0].asset);
    });
  const save = (pick: StitchStyleOption | null) =>
    start(async () => {
      if (!style.brandId) return;
      setError("");
      const result = await chooseStitchStyle(
        slug,
        style.brandId,
        pick
          ? {
              asset: pick.asset,
              project: pick.project,
              label: pick.projectTitle ? `${pick.name} (in “${pick.projectTitle}”)` : pick.name,
            }
          : null,
      );
      if (result.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });

  return (
    <div className="bg-muted/40 flex flex-col gap-3 rounded-lg border px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-semibold">Stitch style: </span>
          {style.picked ?? `your brand kit${style.brandName ? ` (${style.brandName})` : ""}`}
        </p>
        {style.canChoose && style.brandId && !open && (
          <Button type="button" size="sm" variant="outline" onClick={look} disabled={pending}>
            {pending
              ? "Looking in Stitch…"
              : style.picked
                ? "Change style"
                : "Choose a Stitch style"}
          </Button>
        )}
      </div>
      {!open && (
        <p className="text-muted-foreground text-xs">
          {style.picked
            ? "We copy this style from your Stitch account into our own Stitch project and draw your designs there, so your projects stay as they are."
            : "We make your brand kit's colors, type and voice into a Stitch style and draw with it."}
          {!style.canChoose && " An owner or admin can pick a style you made in Stitch instead."}
        </p>
      )}
      {open && (
        <div className="flex flex-col gap-3">
          {pending && !options && <p className="text-sm">Looking in your Stitch account…</p>}
          {options && options.length === 0 && !error && (
            <p className="text-sm">
              {askForLink
                ? "Stitch didn't show us your styles from here."
                : "We didn't find any styles in your Stitch account. Make one on Stitch (open a project, then its design system), and look again."}
            </p>
          )}
          {options && options.length > 0 && (
            <fieldset className="flex max-h-72 flex-col gap-1 overflow-y-auto">
              <legend className="mb-1 text-xs leading-tight font-semibold">
                Pick the style to draw {style.brandName || "your"} emails in
              </legend>
              {options.map((o) => (
                <label
                  key={o.asset}
                  className="hover:bg-muted flex cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5"
                >
                  <input
                    type="radio"
                    name="stitch-style"
                    value={o.asset}
                    checked={chosen === o.asset}
                    onChange={() => setChosen(o.asset)}
                  />
                  <span
                    aria-hidden
                    className="size-4 shrink-0 rounded-full border"
                    style={o.color ? { background: o.color } : undefined}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{o.name}</span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {[
                        o.projectTitle ? `In “${o.projectTitle}”` : "For your whole account",
                        [o.headlineFont, o.bodyFont].filter(Boolean).join(" and "),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {askForLink && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="stitch-project-link" className="text-sm font-semibold">
                Or paste the link to the Stitch project your style is in
              </label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="stitch-project-link"
                  className="min-w-0 flex-1"
                  placeholder="https://stitch.withgoogle.com/projects/…"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && link.trim()) {
                      e.preventDefault();
                      lookIn();
                    }
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending || !link.trim()}
                  onClick={lookIn}
                >
                  Look in this project
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                Open the project on Stitch and copy the address from the top of your browser.
              </p>
            </div>
          )}
          <FormMessage>{error}</FormMessage>
          <div className="flex flex-wrap gap-2">
            {error && !pending && !askForLink && (
              <Button type="button" size="sm" variant="outline" onClick={look}>
                Try again
              </Button>
            )}
            {options && options.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending || !chosen}
                onClick={() => save(options.find((o) => o.asset === chosen) ?? null)}
              >
                Use this style
              </Button>
            )}
            {style.picked && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => save(null)}
              >
                Use my brand kit instead
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
