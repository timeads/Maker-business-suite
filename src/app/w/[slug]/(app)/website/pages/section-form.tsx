"use client";

import { useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImageIcon, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Label, Select } from "@/components/ui/input";
import type { DraftPiece } from "@/lib/website/data";
import {
  MAX_FAQ_ITEMS,
  MAX_GALLERY_PHOTOS,
  SECTION_INFO,
  SECTION_LIMITS,
  type Button as SiteButton,
} from "@/lib/website/sections";
import { WordsField } from "../fields";
import { PhotoPicker, STEP_WORDS, uploadSitePhoto, type UploadStep } from "../photo-upload";
import { ButtonEditor, type LinkPage } from "./button-editor";
import type { Fields, LocalSection } from "./local-section";
import { moveTo } from "./section-spots";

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
  linkPages: LinkPage[];
  fromSlug: string;
  blur: () => void;
};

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
    case "classes":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING, { help: headingHelp })}
          {words("empty_text", "When nothing is on", BODY, {
            multiline: true,
            rows: 3,
            help: "Shown when there are no classes coming up. Your classes themselves come from Bookings.",
          })}
        </div>
      );
    case "work":
      return (
        <div className="flex flex-col gap-4">
          {words("heading", "Heading", HEADING, { help: headingHelp })}
          <WorkPieces {...props} />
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

/** The work section: every visible piece (less a hero's), or the ones ticked. */
function WorkPieces({ section, setFields, pieces }: FormProps) {
  const id = useId();
  const f = section.fields;
  const picked = Array.isArray(f.piece_ids) ? (f.piece_ids as string[]) : null;
  const set = (patch: Fields) => setFields({ ...f, ...patch });
  const visible = pieces.filter((piece) => piece.visible);
  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">Which pieces</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <label className="text-body flex items-center gap-2">
          <input
            type="radio"
            name={`${id}-which`}
            className="size-4"
            checked={picked === null}
            onChange={() => set({ piece_ids: null })}
          />
          All your pieces ({visible.length})
        </label>
        <label className="text-body flex items-center gap-2">
          <input
            type="radio"
            name={`${id}-which`}
            className="size-4"
            checked={picked !== null}
            onChange={() => set({ piece_ids: picked ?? [] })}
          />
          Only the ones I tick
        </label>
      </div>
      {picked === null ? (
        <p className="text-muted-foreground text-meta">
          Every piece you show on your site, in the order on Pieces, less the one at the top of the
          page.
        </p>
      ) : (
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
