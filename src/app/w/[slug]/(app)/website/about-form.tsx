"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { DraftText } from "@/lib/website/data";
import { SITE_TEXT_LIMITS } from "@/lib/website/limits";
import type { SiteTextPatch } from "@/lib/website/types";
import { saveSiteText } from "./actions";
import { WordsField } from "./fields";
import { PhotoPicker } from "./photo-upload";
import { SaveStatus } from "./save-status";
import { usePatchAutosave } from "./use-autosave";

type Words = Omit<DraftText, "about_photo">;

// The database refuses a link or an email that isn't whole yet, so these two
// wait to be saved until they look complete (or are emptied): typing one never
// flashes an error. The same rules as the database's own checks.
const LINK = /^https:\/\/[a-z0-9.-]*[a-z0-9](:[0-9]{1,5})?([/?#]\S*)?$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WAITING: Partial<Record<keyof Words, { rule: RegExp; help: string }>> = {
  instagram_url: {
    rule: LINK,
    help: "We'll save this once it's a full link starting with https://",
  },
  contact_email: { rule: EMAIL, help: "We'll save this once it's a full email address." },
};
const ready = (key: keyof Words, value: string) => {
  const wait = WAITING[key];
  return !wait || value.trim() === "" || wait.rule.test(value.trim());
};

/**
 * The site's own words, in plain text, saved by themselves as they're typed.
 * Lengths are hints beside each box, never a stop.
 */
export function AboutForm({ slug, initial }: { slug: string; initial: DraftText }) {
  const [text, setText] = useState(initial);
  const autosave = usePatchAutosave<SiteTextPatch>((patch) => saveSiteText(slug, patch));
  const blur = () => void autosave.flush();

  const field = (key: keyof Words) => ({
    value: text[key],
    limit: SITE_TEXT_LIMITS[key],
    onChange: (value: string) => {
      setText((current) => ({ ...current, [key]: value }));
      if (ready(key, value)) autosave.set({ [key]: value });
    },
    onBlur: blur,
    ...(ready(key, text[key]) ? {} : { help: WAITING[key]?.help }),
  });

  return (
    <div className="flex flex-col gap-4">
      <SaveStatus
        className="-mb-2 justify-end"
        state={autosave.state}
        onRetry={() => void autosave.flush()}
      />
      <Card>
        <CardHeader>
          <CardTitle>Who you are</CardTitle>
          <CardDescription>The name and the first words people read on your site.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <WordsField label="Name" required {...field("display_name")} />
          <WordsField
            label="Tagline"
            {...field("tagline")}
            help="One short line under your name."
          />
          <WordsField
            label="Introduction"
            multiline
            rows={3}
            {...field("intro")}
            help="A few sentences near the top of the page."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>About you</CardTitle>
          <CardDescription>Your story, and the photo beside it.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <PhotoPicker
            slug={slug}
            label="About photo"
            allowRemove
            value={text.about_photo ? { id: text.about_photo.id, url: text.about_photo.url } : null}
            onChange={(photo) => {
              setText((current) => ({
                ...current,
                about_photo: photo
                  ? { id: photo.id, url: photo.url, width: photo.width, height: photo.height }
                  : null,
              }));
              autosave.set({ about_photo_id: photo?.id ?? null });
            }}
          />
          <WordsField
            label="Bio"
            multiline
            rows={10}
            {...field("bio")}
            help="A blank line starts a new paragraph."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Getting in touch</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <WordsField
            label="Instagram link"
            type="url"
            inputMode="url"
            placeholder="https://instagram.com/yourname"
            {...field("instagram_url")}
          />
          <WordsField
            label="Contact email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="hello@example.com"
            {...field("contact_email")}
          />
          <WordsField
            className="sm:col-span-2"
            label="Cancellation policy"
            multiline
            rows={4}
            {...field("cancellation_policy")}
            help="Shown beside your classes. A blank line starts a new paragraph."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>In search results</CardTitle>
          <CardDescription>
            What Google and other search engines show for your site. Leave them blank to use your
            name and introduction.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <WordsField label="Search title" {...field("seo_title")} />
          <WordsField label="Search description" multiline rows={2} {...field("seo_description")} />
        </CardContent>
      </Card>
    </div>
  );
}
