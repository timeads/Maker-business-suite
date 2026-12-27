"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImageIcon, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { showFilterProblem } from "@/lib/website/categories";
import { chosenIds, chosenTypesNote, tidyChosen, type ClassType } from "@/lib/website/class-types";
import type { DraftCategory, DraftPiece } from "@/lib/website/data";
import {
  CLASSES_LIMIT_MAX,
  MAX_CLASS_TYPES,
  MAX_FAQ_ITEMS,
  WORK_LIMIT_MAX,
  type FilterSection,
  MAX_GALLERY_PHOTOS,
  SECTION_INFO,
  SECTION_LIMITS,
  type Button as SiteButton,
} from "@/lib/website/sections";
import { cn } from "@/lib/utils";
import { WordsField } from "../fields";
import { PhotoPicker, STEP_WORDS, uploadSitePhoto, type UploadStep } from "../photo-upload";
import { ButtonEditor, type LinkPage } from "./button-editor";
import type { Fields, LocalSection } from "./local-section";
import { moveTo, pagePath } from "./section-spots";

const HEADING = { max: SECTION_LIMITS.heading, hint: 80 };
const BODY = { max: SECTION_LIMITS.body, hint: 1500 };
const SHORT = { max: SECTION_LIMITS.short, hint: 150 };
const QUOTE = { max: SECTION_LIMITS.quote, hint: 400 };

const str = (value: unknown) => (typeof value === "string" ? value : "");

type Photo = { id: string; url: string };

type FormProps = {
  slug: string;
  section: LocalSection;
  /** Hands over the whole new fields object (or works it out from the latest). */
  setFields: (next: Fields | ((current: Fields) => Fields)) => void;
  pictures: Map<string, string>;
  addPicture: (photo: Photo) => void;
  pieces: DraftPiece[];
  /** The work's categories, in their order (Website → Pieces). */
  categories: DraftCategory[];
  /** Her class types (Bookings workshops), for "Which classes" (§4.8). */
  classTypes: ClassType[];
  /** Every section on the site with its page, for the one-a-site rules. */
  siteSections: FilterSection[];
  linkPages: LinkPage[];
  fromSlug: string;
  blur: () => void;
};

/** How many a section may show at most ("How many to show"). */
const LIMIT_MAX = { classes: CLASSES_LIMIT_MAX, work: WORK_LIMIT_MAX } as const;

/** The database's words end without a full stop; ours on screen do. */
const sentence = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`);

/** The fields of one kind of section, in plain words, each with a line of help where it needs one. */
export function SectionForm(props: FormProps) {
  const { section, setFields, blur } = props;
  const f = section.fields;
  const info = SECTION_INFO[section.type];
  const set = (patch: Fields) => setFields({ ...f, ...patch });
  const words = (
    key: string,
    label: string,
    limit: { max: number; hint: number },
    more: { multiline?: boolean; rows?: number; help?: string; required?: boolean } = {},
  ) => (
    <WordsField
      label={label}
      value={str(f[key])}
      limit={limit}
      placeholder={info.defaultWords[key]}
      onChange={(value) => set({ [key]: value })}
      onBlur={blur}
      {...more}
    />
  );
  const headingHelp = info.defaultWords.heading
    ? `Leave it blank to use “${info.defaultWords.heading}”.`
    : undefined;
  const photoOf = (key: string): Photo | null => {
    const id = str(f[key]);
    if (!id) return null;
    return { id, url: props.pictures.get(id) ?? "" };
  };
  const pickPhoto = (key: string) => (photo: Photo | null) => {
    if (photo) props.addPicture(photo);
    set({ [key]: photo?.id ?? null });
  };
  const button = (key: string, legend: string, optional: boolean) => (
    <ButtonEditor
      legend={legend}
      optional={optional}
      value={(f[key] as SiteButton | null) ?? null}
      onChange={(next) => set({ [key]: next })}
      onBlur={blur}
      pages={props.linkPages}
      fromSlug={props.fromSlug}
      categories={props.categories}
      pieces={props.pieces}
    />
  );
  const limit = (kind: "classes" | "work", help: string) => (
    <HowMany
      max={LIMIT_MAX[kind]}
      value={typeof f.limit === "number" ? f.limit : null}
      help={help}
      onChange={(next) => set({ limit: next })}
      onBlur={blur}
    />
  );

  switch (section.type) {
    case "hero":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING, {
            help: "Leave it blank to use your site's name.",
          })}
          {words("body", "Words", BODY, {
            multiline: true,
            rows: 4,
            help: "A few sentences near the top of the page. A blank line starts a new paragraph.",
          })}
          <HeroPicture {...props} />
          {button("button", "Button", true)}
        </div>
      );
    case "classes": {
      const cards = f.layout === "cards";
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING, { help: headingHelp })}
          <WhichClasses {...props} />
          <ClassesLayout value={cards ? "cards" : "rows"} onChange={(layout) => set({ layout })} />
          {limit(
            "classes",
            cards
              ? "How many classes get a card. Each card still lists all of that class's dates."
              : "How many dates to list, soonest first.",
          )}
          {words("empty_text", "When nothing is on", BODY, {
            multiline: true,
            rows: 3,
            help: "Shown when there are no classes coming up. Your classes themselves come from Bookings.",
          })}
          {button("button", "Button under the list", true)}
        </div>
      );
    }
    case "work":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING, { help: headingHelp })}
          <WorkPieces {...props} />
          {limit("work", "How many pieces to show, from the ones chosen above.")}
          <ShowFilter {...props} />
          {button("button", "Button under the pieces", true)}
        </div>
      );
    case "about":
      return (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <PhotoPicker
              slug={props.slug}
              label="Photo"
              allowRemove
              value={photoOf("photo_id")}
              onChange={pickPhoto("photo_id")}
            />
            {words("alt", "Describe the photo", SHORT, {
              multiline: true,
              rows: 2,
              help: "For people who can't see it, and for search engines.",
            })}
          </div>
          <div className="flex flex-col gap-4">
            {words("heading", "Heading", HEADING, { help: headingHelp })}
            {words("body", "Your story", BODY, {
              multiline: true,
              rows: 10,
              help: "A blank line starts a new paragraph.",
            })}
          </div>
        </div>
      );
    case "newsletter":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING)}
          {words("body", "Words", BODY, { multiline: true, rows: 3 })}
          {words("button_label", "Button words", HEADING, {
            help: `Leave it blank to use “${info.defaultWords.button_label ?? "Sign up"}”.`,
          })}
        </div>
      );
    case "text":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING)}
          {words("body", "Words", BODY, {
            multiline: true,
            rows: 8,
            required: true,
            help: "A blank line starts a new paragraph.",
          })}
        </div>
      );
    case "text_photo":
      return (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <PhotoPicker
              slug={props.slug}
              label="Photo"
              required
              value={photoOf("photo_id")}
              onChange={pickPhoto("photo_id")}
            />
            {words("alt", "Describe the photo", SHORT, {
              multiline: true,
              rows: 2,
              help: "For people who can't see it, and for search engines.",
            })}
            <PhotoSide
              value={str(f.photo_side) || "right"}
              onChange={(photo_side) => set({ photo_side })}
            />
          </div>
          <div className="flex flex-col gap-4">
            {words("heading", "Heading", HEADING)}
            {words("body", "Words", BODY, {
              multiline: true,
              rows: 8,
              required: true,
              help: "A blank line starts a new paragraph.",
            })}
            {button("button", "Button", true)}
          </div>
        </div>
      );
    case "gallery":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING)}
          <GalleryPhotos {...props} />
        </div>
      );
    case "quote":
      return (
        <div className="flex flex-col gap-4">
          {words("text", "The quote", QUOTE, { multiline: true, rows: 4, required: true })}
          {words("attribution", "Who said it", SHORT, {
            help: "A name, and where they're from if you like.",
          })}
        </div>
      );
    case "faq":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING, { help: headingHelp })}
          <Questions {...props} />
        </div>
      );
    case "button":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING)}
          {words("body", "Words", BODY, { multiline: true, rows: 3 })}
          {button("button", "Button (needed)", false)}
        </div>
      );
  }
}

function PhotoSide({ value, onChange }: { value: string; onChange: (side: string) => void }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-label mb-1 font-semibold">Photo sits on the</legend>
      <div className="flex gap-4">
        {(["left", "right"] as const).map((side) => (
          <label key={side} className="text-body flex items-center gap-2">
            <input
              type="radio"
              className="size-4"
              checked={value === side}
              onChange={() => onChange(side)}
            />
            {side === "left" ? "Left" : "Right"}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The hero's picture: one of the pieces, a photo of its own, or none. */
function HeroPicture({ slug, section, setFields, pictures, addPicture, pieces, blur }: FormProps) {
  const id = useId();
  const f = section.fields;
  const pieceId = str(f.piece_id);
  const photoId = str(f.photo_id);
  const [mode, setMode] = useState<"piece" | "photo" | "none">(
    pieceId ? "piece" : photoId ? "photo" : "none",
  );
  const set = (patch: Fields) => setFields({ ...f, ...patch });
  const choose = (next: "piece" | "photo" | "none") => {
    setMode(next);
    if (next === "none") set({ piece_id: null, photo_id: null });
    if (next === "piece") set({ photo_id: null });
    if (next === "photo") set({ piece_id: null });
  };
  // Only pieces shown on the site (with a photo) can open the page; one
  // already chosen stays in the list so the choice reads as it is.
  const withPhoto = pieces.filter(
    (piece) => piece.photo && (piece.visible || piece.id === pieceId),
  );
  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">Picture</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {(
          [
            ["piece", "One of your pieces"],
            ["photo", "A photo of its own"],
            ["none", "No picture"],
          ] as const
        ).map(([value, words]) => (
          <label key={value} className="text-body flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-mode`}
              className="size-4"
              checked={mode === value}
              onChange={() => choose(value)}
            />
            {words}
          </label>
        ))}
      </div>
      {mode === "piece" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-piece`}>Piece</Label>
          <Select
            id={`${id}-piece`}
            value={pieceId}
            onChange={(event) => set({ piece_id: event.target.value || null, photo_id: null })}
            onBlur={blur}
          >
            <option value="">Choose a piece</option>
            {withPhoto.map((piece) => (
              <option key={piece.id} value={piece.id}>
                {piece.title.trim() || "Untitled piece"}
                {piece.visible ? "" : " (hidden)"}
              </option>
            ))}
          </Select>
          <p className="text-muted-foreground text-meta">
            Its photo shows here, and it&apos;s left out of the work below it.
          </p>
        </div>
      )}
      {mode === "photo" && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <PhotoPicker
            slug={slug}
            label="Photo"
            allowRemove
            value={photoId ? { id: photoId, url: pictures.get(photoId) ?? "" } : null}
            onChange={(photo) => {
              if (photo) addPicture(photo);
              set({ photo_id: photo?.id ?? null, piece_id: null });
            }}
          />
          <div className="flex flex-col gap-3">
            <WordsField
              label="Describe the photo"
              value={str(f.alt)}
              limit={SHORT}
              multiline
              rows={2}
              onChange={(alt) => set({ alt })}
              onBlur={blur}
            />
            <WordsField
              label="Caption"
              value={str(f.caption)}
              limit={SHORT}
              onChange={(caption) => set({ caption })}
              onBlur={blur}
            />
          </div>
        </div>
      )}
    </fieldset>
  );
}

/**
 * Picked pieces in the order on Pieces (as the help says they show); any id
 * no longer among the pieces stays at the end, as it was.
 */
function inPiecesOrder(ids: string[], pieces: DraftPiece[]): string[] {
  const wanted = new Set(ids);
  const known = pieces.filter((piece) => wanted.has(piece.id)).map((piece) => piece.id);
  const listed = new Set(known);
  return [...known, ...ids.filter((one) => !listed.has(one))];
}

type Which = "all" | "category" | "ticked";

/**
 * The work section: every visible piece (less a hero's), the pieces of one
 * category, or the ones ticked. Ticking wins over a category on the site, so
 * choosing one clears the other.
 */
function WorkPieces({ slug, section, setFields, pieces, categories, blur }: FormProps) {
  const id = useId();
  const f = section.fields;
  const picked = Array.isArray(f.piece_ids) ? (f.piece_ids as string[]) : null;
  const categoryId = str(f.category_id);
  const which: Which = picked !== null ? "ticked" : categoryId ? "category" : "all";
  const set = (patch: Fields) => setFields({ ...f, ...patch });
  const visible = pieces.filter((piece) => piece.visible);
  const inCategory = (one: string) =>
    visible.filter((piece) => (piece.category_ids ?? []).includes(one)).length;
  const known = categories.some((one) => one.id === categoryId);
  const choose = (next: Which) => {
    if (next === "all") set({ piece_ids: null, category_id: null });
    if (next === "ticked") set({ piece_ids: picked ?? [], category_id: null });
    if (next === "category") set({ piece_ids: null, category_id: categories[0]?.id ?? null });
  };
  const options: [Which, string, boolean][] = [
    ["all", `All your pieces (${visible.length})`, false],
    ["category", "One category", categories.length === 0],
    ["ticked", "Only the ones I tick", false],
  ];
  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">Which pieces</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {options.map(([value, words, off]) => (
          <label
            key={value}
            className={cn("text-body flex items-center gap-2", off && "text-muted-foreground")}
          >
            <input
              type="radio"
              name={`${id}-which`}
              className="size-4"
              checked={which === value}
              disabled={off}
              onChange={() => choose(value)}
            />
            {words}
          </label>
        ))}
      </div>
      {categories.length === 0 && (
        <p className="text-muted-foreground text-meta">
          To show one category, add categories on{" "}
          <Link href={`/w/${slug}/website`} className="text-link underline">
            Pieces
          </Link>{" "}
          first.
        </p>
      )}
      {which === "all" && (
        <p className="text-muted-foreground text-meta">
          Every piece you show on your site, in the order on Pieces, less the one at the top of the
          page.
        </p>
      )}
      {which === "category" && (
        <div className="flex max-w-md flex-col gap-1.5">
          <Label htmlFor={`${id}-category`}>Category</Label>
          <Select
            id={`${id}-category`}
            value={known ? categoryId : ""}
            onChange={(event) => set({ piece_ids: null, category_id: event.target.value || null })}
            onBlur={blur}
          >
            {!known && <option value="">Choose a category</option>}
            {categories.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name.trim() || one.slug} ({inCategory(one.id)})
              </option>
            ))}
          </Select>
          <p className="text-muted-foreground text-meta">
            The pieces you show on your site that are in it, in the order on Pieces.
          </p>
        </div>
      )}
      {which === "ticked" && picked !== null && (
        <>
          <p className="text-meta text-muted-foreground" aria-live="polite">
            {picked.length} of {pieces.length} picked, shown in the order on Pieces.
          </p>
          {pieces.length === 0 ? (
            <p className="text-muted-foreground text-meta">No pieces yet. Add them on Pieces.</p>
          ) : (
            <ul className="grid max-h-80 gap-1 overflow-y-auto sm:grid-cols-2">
              {pieces.map((piece) => (
                <li key={piece.id}>
                  <label className="hover:bg-hover flex items-center gap-2 rounded-lg p-1.5">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={picked.includes(piece.id)}
                      onChange={(event) =>
                        set({
                          piece_ids: inPiecesOrder(
                            event.target.checked
                              ? [...picked, piece.id]
                              : picked.filter((one) => one !== piece.id),
                            pieces,
                          ),
                        })
                      }
                    />
                    <Thumb url={piece.photo?.url ?? null} />
                    <span className="text-body min-w-0 truncate">
                      {piece.title.trim() || "Untitled piece"}
                      {!piece.visible && (
                        <span className="text-muted-foreground text-meta"> (hidden)</span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <label className="text-body flex items-center gap-2">
        <input
          type="checkbox"
          className="size-4"
          checked={f.show_count !== false}
          onChange={(event) => set({ show_count: event.target.checked })}
        />
        Show how many pieces there are
      </label>
    </fieldset>
  );
}

/**
 * "Show the categories above the pieces": only where the site allows it (a
 * page other than home and Classes, one work section a site). Where it
 * isn't allowed, the reason shows in its place; one already on can always be
 * turned off.
 */
function ShowFilter({ section, setFields, siteSections, fromSlug, categories }: FormProps) {
  const f = section.fields;
  const on = f.show_filter === true;
  const refusal = showFilterProblem(fromSlug, siteSections, section.id);
  const problem = refusal ? sentence(refusal) : null;
  if (problem && !on) {
    return <p className="text-muted-foreground text-meta">{problem}</p>;
  }
  return (
    <div className="flex flex-col gap-1">
      <label className="text-body flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={on}
          onChange={(event) => setFields({ ...f, show_filter: event.target.checked })}
        />
        <span>
          Show the categories above the pieces
          <span className="text-muted-foreground text-meta block">
            {categories.length === 0
              ? "Add categories on Pieces to see them here."
              : `“All”, then each category with pieces showing, as links. Each category also gets its own address, like ${pagePath(fromSlug)}/${categories[0].slug}.`}
          </span>
        </span>
      </label>
      {problem && on && (
        <p className="text-ochre-text text-meta">
          {problem} Untick it, or this section won&apos;t save.
        </p>
      )}
    </div>
  );
}

/** Classes as a list of dates, or a card for each class. */
function ClassesLayout({
  value,
  onChange,
}: {
  value: "rows" | "cards";
  onChange: (layout: "rows" | "cards") => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-label mb-1 font-semibold">Layout</legend>
      <div className="flex flex-col gap-2">
        {(
          [
            ["rows", "A list of dates"],
            ["cards", "A card for each class, with its photos and dates"],
          ] as const
        ).map(([layout, words]) => (
          <label key={layout} className="text-body flex items-center gap-2">
            <input
              type="radio"
              name={name}
              className="size-4"
              checked={value === layout}
              onChange={() => onChange(layout)}
            />
            {words}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type WhichTypes = "all" | "ticked";

/**
 * A classes section's "Which classes" (§4.8): every class (the default), or
 * only the kinds of class ticked, one box for each class type on the site's
 * class list (active, not sold through the shop). Kept by id, so renaming a
 * class in Bookings never breaks the section.
 */
function WhichClasses({ slug, section, setFields, classTypes }: FormProps) {
  const id = useId();
  const f = section.fields;
  const picked = chosenIds(f);
  const which: WhichTypes = picked === null ? "all" : "ticked";
  const set = (patch: Fields) => setFields({ ...f, ...patch });
  const offered = classTypes.filter((type) => type.offered);
  // Picked earlier and still in Bookings, but put away or sold through the shop now.
  const elsewhere = classTypes.filter(
    (type) => !type.offered && (picked ?? []).includes(type.id.toLowerCase()),
  );
  const tick = (type: ClassType, on: boolean) => {
    const kept = tidyChosen(picked ?? [], classTypes);
    const one = type.id.toLowerCase();
    const next = on ? [...kept.filter((x) => x !== one), one] : kept.filter((x) => x !== one);
    // In the order of the list, as Pieces does.
    const order = classTypes.map((x) => x.id.toLowerCase());
    set({ class_type_ids: next.sort((a, b) => order.indexOf(a) - order.indexOf(b)) });
  };
  const full = (picked?.length ?? 0) >= MAX_CLASS_TYPES;
  const note = chosenTypesNote(f, classTypes);
  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">Which classes</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {(
          [
            ["all", "All classes"],
            ["ticked", "Only these class types"],
          ] as const
        ).map(([value, words]) => (
          <label key={value} className="text-body flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-which`}
              className="size-4"
              checked={which === value}
              onChange={() =>
                set({
                  class_type_ids: value === "all" ? null : tidyChosen(picked ?? [], classTypes),
                })
              }
            />
            {words}
          </label>
        ))}
      </div>
      {which === "all" && (
        <p className="text-muted-foreground text-meta">
          Every class with dates coming up in Bookings, including new kinds you add later.
        </p>
      )}
      {which === "ticked" && (
        <>
          {offered.length === 0 && elsewhere.length === 0 ? (
            <p className="text-muted-foreground text-meta">
              No classes on your site yet. Add them in{" "}
              <Link href={`/w/${slug}/bookings`} className="text-link underline">
                Bookings
              </Link>
              .
            </p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2">
              {[...offered, ...elsewhere].map((type) => {
                const checked = (picked ?? []).includes(type.id.toLowerCase());
                return (
                  <li key={type.id}>
                    <label className="hover:bg-hover flex items-center gap-2 rounded-lg p-1.5">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0"
                        checked={checked}
                        disabled={!checked && (full || !type.offered)}
                        onChange={(event) => tick(type, event.target.checked)}
                      />
                      <span className="text-body min-w-0 truncate">
                        {type.name.trim() || type.slug}
                        {!type.offered ? (
                          <span className="text-muted-foreground text-meta">
                            {" "}
                            (not on your site&apos;s class list)
                          </span>
                        ) : (
                          !type.hasComingDates && (
                            <span className="text-muted-foreground text-meta">
                              {" "}
                              (no dates coming up)
                            </span>
                          )
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-muted-foreground text-meta">
            Only dates of the ticked kinds show here. Up to {MAX_CLASS_TYPES}.
          </p>
        </>
      )}
      {note && <p className="text-ochre-text text-meta">{note}</p>}
    </fieldset>
  );
}

/** "How many to show": All, or a number from 1 to `max`. Saves only once the number reads. */
function HowMany({
  max,
  value,
  help,
  onChange,
  onBlur,
}: {
  max: number;
  value: number | null;
  help: string;
  onChange: (limit: number | null) => void;
  onBlur: () => void;
}) {
  const id = useId();
  const [some, setSome] = useState(value !== null);
  const [text, setText] = useState(value === null ? "" : String(value));
  const read = (raw: string): number | undefined => {
    const t = raw.trim();
    if (!/^\d{1,4}$/.test(t)) return undefined;
    const n = Number(t);
    return n >= 1 && n <= max ? n : undefined;
  };
  const bad = some && read(text) === undefined;
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-label mb-1 font-semibold">How many to show</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="text-body flex items-center gap-2">
          <input
            type="radio"
            name={`${id}-how`}
            className="size-4"
            checked={!some}
            onChange={() => {
              setSome(false);
              onChange(null);
            }}
          />
          All
        </label>
        <label className="text-body flex items-center gap-2">
          <input
            type="radio"
            name={`${id}-how`}
            className="size-4"
            checked={some}
            onChange={() => {
              setSome(true);
              const start = read(text) ?? Math.min(max, 6);
              setText(String(start));
              onChange(start);
            }}
          />
          Only
        </label>
        {some && (
          <>
            <Label htmlFor={`${id}-count`} className="sr-only">
              How many
            </Label>
            <Input
              id={`${id}-count`}
              inputMode="numeric"
              autoComplete="off"
              className="w-24"
              value={text}
              aria-invalid={bad}
              aria-describedby={`${id}-help`}
              onChange={(event) => {
                setText(event.target.value);
                const next = read(event.target.value);
                if (next !== undefined) onChange(next);
              }}
              onBlur={onBlur}
            />
          </>
        )}
      </div>
      <p
        id={`${id}-help`}
        className={cn("text-meta", bad ? "text-ochre-text" : "text-muted-foreground")}
      >
        {bad ? `A number from 1 to ${max}. This won't save until it reads as one.` : help}
      </p>
    </fieldset>
  );
}

function Thumb({ url }: { url: string | null }) {
  if (!url) {
    return (
      <span className="bg-sunken text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
        <ImageIcon aria-hidden className="size-4" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- our own public storage, shown small
    <img
      src={url}
      alt=""
      loading="lazy"
      className="bg-sunken size-10 shrink-0 rounded-lg object-cover"
    />
  );
}

type GalleryItem = { photo_id: string | null; alt: string; caption: string };

/** Up to 24 photos, each with its description and caption, in order. */
function GalleryPhotos({ slug, section, setFields, pictures, addPicture, blur }: FormProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<UploadStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const f = section.fields;
  const items = (Array.isArray(f.photos) ? f.photos : []) as GalleryItem[];
  const put = (next: GalleryItem[]) => setFields({ ...f, photos: next });
  const room = MAX_GALLERY_PHOTOS - items.length;

  const add = async (files: File[]) => {
    setError(null);
    for (const file of files.slice(0, room)) {
      const result = await uploadSitePhoto(slug, file, { onStep: setStep });
      if ("error" in result) {
        setError(result.error);
        break;
      }
      addPicture(result);
      // From the latest fields: typing while photos upload is kept.
      setFields((current) => {
        const now = (Array.isArray(current.photos) ? current.photos : []) as GalleryItem[];
        if (now.length >= MAX_GALLERY_PHOTOS) return current;
        return { ...current, photos: [...now, { photo_id: result.id, alt: "", caption: "" }] };
      });
    }
    if (files.length > room) {
      setError(
        `A photos section holds up to ${MAX_GALLERY_PHOTOS} photos, so the rest were left out.`,
      );
    }
    setStep(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-meta text-muted-foreground">
        {items.length} of {MAX_GALLERY_PHOTOS} photos.
      </p>
      <ol className="flex flex-col gap-2" aria-label="Photos, in order">
        {items.map((item, index) => {
          const url = item.photo_id ? (pictures.get(item.photo_id) ?? null) : null;
          const change = (patch: Partial<GalleryItem>) =>
            put(items.map((one, at) => (at === index ? { ...one, ...patch } : one)));
          return (
            <li
              key={`${item.photo_id ?? "empty"}-${index}`}
              className="border-border flex flex-wrap items-start gap-3 rounded-xl border p-2"
            >
              <Thumb url={url} />
              <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                <WordsField
                  label={`Describe photo ${index + 1}`}
                  value={item.alt}
                  limit={SHORT}
                  onChange={(alt) => change({ alt })}
                  onBlur={blur}
                />
                <WordsField
                  label={`Caption ${index + 1}`}
                  value={item.caption}
                  limit={SHORT}
                  onChange={(caption) => change({ caption })}
                  onBlur={blur}
                />
              </div>
              <ItemMoves
                what={`photo ${index + 1}`}
                index={index}
                count={items.length}
                onMove={(to) => put(moveTo(items, index, to))}
                onRemove={() => put(items.filter((_, at) => at !== index))}
              />
            </li>
          );
        })}
      </ol>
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
          {step ? STEP_WORDS[step] : room <= 0 ? "That's as many as it holds." : null}
        </span>
        <label htmlFor={`${id}-files`} className="sr-only">
          Add photos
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
    </div>
  );
}

type QA = { question: string; answer: string };

/** Up to 30 questions, each with its answer, in order. */
function Questions({ section, setFields, blur }: FormProps) {
  const f = section.fields;
  const items = (Array.isArray(f.items) ? f.items : []) as QA[];
  const put = (next: QA[]) => setFields({ ...f, items: next });
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-2" aria-label="Questions, in order">
        {items.map((item, index) => {
          const change = (patch: Partial<QA>) =>
            put(items.map((one, at) => (at === index ? { ...one, ...patch } : one)));
          return (
            <li
              key={index}
              className="border-border flex flex-wrap items-start gap-3 rounded-xl border p-3"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <WordsField
                  label={`Question ${index + 1}`}
                  value={item.question}
                  limit={SHORT}
                  onChange={(question) => change({ question })}
                  onBlur={blur}
                />
                <WordsField
                  label={`Answer ${index + 1}`}
                  value={item.answer}
                  limit={BODY}
                  multiline
                  rows={3}
                  onChange={(answer) => change({ answer })}
                  onBlur={blur}
                />
              </div>
              <ItemMoves
                what={`question ${index + 1}`}
                index={index}
                count={items.length}
                onMove={(to) => put(moveTo(items, index, to))}
                onRemove={() => put(items.filter((_, at) => at !== index))}
              />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={items.length >= MAX_FAQ_ITEMS}
          onClick={() => put([...items, { question: "", answer: "" }])}
        >
          <Plus aria-hidden />
          Add a question
        </Button>
        <span className="text-meta text-muted-foreground">
          {items.length} of {MAX_FAQ_ITEMS} questions.
        </span>
      </div>
    </div>
  );
}

function ItemMoves({
  what,
  index,
  count,
  onMove,
  onRemove,
}: {
  what: string;
  index: number;
  count: number;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex shrink-0 gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="size-9 px-0"
        aria-label={`Move ${what} up`}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
      >
        <ArrowUp aria-hidden />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="size-9 px-0"
        aria-label={`Move ${what} down`}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        <ArrowDown aria-hidden />
      </Button>
      <Button
        type="button"
        variant="danger"
        size="sm"
        className="size-9 px-0"
        aria-label={`Take off ${what}`}
        onClick={onRemove}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}
