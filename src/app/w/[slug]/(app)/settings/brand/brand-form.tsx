"use client";

import { useActionState, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserClient } from "@/lib/supabase/browser";
import { finishUpload, startUpload } from "../../social/actions";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { SaveButton } from "@/components/ui/save-button";
import { FEELS, FEEL_LABELS, tidyHex, toDesignKit, type BrandKitConfig } from "@/lib/brand/kit";
import { cn } from "@/lib/utils";
import type { Appearance } from "@/lib/brand/appearance";
import { PHONE_BAR_MAX, PHONE_TOOLS } from "@/lib/nav/phone-bar";
import { brandFontUrl, fontFaceCss } from "@/lib/design/brand-fonts";
import { saveAppearance, saveKit, suggestKit, uploadBrandFont, type BrandState } from "./actions";

/** Twin of MAX_GUIDE_BYTES in actions.ts: checked here so a big file never reaches the server. */
const GUIDE_MAX_BYTES = 20 * 1024 * 1024;

const textarea =
  "border-input bg-card focus-visible:ring-ring w-full rounded-sm border px-3 py-2 text-sm outline-none focus-visible:ring-2";

type Way = "ask" | "guide" | "hand";

/** A library picture that could be a logo: its storage path, a name and where to see it. */
export type LogoChoice = { path: string; title: string; url: string };
export type IconChoice = LogoChoice;
const WAYS: { id: Way; title: string; about: string }[] = [
  {
    id: "ask",
    title: "Build it with me",
    about: "Answer five questions and Claude suggests a kit.",
  },
  {
    id: "guide",
    title: "I have a brand guide",
    about: "Upload it and Claude reads the kit out of it.",
  },
  {
    id: "hand",
    title: "I'll fill it in myself",
    about: "Type your colours and voice straight in.",
  },
];

export function BrandKit({
  slug,
  brandId,
  kit,
  starter,
  canEdit,
  welcome,
  logoChoices,
}: {
  slug: string;
  /** Library pictures tagged as a logo, for the kit's own logos. */
  logoChoices: LogoChoice[];
  /** Which brand's kit this is; null for the workspace's default. */
  brandId: string | null;
  /** The saved kit, if there is one. */
  kit: BrandKitConfig | null;
  /** What the editor starts from when nothing is saved. */
  starter: BrandKitConfig;
  canEdit: boolean;
  welcome: boolean;
}) {
  const [way, setWay] = useState<Way | null>(kit ? null : welcome ? "ask" : null);
  const [suggested, suggest] = useActionState<BrandState, FormData>(
    suggestKit.bind(null, slug),
    {},
  );
  const [tooBig, setTooBig] = useState("");
  const showEditor = Boolean(kit) || way === "hand" || Boolean(suggested.draft);

  return (
    <div className="flex flex-col gap-6">
      {canEdit && (
        <section aria-label="How to start" className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            {WAYS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={way === option.id}
                onClick={() => setWay(way === option.id ? null : option.id)}
                className={cn(
                  "bg-card rounded-lg border p-4 text-left transition-colors",
                  way === option.id ? "border-teal ring-teal ring-1" : "hover:bg-hover",
                )}
              >
                <span className="block text-sm font-semibold">{option.title}</span>
                <span className="text-muted-foreground mt-1 block text-sm">{option.about}</span>
              </button>
            ))}
          </div>

          {way === "ask" && (
            <form action={suggest} className="bg-card flex flex-col gap-4 rounded-lg border p-4">
              <input type="hidden" name="from" value="answers" />
              <Field label="What do you make?" hint="A sentence or two is plenty.">
                <textarea name="makes" rows={2} required maxLength={600} className={textarea} />
              </Field>
              <Field label="Who buys it?">
                <textarea name="customers" rows={2} maxLength={600} className={textarea} />
              </Field>
              <Field
                label="If your brand were a person, what would they be like?"
                hint="Funny? Calm? Straight-talking? A bit weird?"
              >
                <textarea name="personality" rows={2} maxLength={600} className={textarea} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Colours you use or love"
                  hint="Names or codes. Leave blank if unsure."
                >
                  <Input
                    name="colours"
                    maxLength={300}
                    placeholder="forest green, cream, #b5532c"
                  />
                </Field>
                <Field label="The overall feel">
                  <Select name="feel" defaultValue="earthy">
                    {FEELS.map((feel) => (
                      <option key={feel} value={feel}>
                        {FEEL_LABELS[feel]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Your website" hint="Optional.">
                <Input name="site" maxLength={120} placeholder="yourshop.com" />
              </Field>
              <SubmitButton variant="dark" pendingText="Claude is thinking…" className="sm:w-fit">
                Suggest my brand kit
              </SubmitButton>
            </form>
          )}

          {way === "guide" && (
            <form action={suggest} className="bg-card flex flex-col gap-4 rounded-lg border p-4">
              <input type="hidden" name="from" value="guide" />
              <Field
                label="Your brand guide"
                hint="A PDF up to 20 MB, or a PNG or JPEG of it up to 5 MB. A one-page style sheet works well."
              >
                <input
                  type="file"
                  name="guide_file"
                  accept="application/pdf,image/png,image/jpeg"
                  className="text-sm"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file && file.type !== "application/pdf" && file.size > 5 * 1024 * 1024) {
                      setTooBig(
                        "A picture of your guide can be up to 5 MB. A PDF can be up to 20 MB.",
                      );
                      event.currentTarget.value = "";
                    } else if (file && file.size > GUIDE_MAX_BYTES) {
                      const mb = Math.ceil(file.size / (1024 * 1024));
                      setTooBig(
                        `That file is ${mb} MB and guides can be up to 20 MB. Try saving just the colour and voice pages, or paste what it says.`,
                      );
                      event.currentTarget.value = "";
                    } else {
                      setTooBig("");
                    }
                  }}
                />
              </Field>
              {tooBig && <FormMessage>{tooBig}</FormMessage>}
              <Field label="Or paste what it says">
                <textarea name="guide_text" rows={5} maxLength={20000} className={textarea} />
              </Field>
              <Field label="Your website" hint="Optional.">
                <Input name="site" maxLength={120} placeholder="yourshop.com" />
              </Field>
              <SubmitButton variant="dark" pendingText="Claude is reading…" className="sm:w-fit">
                Read my brand guide
              </SubmitButton>
            </form>
          )}
          <FormMessage>{suggested.error}</FormMessage>
        </section>
      )}

      {showEditor ? (
        <Editor
          brandId={brandId}
          key={suggested.draftId ?? "saved"}
          slug={slug}
          initial={
            suggested.draft
              ? // A suggestion never names logos or fonts: keep the ones already chosen.
                {
                  ...suggested.draft,
                  logo_on_light: kit?.logo_on_light ?? null,
                  logo_on_dark: kit?.logo_on_dark ?? null,
                  fonts: kit?.fonts ?? { heading: null, body: null },
                }
              : (kit ?? starter)
          }
          suggestion={Boolean(suggested.draft)}
          canEdit={canEdit}
          logoChoices={logoChoices}
        />
      ) : (
        !canEdit && (
          <p className="text-muted-foreground text-sm">
            No brand kit yet. An owner or admin can set one up here.
          </p>
        )
      )}
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs leading-tight font-semibold">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </label>
  );
}

type Swatch = { id: number; name: string; hex: string };

function Editor({
  slug,
  brandId,
  initial,
  suggestion,
  canEdit,
  logoChoices,
}: {
  slug: string;
  brandId: string | null;
  initial: BrandKitConfig;
  suggestion: boolean;
  canEdit: boolean;
  logoChoices: LogoChoice[];
}) {
  const [state, save] = useActionState<BrandState, FormData>(saveKit.bind(null, slug), {});
  const [name, setName] = useState(initial.name);
  const [tagline, setTagline] = useState(initial.tagline);
  const [feel, setFeel] = useState(initial.feel);
  const [colors, setColors] = useState<Swatch[]>(() =>
    initial.colors.map((color, id) => ({ id, ...color })),
  );
  const change = (id: number, patch: Partial<Swatch>) =>
    setColors((all) => all.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  // The same pairing rules the designs use, so the preview is what you'll get.
  const preview = useMemo(() => {
    const usable = colors
      .map((c, index) => ({ name: `c${index}`, hex: tidyHex(c.hex) }))
      .filter((c): c is { name: string; hex: string } => c.hex !== null);
    if (usable.length < 2) return null;
    const kit = toDesignKit({ ...initial, name: name || "Your brand", feel, colors: usable });
    return usable.map((c) => ({
      bg: c.hex,
      ink: kit.palette[kit.pairings[c.name].ink],
      accent: kit.palette[kit.pairings[c.name].accent],
    }));
  }, [colors, feel, initial, name]);

  return (
    <form action={save} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      {brandId && <input type="hidden" name="brand_id" value={brandId} />}
      <fieldset disabled={!canEdit} className="bg-card flex flex-col gap-5 rounded-lg border p-4">
        {suggestion && (
          <p className="bg-note rounded-sm px-3 py-2 text-sm">
            This is Claude&rsquo;s suggestion. Change anything you like; nothing is saved until you
            press <strong>Save brand kit</strong>.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Brand name">
            <Input
              name="name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Website">
            <Input
              name="site"
              maxLength={120}
              defaultValue={initial.site}
              placeholder="yourshop.com"
            />
          </Field>
        </div>
        <Field label="Tagline" hint="The short line under your name, if you have one.">
          <Input
            name="tagline"
            maxLength={120}
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
          />
        </Field>
        <Field label="What you make and who it's for">
          <textarea
            name="about"
            rows={3}
            maxLength={800}
            defaultValue={initial.about}
            className={cn(textarea, "font-read")}
          />
        </Field>

        <div className="flex flex-col gap-2">
          <Label>Colours</Label>
          <p className="text-muted-foreground text-xs">
            The first is your main colour. Include one dark and one light so words stay readable.
          </p>
          <ul className="flex flex-col gap-2">
            {colors.map((color) => (
              <li key={color.id} className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={`Pick ${color.name || "colour"}`}
                  value={tidyHex(color.hex) ?? "#000000"}
                  onChange={(e) => change(color.id, { hex: e.target.value })}
                  className="border-input size-9 shrink-0 cursor-pointer rounded-sm border bg-transparent p-0.5"
                />
                <Input
                  name="color_hex"
                  aria-label="Colour code"
                  value={color.hex}
                  onChange={(e) => change(color.id, { hex: e.target.value })}
                  maxLength={7}
                  className="w-28 font-mono"
                />
                <Input
                  name="color_name"
                  aria-label="Colour name"
                  value={color.name}
                  onChange={(e) => change(color.id, { name: e.target.value })}
                  maxLength={20}
                  placeholder="name"
                  className="min-w-0 flex-1"
                />
                {canEdit && colors.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setColors((all) => all.filter((c) => c.id !== color.id))}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {canEdit && colors.length < 10 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() =>
                setColors((all) => [
                  ...all,
                  { id: Math.max(...all.map((c) => c.id)) + 1, name: "", hex: "#888888" },
                ])
              }
            >
              Add a colour
            </Button>
          )}
        </div>

        <Field label="Overall feel" hint="Sets the shapes and type weight in your designs.">
          <Select name="feel" value={feel} onChange={(e) => setFeel(e.target.value as typeof feel)}>
            {FEELS.map((option) => (
              <option key={option} value={option}>
                {FEEL_LABELS[option]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="The look, in a sentence or two">
          <textarea
            name="look"
            rows={2}
            maxLength={400}
            defaultValue={initial.look}
            className={cn(textarea, "font-read")}
          />
        </Field>
        <Field
          label="How you sound"
          hint="Claude follows this when it drafts posts and emails for you."
        >
          <textarea
            name="voice"
            rows={5}
            maxLength={2000}
            defaultValue={initial.voice}
            className={cn(textarea, "font-read")}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Words you like" hint="Separate with commas.">
            <Input name="words_to_use" defaultValue={initial.words_to_use.join(", ")} />
          </Field>
          <Field label="Words you never use" hint="Separate with commas.">
            <Input name="words_to_avoid" defaultValue={initial.words_to_avoid.join(", ")} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <LogoPick
            name="logo_on_light"
            label="Logo for light backgrounds"
            initial={initial.logo_on_light}
            choices={logoChoices}
            dark={false}
          />
          <LogoPick
            name="logo_on_dark"
            label="Logo for dark backgrounds"
            initial={initial.logo_on_dark}
            choices={logoChoices}
            dark
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label>Your fonts</Label>
          <p className="text-muted-foreground text-xs">
            Upload the font files you hold a licence for (web and email use). Banners and slides are
            drawn in them, and emails use them where the reader&rsquo;s email program allows.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <FontPick
              slug={slug}
              role="heading"
              label="Headings"
              initial={initial.fonts?.heading ?? null}
              canEdit={canEdit}
            />
            <FontPick
              slug={slug}
              role="body"
              label="Body text"
              initial={initial.fonts?.body ?? null}
              canEdit={canEdit}
            />
          </div>
        </div>

        <FormMessage>{state.error}</FormMessage>
        {state.saved && (
          <FormMessage kind="success">
            Saved. Claude will use this kit for everything it drafts from now on.
          </FormMessage>
        )}
        {canEdit ? (
          <SaveButton pendingText="Saving…" className="sm:w-fit">
            Save brand kit
          </SaveButton>
        ) : (
          <p className="text-muted-foreground text-sm">Only owners and admins can change these.</p>
        )}
      </fieldset>

      <aside aria-label="Preview" className="flex flex-col gap-3 lg:sticky lg:top-6 lg:self-start">
        <p className="text-xs font-semibold">How it will look</p>
        {preview ? (
          <>
            <div
              className="flex aspect-[4/5] flex-col justify-between rounded-lg p-5"
              style={{ background: preview[0].bg, color: preview[0].ink }}
            >
              <span className="text-xs font-semibold tracking-wide uppercase opacity-80">
                {name || "Your brand"}
              </span>
              <span
                className={cn(
                  "text-3xl leading-tight",
                  feel === "bold" ? "font-extrabold uppercase" : "font-semibold",
                )}
              >
                {tagline || "Made by hand, made for you"}
              </span>
              <span
                className="w-fit rounded-full px-3 py-1 text-xs font-semibold"
                style={{ background: preview[0].accent, color: preview[0].bg }}
              >
                New this week
              </span>
            </div>
            <ul className="grid grid-cols-5 gap-1.5">
              {preview.map((swatch, index) => (
                <li
                  key={index}
                  className="flex aspect-square items-center justify-center rounded-sm border text-sm font-semibold"
                  style={{ background: swatch.bg, color: swatch.ink }}
                >
                  Aa
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-xs">
              We pick the text colour for each background so it always stays readable.
            </p>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">Add two colours to see a preview.</p>
        )}
      </aside>
    </form>
  );
}

const RAIL_LOGOS: { id: Appearance["rail_logo"]; name: string; about: string }[] = [
  { id: "plain", name: "On its own", about: "The whole logo, straight on the menu." },
  { id: "circle", name: "In a white circle", about: "Best for a round or square mark." },
  { id: "square", name: "In a white square", about: "Rounded corners; fits wider logos." },
  { id: "letters", name: "Workspace letters", about: "Your workspace's initials, no logo." },
];

const MODES: { id: Appearance["mode"]; name: string; about: string }[] = [
  { id: "light", name: "Light", about: "A dark menu beside a light page." },
  { id: "dark", name: "Dark", about: "Dark all over. Easier on the eyes at night." },
  { id: "device", name: "Match my device", about: "Follows each person's own computer or phone." },
];

/** Light or dark, and whether the menu and buttons wear the brand's colours. */
/** One of the kit's logos, picked from the library's pictures tagged as a logo. */
function LogoPick({
  name,
  label,
  initial,
  choices,
  dark,
}: {
  name: string;
  label: string;
  initial: string | null;
  choices: LogoChoice[];
  dark: boolean;
}) {
  // A logo chosen earlier and since untagged stays on the list, so saving never drops it unseen.
  const listed =
    initial && !choices.some((c) => c.path === initial)
      ? [...choices, { path: initial, title: "The logo chosen before", url: "" }]
      : choices;
  const [value, setValue] = useState(initial ?? "");
  const picked = listed.find((c) => c.path === value);
  return (
    <Field
      label={label}
      hint="Pick from your Assets (pictures tagged with a word like logo). Leave it on the tagged logo to use the same one everywhere."
    >
      <div className="flex items-center gap-3">
        <Select name={name} value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Use the pictures tagged logo and logo-light</option>
          {listed.map((choice) => (
            <option key={choice.path} value={choice.path}>
              {choice.title}
            </option>
          ))}
        </Select>
        {picked?.url && (
          // eslint-disable-next-line @next/next/no-img-element -- a picture from the workspace's own Assets
          <img
            src={picked.url}
            alt=""
            className={cn(
              "h-9 w-16 shrink-0 rounded-sm border object-contain p-1",
              dark ? "bg-teal" : "bg-card",
            )}
          />
        )}
      </div>
    </Field>
  );
}

type KitFont = BrandKitConfig["fonts"]["heading"];

/** One of the kit's typefaces: an uploaded file, the name it goes by and what stands in for it. */
function FontPick({
  slug,
  role,
  label,
  initial,
  canEdit,
}: {
  slug: string;
  role: "heading" | "body";
  label: string;
  initial: KitFont;
  canEdit: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [font, setFont] = useState<KitFont>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const url = font ? brandFontUrl(font.path) : "";
  // The sample is set in the file just uploaded, under a name of its own so nothing else changes.
  const sample = `Kit ${role} preview`;

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    if (file.size > 4 * 1024 * 1024) {
      setNote("A font file can be up to 4 MB. A .woff2 file is usually much smaller.");
      return;
    }
    setBusy(true);
    setNote(null);
    const form = new FormData();
    form.set("font", file);
    const result = await uploadBrandFont(slug, form);
    setBusy(false);
    if (input.current) input.current.value = "";
    if (result.error || !result.path) {
      setNote(result.error ?? "That font didn't upload. Please try again.");
      return;
    }
    setFont({
      name: font?.name || result.name || "My font",
      path: result.path,
      fallback: font?.fallback ?? (role === "heading" ? "serif" : "sans"),
    });
    setNote("Uploaded. Press “Save brand kit” to use it.");
  }

  return (
    <fieldset className="flex flex-col gap-2 rounded-sm border p-3">
      <legend className="px-1 text-sm font-semibold">{label}</legend>
      {font && (
        <>
          <input type="hidden" name={`font_${role}_path`} value={font.path} />
          {url && (
            <style>
              {fontFaceCss({
                heading: { family: sample, url, fallback: font.fallback },
                body: null,
              })}
            </style>
          )}
          <p
            className="truncate text-2xl leading-tight"
            style={{
              fontFamily: `'${sample}', ${font.fallback === "serif" ? "Georgia, serif" : "Arial, sans-serif"}`,
            }}
          >
            {role === "heading" ? "Made by hand" : "Soft wool, bright colors, made to last."}
          </p>
          <Field label="Font name">
            <Input
              name={`font_${role}_name`}
              maxLength={60}
              value={font.name}
              onChange={(e) => setFont({ ...font, name: e.target.value })}
            />
          </Field>
          <Field
            label="Where it can't show, use"
            hint="Gmail and Outlook don't load your own fonts, so emails there use this."
          >
            <Select
              name={`font_${role}_fallback`}
              value={font.fallback}
              onChange={(e) =>
                setFont({ ...font, fallback: e.target.value === "serif" ? "serif" : "sans" })
              }
            >
              <option value="serif">A serif, like Georgia</option>
              <option value="sans">A sans serif, like Arial</option>
            </Select>
          </Field>
        </>
      )}
      {!font && (
        <p className="text-muted-foreground text-xs">
          None yet, so the app&rsquo;s own fonts are used.
        </p>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept=".woff2,.woff,.ttf,.otf"
            className="sr-only"
            id={`font-${role}`}
            onChange={(e) => upload(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? "Uploading…" : font ? "Upload a different file" : "Upload a font file"}
          </Button>
          {font && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setFont(null)}>
              Remove
            </Button>
          )}
        </div>
      )}
      {note && <p className="text-muted-foreground text-xs">{note}</p>}
    </fieldset>
  );
}

export function AppearanceForm({
  slug,
  look,
  hasKit,
  canEdit,
  iconChoices = [],
}: {
  slug: string;
  look: Appearance;
  hasKit: boolean;
  canEdit: boolean;
  /** Pictures that could be the browser tab's icon. */
  iconChoices?: IconChoice[];
}) {
  const [state, action] = useActionState<BrandState, FormData>(saveAppearance.bind(null, slug), {});
  return (
    <form action={action} className="bg-card flex flex-col gap-4 rounded-lg border p-4">
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <legend className="sr-only">How this workspace looks</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {MODES.map((mode) => (
            <label
              key={mode.id}
              className="hover:bg-hover has-checked:border-teal has-checked:ring-teal flex cursor-pointer flex-col gap-1 rounded-lg border p-3 has-checked:ring-1"
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="radio"
                  name="mode"
                  value={mode.id}
                  defaultChecked={look.mode === mode.id}
                />
                {mode.name}
              </span>
              <span className="text-muted-foreground text-xs">{mode.about}</span>
            </label>
          ))}
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="brand_colors"
            defaultChecked={look.brand_colors}
            disabled={!hasKit}
            className="mt-0.5"
          />
          <span>
            Use my brand colours for the menu and the main buttons
            <span className="text-muted-foreground block text-xs">
              {hasKit
                ? "Taken from your brand kit below. We adjust shades where needed so words stay readable."
                : "Save a brand kit first, then switch this on."}
            </span>
          </span>
        </label>
        <fieldset className="border-border flex flex-col gap-2 border-t pt-4">
          <legend className="text-sm font-semibold">Your logo at the top of the menu</legend>
          <p className="text-muted-foreground text-xs">
            Taken from your brand kit&apos;s logo (or the picture tagged “logo” in your photos). On
            its own, the menu uses the logo meant for a dark background when you have one.
          </p>
          <div className="grid gap-2 sm:grid-cols-4">
            {RAIL_LOGOS.map((choice) => (
              <label
                key={choice.id}
                className="hover:bg-hover has-checked:border-teal has-checked:ring-teal flex cursor-pointer flex-col gap-1 rounded-lg border p-3 has-checked:ring-1"
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <input
                    type="radio"
                    name="rail_logo"
                    value={choice.id}
                    defaultChecked={look.rail_logo === choice.id}
                  />
                  {choice.name}
                </span>
                <span className="text-muted-foreground text-xs">{choice.about}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TabIconChoice slug={slug} initial={look.favicon} choices={iconChoices} canEdit={canEdit} />
        <PhoneBarChoice chosen={look.phone_bar} />
      </fieldset>
      <FormMessage>{state.error}</FormMessage>
      {state.saved && (
        <FormMessage kind="success">Saved. Everyone in the workspace sees it.</FormMessage>
      )}
      {canEdit && (
        <SubmitButton variant="outline" size="sm" pendingText="Saving…" className="w-fit">
          Save appearance
        </SubmitButton>
      )}
    </form>
  );
}

/** Which tools sit on the phone's bottom bar; the rest are under "More". */
function PhoneBarChoice({ chosen }: { chosen: string[] }) {
  const [ticked, setTicked] = useState<string[]>(chosen);
  const full = ticked.length >= PHONE_BAR_MAX;
  return (
    <fieldset className="border-border flex flex-col gap-2 border-t pt-4">
      <legend className="text-sm font-semibold">On a phone&apos;s bottom bar</legend>
      <p className="text-muted-foreground text-xs">
        Tick up to {PHONE_BAR_MAX} tools to show along the bottom of a phone. Everything else is
        under “More”. Tick none to show Home and your first three tools. People only see the tools
        they can open.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {PHONE_TOOLS.map((tool) => {
          const on = ticked.includes(tool.key);
          return (
            <label key={tool.key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="phone_bar"
                value={tool.key}
                checked={on}
                disabled={!on && full}
                onChange={() =>
                  setTicked((now) =>
                    on ? now.filter((key) => key !== tool.key) : [...now, tool.key],
                  )
                }
              />
              {tool.name}
            </label>
          );
        })}
      </div>
      <p className="text-muted-foreground text-xs" aria-live="polite">
        {ticked.length === 0
          ? "Nothing ticked: the bar shows Home and your first three tools."
          : `${ticked.length} of ${PHONE_BAR_MAX} ticked.`}
      </p>
    </fieldset>
  );
}

/**
 * The browser tab's icon: the brand logo, or a picture from the photos. A new
 * picture goes up through the photo library's own checks (tagged "favicon")
 * and is then picked here; it is saved with the rest of the form.
 */
function TabIconChoice({
  slug,
  initial,
  choices,
  canEdit,
}: {
  slug: string;
  initial: string | null;
  choices: IconChoice[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial ?? "");
  const [added, setAdded] = useState<IconChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const listed = [...added.filter((a) => !choices.some((c) => c.path === a.path)), ...choices];
  const picked = listed.find((choice) => choice.path === value);

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setNote(null);
    const started = await startUpload(slug, [{ type: file.type, size: file.size }]);
    if ("error" in started) {
      setBusy(false);
      setNote(started.error);
      return;
    }
    const ticket = started.tickets[0];
    const { error } = await getBrowserClient()
      .storage.from("social")
      .uploadToSignedUrl(ticket.path, ticket.token, file, { contentType: file.type });
    const title = file.name.replace(/\.[^.]+$/, "").slice(0, 120) || "Tab icon";
    const result = error
      ? { error: "That picture didn't upload. Check your connection and try again." }
      : await finishUpload(slug, [{ path: ticket.path, title }], null, "favicon");
    setBusy(false);
    if (input.current) input.current.value = "";
    if ("error" in result) {
      setNote(result.error);
      return;
    }
    setAdded((now) => [{ path: ticket.path, title, url: URL.createObjectURL(file) }, ...now]);
    setValue(ticket.path);
    setNote("Uploaded. Press “Save appearance” to use it.");
    router.refresh();
  }

  return (
    <fieldset className="border-border flex flex-col gap-2 border-t pt-4">
      <legend className="text-sm font-semibold">Browser tab icon</legend>
      <p className="text-muted-foreground text-xs">
        The little picture on the browser tab. It starts as your brand logo; a square picture works
        best. Pictures tagged with a word like logo, icon or favicon are listed here.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Select
          name="favicon"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="w-72"
        >
          <option value="">Use my brand logo</option>
          {listed.map((choice) => (
            <option key={choice.path} value={choice.path}>
              {choice.title}
            </option>
          ))}
        </Select>
        {picked?.url && (
          // eslint-disable-next-line @next/next/no-img-element -- a picture from the workspace's own photos
          <img
            src={picked.url}
            alt=""
            className="bg-card size-9 shrink-0 rounded-sm border object-contain p-0.5"
          />
        )}
        {canEdit && (
          <>
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              id="tab-icon-file"
              onChange={(event) => upload(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {busy ? "Uploading…" : "Upload a new picture"}
            </Button>
          </>
        )}
      </div>
      {note && (
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {note}
        </p>
      )}
    </fieldset>
  );
}
