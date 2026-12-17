"use client";

import { useId, useRef, useState } from "react";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Label } from "@/components/ui/input";
import { getBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";
import { WEBSITE_BUCKET } from "@/lib/website/photo-url";
import { resizeForSite } from "@/lib/website/resize";
import { finishPhotoUpload, startPhotoUpload } from "./photo-actions";

export type SitePhoto = { id: string; url: string; width: number; height: number };
export type UploadStep = "preparing" | "uploading" | "saving";

export const STEP_WORDS: Record<UploadStep, string> = {
  preparing: "Getting the photo ready…",
  uploading: "Uploading…",
  saving: "Saving…",
};

/**
 * One photo to the website, from the browser: made ready (`resizeForSite`: right way up, long
 * edge at most 2400px, JPEG), sent straight to storage with a one-time link, then checked and
 * kept by the server. Never throws: `{ error }` in plain words.
 */
export async function uploadSitePhoto(
  slug: string,
  file: File | Blob,
  options: { source?: "upload" | "import"; onStep?: (step: UploadStep) => void } = {},
): Promise<SitePhoto | { error: string }> {
  try {
    options.onStep?.("preparing");
    const ready = await resizeForSite(file);
    const ticket = await startPhotoUpload(slug, { type: "image/jpeg", size: ready.blob.size });
    if ("error" in ticket) return ticket;
    options.onStep?.("uploading");
    const { error } = await getBrowserClient()
      .storage.from(WEBSITE_BUCKET)
      .uploadToSignedUrl(ticket.path, ticket.token, ready.blob, { contentType: "image/jpeg" });
    if (error) return { error: "The photo didn't upload. Check your connection and try again." };
    options.onStep?.("saving");
    return await finishPhotoUpload(slug, ticket.path, options.source ?? "upload");
  } catch (error) {
    return {
      error:
        error instanceof Error && error.message
          ? error.message
          : "Something went wrong with that photo. Please try again.",
    };
  }
}

/**
 * Pick a photo for the website: shows the one chosen, and "Choose a photo" / "Change photo"
 * (the phone offers its camera too). The new photo is handed over through `onChange` once the
 * server has kept it; "Take it off" hands over null.
 */
export function PhotoPicker({
  slug,
  value,
  onChange,
  label,
  required = false,
  allowRemove = false,
  className,
}: {
  slug: string;
  value: { id: string; url: string } | null;
  onChange: (photo: SitePhoto | null) => void;
  label: string;
  required?: boolean;
  allowRemove?: boolean;
  className?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<UploadStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = step !== null;

  async function pick(file: File | undefined) {
    if (!file || busy) return;
    setError(null);
    setStep("preparing");
    const result = await uploadSitePhoto(slug, file, { onStep: setStep });
    setStep(null);
    if ("error" in result) setError(result.error);
    else onChange(result);
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required && <span className="text-muted-foreground font-normal"> (needed)</span>}
      </Label>
      <div className="flex flex-wrap items-center gap-3">
        <div className="bg-sunken border-border flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border">
          {value ? (
            // A public photo from our own storage; next/image would add nothing here.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value.url} alt="" className="size-full object-cover" />
          ) : (
            <ImageIcon className="text-muted-foreground size-6" aria-hidden />
          )}
        </div>
        <div className="flex min-w-0 flex-col items-start gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {value ? "Change photo" : "Choose a photo"}
            </Button>
            {allowRemove && value && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  onChange(null);
                }}
              >
                Take it off
              </Button>
            )}
          </div>
          <p className="text-meta text-muted-foreground" aria-live="polite">
            {step
              ? STEP_WORDS[step]
              : !value && required
                ? "A photo is needed before this can go on your site."
                : null}
          </p>
        </div>
      </div>
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void pick(file);
        }}
      />
      <FormMessage>{error}</FormMessage>
    </div>
  );
}
