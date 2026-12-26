"use client";

import { useId, useState } from "react";
import { Input, Label, Select } from "@/components/ui/input";
import {
  SECTION_INFO,
  SECTION_LIMITS,
  effectiveAnchor,
  isSectionKind,
  linkOk,
  linkTarget,
  type Button as SiteButton,
} from "@/lib/website/sections";
import { categoryLinkTarget } from "@/lib/website/categories";
import { WordsField } from "../fields";
import {
  categoryChoices,
  categoryWarning,
  isCategoryLink,
  type CategoryChoice,
  type LinkCategory,
} from "./category-links";
import { pagePath } from "./section-spots";

export type LinkPage = {
  title: string;
  slug: string;
  /** `fields` where known: a work section's `show_filter` makes the page's category links. */
  sections: {
    type: string;
    anchor: string | null;
    heading: string;
    fields?: Record<string, unknown>;
    hidden?: boolean;
  }[];
};

/** A piece as the category warnings read it. */
export type LinkPiece = { id: string; visible: boolean; category_ids?: string[] };

type Kind = "page" | "category" | "classes" | "email" | "web";

const KIND_WORDS: Record<Kind, string> = {
  page: "A page on your site",
  category: "A category of your work",
  classes: "Classes",
  email: "An email address",
  web: "Another website",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function kindOf(link: string): Kind {
  if (link === "/classes") return "classes";
  if (isCategoryLink(link)) return "category";
  if (link.startsWith("mailto:")) return "email";
  if (link.startsWith("https://")) return "web";
  return "page";
}

/** Every place on the site a button can go: each page, then each section with a link name. */
export function linkChoices(pages: LinkPage[]): { link: string; words: string }[] {
  const out: { link: string; words: string }[] = [];
  for (const page of pages) {
    const name = page.title.trim() || (page.slug ? pagePath(page.slug) : "Home");
    out.push({ link: pagePath(page.slug), words: name });
    for (const section of page.sections) {
      const anchor = effectiveAnchor(section);
      if (!anchor) continue;
      const what =
        section.heading.trim() ||
        (isSectionKind(section.type) ? SECTION_INFO[section.type].name : anchor);
      out.push({
        link: page.slug ? `/${page.slug}#${anchor}` : `/#${anchor}`,
        words: `${name} → ${what}`,
      });
    }
  }
  return out;
}

/**
 * A button's words and where it goes: a page or section on the site, a
 * category of the work (`/<page>/<category>`, on a page that shows the
 * categories), Classes, an email address (mailto:) or another website
 * (https://). A link is handed over only once it is one the site can use
 * (`linkOk`); until then it says what it is waiting for. A link to a page,
 * section or category that won't lead anywhere gets a marigold warning.
 */
export function ButtonEditor({
  legend,
  value,
  onChange,
  onBlur,
  pages,
  fromSlug,
  categories = [],
  pieces = [],
  optional = false,
}: {
  legend: string;
  value: SiteButton | null;
  onChange: (next: SiteButton | null) => void;
  onBlur?: () => void;
  pages: LinkPage[];
  fromSlug: string;
  categories?: LinkCategory[];
  pieces?: LinkPiece[];
  optional?: boolean;
}) {
  const id = useId();
  const label = value?.label ?? "";
  const link = value?.link ?? "";
  const [kind, setKind] = useState<Kind>(link ? kindOf(link) : "page");
  const [email, setEmail] = useState(link.startsWith("mailto:") ? link.slice(7) : "");
  const [web, setWeb] = useState(link.startsWith("https://") ? link : "");
  const choices = linkChoices(pages);
  const categoryLinks = categoryChoices(pages, categories);

  const send = (nextLabel: string, nextLink: string) => {
    if (!nextLabel.trim() && !nextLink) onChange(null);
    else onChange({ label: nextLabel, link: nextLink });
  };

  const isCategory = isCategoryLink(link);
  const target = link && linkOk(link) && !isCategory ? linkTarget(link, pages, fromSlug) : "ok";
  const categoryNote =
    link && isCategory
      ? categoryWarning(categoryLinkTarget(link, pages, categories, pieces), "button")
      : null;
  const emailReady = EMAIL.test(email.trim());
  const webReady = linkOk(web.trim()) && web.trim().startsWith("https://");

  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">
        {legend}
        {optional && <span className="text-muted-foreground font-normal"> (if you like)</span>}
      </legend>
      <WordsField
        label="Button words"
        value={label}
        limit={{ max: SECTION_LIMITS.heading, hint: 30 }}
        placeholder="Book a class"
        onChange={(next) => send(next, link)}
        onBlur={onBlur}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-kind`}>Where it goes</Label>
          <Select
            id={`${id}-kind`}
            value={kind}
            onChange={(event) => {
              const next = event.target.value as Kind;
              setKind(next);
              if (next === "classes") send(label, "/classes");
              else if (next === "email") send(label, emailReady ? `mailto:${email.trim()}` : "");
              else if (next === "web") send(label, webReady ? web.trim() : "");
              else if (next === "category") send(label, categoryLinks[0]?.link ?? "");
              else send(label, choices[0]?.link ?? "/");
            }}
            onBlur={onBlur}
          >
            {(Object.keys(KIND_WORDS) as Kind[]).map((one) => (
              <option key={one} value={one}>
                {KIND_WORDS[one]}
              </option>
            ))}
          </Select>
        </div>
        {kind === "page" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-page`}>Page or section</Label>
            <Select
              id={`${id}-page`}
              value={choices.some((one) => one.link === link) ? link : ""}
              onChange={(event) => send(label, event.target.value)}
              onBlur={onBlur}
            >
              {!choices.some((one) => one.link === link) && (
                <option value="">{link ? `${link} (not on your site)` : "Choose one"}</option>
              )}
              {choices.map((one) => (
                <option key={one.link} value={one.link}>
                  {one.words}
                </option>
              ))}
            </Select>
          </div>
        )}
        {kind === "category" && categoryLinks.length > 0 && (
          <CategorySelect
            id={`${id}-category`}
            link={link}
            choices={categoryLinks}
            onChange={(next) => send(label, next)}
            onBlur={onBlur}
          />
        )}
        {kind === "email" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-email`}>Email address</Label>
            <Input
              id={`${id}-email`}
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="hello@example.com"
              value={email}
              aria-describedby={email.trim() && !emailReady ? `${id}-email-help` : undefined}
              onChange={(event) => {
                setEmail(event.target.value);
                const next = event.target.value.trim();
                if (EMAIL.test(next)) send(label, `mailto:${next}`);
                else if (!next) send(label, "");
              }}
              onBlur={onBlur}
            />
            {email.trim() && !emailReady && (
              <p id={`${id}-email-help`} className="text-ochre-text text-meta">
                We&apos;ll save this once it&apos;s a full email address.
              </p>
            )}
          </div>
        )}
        {kind === "web" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-web`}>Web address</Label>
            <Input
              id={`${id}-web`}
              type="text"
              inputMode="url"
              autoComplete="off"
              placeholder="https://example.com"
              value={web}
              aria-describedby={web.trim() && !webReady ? `${id}-web-help` : undefined}
              onChange={(event) => {
                setWeb(event.target.value);
                const next = event.target.value.trim();
                if (next.startsWith("https://") && linkOk(next)) send(label, next);
                else if (!next) send(label, "");
              }}
              onBlur={onBlur}
            />
            {web.trim() && !webReady && (
              <p id={`${id}-web-help`} className="text-ochre-text text-meta">
                We&apos;ll save this once it&apos;s a full address starting with https://
              </p>
            )}
          </div>
        )}
      </div>
      {kind === "classes" && (
        <p className="text-muted-foreground text-meta">
          Goes to your Classes page if you have one, else to your upcoming classes section.
        </p>
      )}
      {kind === "category" && categoryLinks.length === 0 && (
        <p className="text-muted-foreground text-meta">{NO_CATEGORY_LINKS}</p>
      )}
      {categoryNote && (
        <p className="text-ochre-text text-meta" role="status">
          {categoryNote}
        </p>
      )}
      {(target === "missing_page" || target === "missing_anchor") && (
        <p className="text-ochre-text text-meta" role="status">
          That {target === "missing_page" ? "page" : "section"} isn&apos;t on your site, so the
          button won&apos;t go anywhere.
        </p>
      )}
      {label.trim() !== "" && !link && (
        <p className="text-ochre-text text-meta">Choose where the button goes.</p>
      )}
    </fieldset>
  );
}

/** Why "A category of your work" has nothing to choose yet. */
export const NO_CATEGORY_LINKS =
  "To link to one category, add categories on Pieces and tick “Show the categories above the pieces” on a work section of a page other than home.";

/** The categories to link to, grouped under the page that shows them. */
export function CategorySelect({
  id,
  link,
  choices,
  disabled = false,
  onChange,
  onBlur,
}: {
  id: string;
  link: string | null;
  choices: CategoryChoice[];
  disabled?: boolean;
  onChange: (link: string) => void;
  onBlur?: () => void;
}) {
  const listed = link !== null && choices.some((one) => one.link === link);
  const groups = new Map<string, CategoryChoice[]>();
  for (const one of choices) {
    const list = groups.get(one.page) ?? [];
    list.push(one);
    groups.set(one.page, list);
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Category</Label>
      <Select
        id={id}
        value={listed ? (link as string) : ""}
        disabled={disabled}
        onChange={(event) => {
          if (event.target.value) onChange(event.target.value);
        }}
        onBlur={onBlur}
      >
        {!listed && (
          <option value="">
            {link && isCategoryLink(link) ? `${link} (not on your site)` : "Choose one"}
          </option>
        )}
        {[...groups].map(([page, list]) => (
          <optgroup key={page} label={page}>
            {list.map((one) => (
              <option key={one.link} value={one.link}>
                {one.name}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </div>
  );
}
