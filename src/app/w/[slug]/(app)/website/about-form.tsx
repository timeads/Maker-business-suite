"use client";

import Link from "next/link";
import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { DraftSiteExtras, DraftText } from "@/lib/website/data";
import { SITE_LINK, SITE_TEXT_LIMITS } from "@/lib/website/limits";
import {
  FOOTER_NOTE_MAX,
  LABEL_DEFAULTS,
  LABEL_KEYS,
  LABEL_MAX,
  type LabelKey,
} from "@/lib/website/sections";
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
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WAITING: Partial<Record<keyof Words, { rule: RegExp; help: string }>> = {
  instagram_url: {
    rule: SITE_LINK,
    help: "We'll save this once it's a full link starting with https://",
  },
  contact_email: { rule: EMAIL, help: "We'll save this once it's a full email address." },
};
const ready = (key: keyof Words, value: string) => {
  const wait = WAITING[key];
  return !wait || value.trim() === "" || wait.rule.test(value.trim());
};

/** What each of the words on class pages is, in plain words. */
const LABEL_WORDS: Record<LabelKey, { label: string; multiline?: boolean }> = {
  class_eyebrow: { label: "Small word above a class's name" },
  class_about_heading: { label: "Heading over what the class is" },
  class_included_heading: { label: "Heading over what's included" },
  class_bring_heading: { label: "Heading over what to bring" },
  class_policy_heading: { label: "Heading over the cancellation policy" },
  book_button: { label: "Booking button" },
  waitlist_button: { label: "Waitlist button" },
  waitlist_note: { label: "Note when a class is full", multiline: true },
  sold_out: { label: "Word for a full class" },
  eventbrite_note: { label: "Note when a class is also on Eventbrite" },
  not_found_text: { label: "Words when a page or class can't be found", multiline: true },
};

/**
 * The site's own words, in plain text, saved by themselves as they're typed.
 * Lengths are hints beside each box, never a stop. Once the site has pages,
 * the introduction, story and about photo are the home page's sections, so
 * they aren't here.
 */
export function AboutForm({
  slug,
  initial,
  extras,
  homeHref,
  hasPages,
}: {
  slug: string;
  initial: DraftText;
  extras: DraftSiteExtras;
  homeHref: string | null;
  hasPages: boolean;
}) {
  const [text, setText] = useState(initial);
  const [footer, setFooter] = useState(extras.footer_note);
  const [labels, setLabels] = useState(extras.labels);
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
          {!hasPages && (
            <WordsField
              label="Introduction"
              multiline
              rows={3}
              {...field("intro")}
              help="A few sentences near the top of the page."
            />
          )}
        </CardContent>
      </Card>

      {hasPages ? (
        <Card>
          <CardHeader>
            <CardTitle>Your introduction and story</CardTitle>
            <CardDescription>
              Your introduction and story are now in the home page&apos;s sections: the introduction
              in its big opening, your story and its photo in About you.{" "}
              {homeHref && (
                <Link href={homeHref} className="text-link font-semibold hover:underline">
                  Change them on the home page
                </Link>
              )}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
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
              value={
                text.about_photo ? { id: text.about_photo.id, url: text.about_photo.url } : null
              }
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
      )}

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

      {hasPages ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Footer</CardTitle>
              <CardDescription>
                A short line at the foot of every page, if you like.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <WordsField
                label="Footer note"
                value={footer}
                limit={{ max: FOOTER_NOTE_MAX, hint: 120 }}
                placeholder="Made by hand, one at a time"
                onChange={(value) => {
                  setFooter(value);
                  autosave.set({ footer_note: value });
                }}
                onBlur={blur}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Words on class pages</CardTitle>
              <CardDescription>
                The small words around each class. Leave one blank to keep your site&apos;s own,
                shown in grey.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {LABEL_KEYS.map((key) => (
                <WordsField
                  key={key}
                  className={LABEL_WORDS[key].multiline ? "sm:col-span-2" : undefined}
                  label={LABEL_WORDS[key].label}
                  value={labels[key] ?? ""}
                  placeholder={LABEL_DEFAULTS[key]}
                  limit={{ max: LABEL_MAX, hint: LABEL_WORDS[key].multiline ? 160 : 40 }}
                  multiline={LABEL_WORDS[key].multiline}
                  rows={2}
                  onChange={(value) => {
                    const next = { ...labels, [key]: value };
                    setLabels(next);
                    // Sent whole: a blank one goes back to the site's own words.
                    autosave.set({ labels: next });
                  }}
                  onBlur={blur}
                />
              ))}
            </CardContent>
          </Card>
        </>
      ) : (
        // The footer note and the words on class pages reach the site only with
        // pages (schema 2), so they wait for them.
        <p className="text-meta text-muted-foreground">
          These come with pages.{" "}
          <Link
            href={`/w/${slug}/website/pages`}
            className="text-link font-semibold hover:underline"
          >
            Open Pages to start.
          </Link>
        </p>
      )}
    </div>
  );
}
