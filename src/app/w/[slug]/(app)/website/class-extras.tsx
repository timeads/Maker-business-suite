"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { DraftClassExtra } from "@/lib/website/data";
import { CLASS_EXTRA_LIMITS } from "@/lib/website/limits";
import type { ClassExtraPatch } from "@/lib/website/types";
import { cn } from "@/lib/utils";
import { saveClassExtra } from "./actions";
import { WordsField } from "./fields";
import { PhotoPicker } from "./photo-upload";
import { SaveStatus } from "./save-status";
import { usePatchAutosave } from "./use-autosave";

const isEmpty = (extra: DraftClassExtra) =>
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
  const [open, setOpen] = useState(!isEmpty(initial));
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
  const empty = isEmpty(extra);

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
