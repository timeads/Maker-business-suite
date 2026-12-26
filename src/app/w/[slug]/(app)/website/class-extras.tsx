"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ImageIcon, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import type { DraftClassExtra, DraftClassPhoto } from "@/lib/website/data";
import { CLASS_EXTRA_LIMITS } from "@/lib/website/limits";
import { CLASS_PHOTO_TWICE, MAX_CLASS_PHOTOS, SECTION_LIMITS } from "@/lib/website/sections";
import type { ClassExtraPatch } from "@/lib/website/types";
import { cn } from "@/lib/utils";
import { saveClassExtra } from "./actions";
import { WordsField } from "./fields";
import { PhotoPicker, STEP_WORDS, uploadSitePhoto, type UploadStep } from "./photo-upload";
import { moveTo } from "./pages/section-spots";
import { SaveStatus } from "./save-status";
import { usePatchAutosave } from "./use-autosave";

const ALT = { max: SECTION_LIMITS.short, hint: 150 };

type MorePhoto = DraftClassPhoto;

const isEmpty = (extra: DraftClassExtra, more: MorePhoto[] = []) =>
  more.length === 0 &&
  !extra.photo &&
  !extra.summary.trim() &&
  !extra.whats_included.trim() &&
  !extra.what_to_bring.trim();

/** One card per class; a card with nothing in it stays folded as "Nothing extra". */
export function ClassExtras({ slug, initial }: { slug: string; initial: DraftClassExtra[] }) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Your classes">
      {initial.map((extra) => (
        <li key={extra.serviceId}>
          <ClassExtraCard slug={slug} initial={extra} />
        </li>
      ))}
    </ul>
  );
}

function ClassExtraCard({ slug, initial }: { slug: string; initial: DraftClassExtra }) {
  const [extra, setExtra] = useState(initial);
  const [more, setMore] = useState(initial.photos ?? []);
  const [open, setOpen] = useState(!isEmpty(initial, more));
  const bodyId = useId();
  const autosave = usePatchAutosave<ClassExtraPatch>((patch) =>
    saveClassExtra(slug, extra.serviceId, patch),
  );
  const blur = () => void autosave.flush();
  const field = (key: "summary" | "whats_included" | "what_to_bring") => ({
    value: extra[key],
    limit: CLASS_EXTRA_LIMITS[key],
    multiline: true,
    onChange: (value: string) => {
      setExtra((current) => ({ ...current, [key]: value }));
      autosave.set({ [key]: value });
    },
    onBlur: blur,
  });
  const empty = isEmpty(extra, more);
  // The latest list, so photos arriving while alt text is typed keep both.
  const latest = useRef(more);
  useEffect(() => {
    latest.current = more;
  });
  const putMore = (update: (current: MorePhoto[]) => MorePhoto[]) => {
    const next = update(latest.current);
    latest.current = next;
    setMore(next);
    autosave.set({
      photos: next.map((one) => ({ photo_id: one.photo_id, alt: one.alt })),
    });
  };

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="hover:bg-hover focus-visible:ring-ring flex w-full items-center gap-3 rounded-xl p-4 text-left outline-none focus-visible:ring-2 sm:px-5"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-title-sm truncate">{extra.name}</span>
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-meta">
              {extra.kind === "workshop" ? "Workshop" : "Appointment"}
            </span>
            {empty ? (
              <Badge tone="closed">Nothing extra</Badge>
            ) : (
              <Badge tone="open">Has extras</Badge>
            )}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          id={bodyId}
          className="border-border/60 grid gap-4 border-t p-4 sm:p-5 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]"
        >
          <PhotoPicker
            slug={slug}
            label="Photo"
            allowRemove
            value={extra.photo ? { id: extra.photo.id, url: extra.photo.url } : null}
            onChange={(photo) => {
              setExtra((current) => ({
                ...current,
                photo: photo
                  ? { id: photo.id, url: photo.url, width: photo.width, height: photo.height }
                  : null,
              }));
              autosave.set({ photo_id: photo?.id ?? null });
            }}
          />
          <div className="flex min-w-0 flex-col gap-4">
            <MorePhotos slug={slug} className={extra.name} items={more} put={putMore} blur={blur} />
            <WordsField
              label="Summary"
              rows={3}
              help="A few words about the class, shown on its card."
              {...field("summary")}
            />
            <WordsField
              label="What's included"
              rows={3}
              help="A blank line starts a new paragraph."
              {...field("whats_included")}
            />
            <WordsField
              label="What to bring"
              rows={3}
              help="A blank line starts a new paragraph."
              {...field("what_to_bring")}
            />
            <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
          </div>
        </div>
      )}
      {!open && autosave.state.kind === "error" && (
        <SaveStatus
          className="px-4 pb-3"
          state={autosave.state}
          onRetry={() => void autosave.flush()}
        />
      )}
    </Card>
  );
}

/**
 * "More photos": up to 12 under the main one, shown on the class's card and
 * page. Several can be added at once; each has its alt text, moves up or
 * down and can be taken off. Saved with the rest of the card.
 */
function MorePhotos({
  slug,
  className: name,
  items,
  put,
  blur,
}: {
  slug: string;
  className: string;
  items: MorePhoto[];
  put: (update: (current: MorePhoto[]) => MorePhoto[]) => void;
  blur: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<UploadStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const room = MAX_CLASS_PHOTOS - items.length;

  const add = async (files: File[]) => {
    setError(null);
    const have = new Set(items.map((one) => one.photo_id));
    for (const file of files.slice(0, room)) {
      const result = await uploadSitePhoto(slug, file, { onStep: setStep });
      if ("error" in result) {
        setError(result.error);
        break;
      }
      // The same photo twice is refused (the server knows a file sent again).
      if (have.has(result.id)) {
        setError(CLASS_PHOTO_TWICE);
        continue;
      }
      have.add(result.id);
      put((current) =>
        current.length >= MAX_CLASS_PHOTOS || current.some((one) => one.photo_id === result.id)
          ? current
          : [
              ...current,
              {
                photo_id: result.id,
                photo: {
                  id: result.id,
                  url: result.url,
                  width: result.width,
                  height: result.height,
                },
                alt: "",
              },
            ],
      );
    }
    if (files.length > room) {
      setError(`A class holds up to ${MAX_CLASS_PHOTOS} more photos, so the rest were left out.`);
    }
    setStep(null);
  };

  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">More photos</legend>
      <p className="text-meta text-muted-foreground">
        Shown after the main photo on {name ? `${name}'s` : "the class's"} card and on its page.{" "}
        {items.length} of {MAX_CLASS_PHOTOS}.
      </p>
      {items.length > 0 && (
        <ol className="flex flex-col gap-2" aria-label="More photos, in order">
          {items.map((item, index) => {
            const what = `photo ${index + 1}`;
            return (
              <li
                key={item.photo_id}
                className="border-border flex flex-wrap items-start gap-3 rounded-xl border p-2"
              >
                <Thumb url={item.photo?.url ?? null} />
                <div className="min-w-0 flex-1">
                  <WordsField
                    label={`Describe ${what}`}
                    value={item.alt}
                    limit={ALT}
                    help={
                      index === 0
                        ? "For people who can't see it, and for search engines."
                        : undefined
                    }
                    onChange={(alt) =>
                      put((current) =>
                        current.map((one, at) => (at === index ? { ...one, alt } : one)),
                      )
                    }
                    onBlur={blur}
                  />
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="size-9 px-0"
                    aria-label={`Move ${what} up`}
                    disabled={index === 0}
                    onClick={() => put((current) => moveTo(current, index, index - 1))}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="size-9 px-0"
                    aria-label={`Move ${what} down`}
                    disabled={index === items.length - 1}
                    onClick={() => put((current) => moveTo(current, index, index + 1))}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    className="size-9 px-0"
                    aria-label={`Take off ${what}`}
                    onClick={() => put((current) => current.filter((_, at) => at !== index))}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={room <= 0 || step !== null}
          onClick={() => input.current?.click()}
        >
          <Plus aria-hidden />
          Add photos
        </Button>
        <span className="text-meta text-muted-foreground" aria-live="polite">
          {step ? STEP_WORDS[step] : room <= 0 ? "That's as many as a class holds." : null}
        </span>
        <label htmlFor={`${id}-files`} className="sr-only">
          Add more photos
        </label>
        <input
          ref={input}
          id={`${id}-files`}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            void add(files);
          }}
        />
      </div>
      <FormMessage>{error}</FormMessage>
    </fieldset>
  );
}

function Thumb({ url }: { url: string | null }) {
  if (!url) {
    return (
      <span className="bg-sunken text-muted-foreground flex size-14 shrink-0 items-center justify-center rounded-lg">
        <ImageIcon aria-hidden className="size-5" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- our own public storage, shown small
    <img
      src={url}
      alt=""
      loading="lazy"
      className="bg-sunken size-14 shrink-0 rounded-lg object-cover"
    />
  );
}
