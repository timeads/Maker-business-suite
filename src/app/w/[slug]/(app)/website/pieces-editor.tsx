"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, ImageIcon, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { piecesPerCategory } from "@/lib/website/categories";
import type { DraftCategory, DraftPhoto, DraftPiece } from "@/lib/website/data";
import {
  PIECE_LIMITS,
  SIZE_LABELS,
  SIZE_LABEL_WORDS,
  SIZE_MAX,
  YEAR_MAX,
  YEAR_MIN,
  type SizeLabel,
} from "@/lib/website/limits";
import { moveItem, setHero } from "@/lib/website/pieces-order";
import type { PiecePatch } from "@/lib/website/types";
import { cn } from "@/lib/utils";
import { deletePiece, duplicatePiece, orderPieces, savePiece } from "./actions";
import { CategoriesCard } from "./categories-editor";
import { setPieceCategories } from "./category-actions";
import { ConfirmDialog } from "./confirm-dialog";
import { WordsField } from "./fields";
import { PhotoPicker } from "./photo-upload";
import { SaveStatus } from "./save-status";
import { flushAllSaves, noteDraftChanged, usePatchAutosave } from "./use-autosave";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

/** A piece's categories, as the site reads them: only known ones. */
const categoryIdsOf = (piece: DraftPiece): string[] => piece.category_ids ?? [];

/**
 * The categories, then the pieces in site order. Each piece moves by
 * dragging its handle, by its up and down buttons, or by keyboard on the
 * handle; each opens to its own form, which saves by itself (its category
 * ticks save at once). Adding, duplicating and deleting happen at once.
 */
export function PiecesEditor({
  slug,
  initial,
  categories: initialCategories = [],
  host = "yourname.com",
  filterPage = "work",
}: {
  slug: string;
  initial: DraftPiece[];
  categories?: DraftCategory[];
  /** "yourname.com", for showing a category's address. */
  host?: string;
  /** The page whose work section shows the categories ("work" until there is one). */
  filterPage?: string;
}) {
  const [list, setList] = useState(initial);
  const [categories, setCategories] = useState(initialCategories);
  // Every piece in each category, hidden ones too (they stay in it when shown again).
  const counts = useMemo(() => piecesPerCategory(list), [list]);
  const [open, setOpen] = useState<string | null>(initial.length === 1 ? initial[0].id : null);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [deleting, setDeleting] = useState<DraftPiece | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const titleOf = (piece: DraftPiece | undefined) => piece?.title.trim() || "Untitled piece";

  // The up or down button last pressed. Moving a row moves its element in the
  // page, which can drop focus; once the list has drawn again, focus goes back
  // to that button (or to its other one, if it is now at the end of the list).
  const listRef = useRef<HTMLOListElement>(null);
  const pressed = useRef<{ id: string; dir: "up" | "down" } | null>(null);
  useLayoutEffect(() => {
    const want = pressed.current;
    const root = listRef.current;
    if (!want || !root) return;
    const active = document.activeElement;
    const button = (dir: "up" | "down") =>
      root.querySelector<HTMLButtonElement>(
        `button[data-move="${dir}"][data-piece="${CSS.escape(want.id)}"]`,
      );
    const same = button(want.dir);
    const other = button(want.dir === "up" ? "down" : "up");
    // Only put focus back if it was lost or is still on one of this row's two buttons.
    if (active && active !== document.body && active !== same && active !== other) return;
    const target = same && !same.disabled ? same : other;
    if (target && active !== target) target.focus();
  }, [list]);

  const move = (from: number, to: number) => {
    // One move at a time: a press while the last one is saving is ignored.
    if (pending) return;
    if (to < 0 || to >= list.length || from === to) return;
    const before = list;
    const next = moveItem(list, from, to);
    setList(next);
    setSaid(null);
    start(async () => {
      try {
        const done = await orderPieces(
          slug,
          next.map((piece) => piece.id),
        );
        if ("error" in done) {
          setList(before);
          setSaid(done.error);
        } else noteDraftChanged();
      } catch {
        setList(before);
        setSaid(NETWORK);
      }
    });
  };

  const add = () => {
    setSaid(null);
    start(async () => {
      try {
        const patch: PiecePatch = {
          title: "",
          photo_id: null,
          alt: "",
          year: null,
          size: null,
          size_label: "tall",
          materials: "",
          hero: false,
          visible: true,
        };
        const done = await savePiece(slug, null, patch);
        if ("error" in done) {
          setSaid(done.error);
          return;
        }
        setList((current) => [
          ...current,
          {
            id: done.id,
            position: current.length + 1,
            title: "",
            photo: null,
            alt: "",
            year: null,
            size: null,
            size_label: "tall",
            materials: "",
            hero: false,
            visible: true,
            category_ids: [],
          },
        ]);
        setOpen(done.id);
        noteDraftChanged();
      } catch {
        setSaid(NETWORK);
      }
    });
  };

  const duplicate = (piece: DraftPiece) => {
    setSaid(null);
    start(async () => {
      try {
        // The copy is made from what's saved, so save what's waiting first.
        await flushAllSaves();
        const done = await duplicatePiece(slug, piece.id);
        if ("error" in done) {
          setSaid(done.error);
          return;
        }
        setList((current) => {
          const at = current.findIndex((p) => p.id === piece.id);
          const source = at >= 0 ? current[at] : piece;
          const copy = { ...source, id: done.id, hero: false };
          const next = current.slice();
          next.splice(at + 1, 0, copy);
          return next;
        });
        setOpen(done.id);
        noteDraftChanged();
      } catch {
        setSaid(NETWORK);
      }
    });
  };

  const remove = (piece: DraftPiece) => {
    setSaid(null);
    start(async () => {
      try {
        const done = await deletePiece(slug, piece.id);
        if ("error" in done) {
          setSaid(done.error);
        } else {
          setList((current) => current.filter((p) => p.id !== piece.id));
          noteDraftChanged();
        }
      } catch {
        setSaid(NETWORK);
      } finally {
        setDeleting(null);
      }
    });
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${titleOf(list.find((p) => p.id === active.id))}. Use the up and down arrows to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${titleOf(list.find((p) => p.id === active.id))} would be number ${list.findIndex((p) => p.id === over.id) + 1}.`
        : "Not over the list.",
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(list.find((p) => p.id === active.id))} is number ${list.findIndex((p) => p.id === over.id) + 1} now.`
        : "Dropped where it was.",
    onDragCancel: () => "Move canceled. Nothing changed.",
  };
  const end = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(
      list.findIndex((p) => p.id === active.id),
      list.findIndex((p) => p.id === over.id),
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <CategoriesCard
        slug={slug}
        host={host}
        filterPage={filterPage}
        categories={categories}
        counts={counts}
        onCategories={setCategories}
        onDeleted={(gone) =>
          setList((current) =>
            current.map((piece) =>
              categoryIdsOf(piece).includes(gone)
                ? { ...piece, category_ids: categoryIdsOf(piece).filter((one) => one !== gone) }
                : piece,
            ),
          )
        }
      />
      <h2 className="text-title-sm mt-2">Your pieces</h2>
      {list.length === 0 ? (
        <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
          No pieces yet. Add your first one: a photo and a title are all it needs.
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={() => {
            pressed.current = null;
          }}
          onDragEnd={end}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable:
                "Press Space to pick this piece up. Then use the up and down arrows to move it, Space to drop it, or Escape to cancel.",
            },
          }}
        >
          <SortableContext items={list.map((p) => p.id)} strategy={verticalListSortingStrategy}>
            <ol
              ref={listRef}
              className="flex flex-col gap-2"
              aria-label="Your pieces, in site order"
            >
              {list.map((piece, index) => (
                <PieceRow
                  key={piece.id}
                  slug={slug}
                  piece={piece}
                  index={index}
                  count={list.length}
                  categories={categories}
                  open={open === piece.id}
                  busy={pending}
                  onToggle={() => setOpen((current) => (current === piece.id ? null : piece.id))}
                  onMove={(to) => {
                    pressed.current = { id: piece.id, dir: to < index ? "up" : "down" };
                    move(index, to);
                  }}
                  onLocal={(patch) =>
                    setList((current) => {
                      const next =
                        patch.hero !== undefined ? setHero(current, piece.id, patch.hero) : current;
                      return next.map((p) => (p.id === piece.id ? { ...p, ...patch } : p));
                    })
                  }
                  onDuplicate={() => duplicate(piece)}
                  onDelete={() => setDeleting(piece)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={add} disabled={pending}>
          <Plus aria-hidden />
          Add a piece
        </Button>
        {said && (
          <p role="alert" className="text-brick text-sm">
            {said}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${titleOf(deleting ?? undefined)}?`}
        body="It comes off your draft now, and off your site the next time you publish. A version you published before still has it, so Restore on History can bring it back."
        confirm="Delete it"
        danger
        busy={pending}
        onConfirm={() => deleting && remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

type Local = Partial<Omit<DraftPiece, "id" | "position">>;

function PieceRow({
  slug,
  piece,
  index,
  count,
  categories,
  open,
  busy,
  onToggle,
  onMove,
  onLocal,
  onDuplicate,
  onDelete,
}: {
  slug: string;
  piece: DraftPiece;
  index: number;
  count: number;
  categories: DraftCategory[];
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onMove: (to: number) => void;
  onLocal: (patch: Local) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: piece.id });
  const bodyId = useId();
  const title = piece.title.trim() || "Untitled piece";
  const autosave = usePatchAutosave<PiecePatch>((patch) => savePiece(slug, piece.id, patch));

  // A change shows at once and goes to the server a moment later.
  const change = (local: Local, patch: PiecePatch) => {
    onLocal(local);
    autosave.set(patch);
  };

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: transform
          ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      className={cn(
        "border-border bg-card rounded-xl border",
        isDragging && "relative z-10 shadow-lg",
      )}
    >
      <div className="flex items-center gap-2 p-2 sm:gap-3 sm:p-3">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${title}`}
          className="text-muted-foreground hover:bg-hover focus-visible:ring-ring flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 active:cursor-grabbing max-sm:hidden"
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
        <Thumb photo={piece.photo} />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className="hover:bg-hover focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 text-left outline-none focus-visible:ring-2"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span
              className={cn(
                "text-body truncate font-semibold",
                !piece.title.trim() && "text-muted-foreground",
              )}
            >
              {title}
            </span>
            <span className="flex flex-wrap gap-1.5">
              {piece.hero && <Badge tone="open">Top of the page</Badge>}
              {!piece.visible && <Badge tone="closed">Hidden</Badge>}
              {!piece.photo && piece.visible && <Badge tone="waiting">Needs a photo</Badge>}
              {categories
                .filter((one) => categoryIdsOf(piece).includes(one.id))
                .map((one) => (
                  <Badge key={one.id} tone="closed">
                    {one.name.trim() || one.slug}
                  </Badge>
                ))}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
          />
        </button>
        <div className="flex shrink-0 gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="size-9 px-0"
            aria-label={`Move ${title} up`}
            data-move="up"
            data-piece={piece.id}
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
            aria-label={`Move ${title} down`}
            data-move="down"
            data-piece={piece.id}
            disabled={index === count - 1}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown aria-hidden />
          </Button>
        </div>
      </div>

      {open && (
        <div id={bodyId} className="border-border/60 flex flex-col gap-4 border-t p-3 sm:p-5">
          <PieceForm piece={piece} slug={slug} change={change} flush={autosave.flush} />
          {categories.length > 0 && (
            <PieceCategories
              slug={slug}
              piece={piece}
              categories={categories}
              onLocal={(category_ids) => onLocal({ category_ids })}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onDuplicate}
                disabled={busy}
              >
                Duplicate
              </Button>
              <Button type="button" variant="danger" size="sm" onClick={onDelete} disabled={busy}>
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}
      {!open && autosave.state.kind === "error" && (
        <SaveStatus
          className="px-3 pb-2"
          state={autosave.state}
          onRetry={() => void autosave.flush()}
        />
      )}
    </li>
  );
}

function Thumb({ photo }: { photo: DraftPhoto | null }) {
  if (!photo) {
    return (
      <span className="bg-sunken text-muted-foreground flex size-12 shrink-0 items-center justify-center rounded-lg sm:size-14">
        <ImageIcon aria-hidden className="size-5" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- our own public storage, shown small
    <img
      src={photo.url}
      alt=""
      loading="lazy"
      className="bg-sunken size-12 shrink-0 rounded-lg object-cover sm:size-14"
    />
  );
}

/** A whole number in range, or null for an empty box; undefined when it can't be read. */
function readYear(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d{4}$/.test(t)) return undefined;
  const year = Number(t);
  return year >= YEAR_MIN && year <= YEAR_MAX ? year : undefined;
}

function readSize(text: string): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const size = Number(t);
  return size > 0 && size < SIZE_MAX ? size : undefined;
}

function PieceForm({
  slug,
  piece,
  change,
  flush,
}: {
  slug: string;
  piece: DraftPiece;
  change: (local: Local, patch: PiecePatch) => void;
  flush: () => Promise<boolean>;
}) {
  const id = useId();
  const [yearText, setYearText] = useState(piece.year === null ? "" : String(piece.year));
  const [sizeText, setSizeText] = useState(piece.size === null ? "" : String(piece.size));
  const year = readYear(yearText);
  const size = readSize(sizeText);
  const blur = () => void flush();

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <PhotoPicker
        slug={slug}
        label="Photo"
        required
        value={piece.photo ? { id: piece.photo.id, url: piece.photo.url } : null}
        onChange={(photo) =>
          change(
            {
              photo: photo
                ? { id: photo.id, url: photo.url, width: photo.width, height: photo.height }
                : null,
            },
            { photo_id: photo?.id ?? null },
          )
        }
      />
      <div className="flex min-w-0 flex-col gap-4">
        <WordsField
          label="Title"
          required
          value={piece.title}
          limit={PIECE_LIMITS.title}
          onChange={(title) => change({ title }, { title })}
          onBlur={blur}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-year`}>Year</Label>
            <Input
              id={`${id}-year`}
              inputMode="numeric"
              autoComplete="off"
              placeholder="2026"
              value={yearText}
              aria-invalid={year === undefined}
              aria-describedby={year === undefined ? `${id}-year-note` : undefined}
              onChange={(event) => {
                setYearText(event.target.value);
                const next = readYear(event.target.value);
                if (next !== undefined) change({ year: next }, { year: next });
              }}
              onBlur={blur}
            />
            {year === undefined && (
              <p id={`${id}-year-note`} className="text-ochre-text text-meta">
                A year like 2026. This won&apos;t save until it reads as one.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-size`}>Size</Label>
            <Input
              id={`${id}-size`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="24"
              value={sizeText}
              aria-invalid={size === undefined}
              aria-describedby={size === undefined ? `${id}-size-note` : undefined}
              onChange={(event) => {
                setSizeText(event.target.value);
                const next = readSize(event.target.value);
                if (next !== undefined) change({ size: next }, { size: next });
              }}
              onBlur={blur}
            />
            {size === undefined && (
              <p id={`${id}-size-note`} className="text-ochre-text text-meta">
                Just the number, like 24 or 30.5. This won&apos;t save until it reads as one.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-measures`}>The size measures</Label>
            <Select
              id={`${id}-measures`}
              value={piece.size_label}
              onChange={(event) => {
                const label = event.target.value as SizeLabel;
                change({ size_label: label }, { size_label: label });
              }}
              onBlur={blur}
            >
              {SIZE_LABELS.map((label) => (
                <option key={label} value={label}>
                  How {SIZE_LABEL_WORDS[label]} it is
                </option>
              ))}
            </Select>
          </div>
        </div>
        <WordsField
          label="Materials"
          value={piece.materials}
          limit={PIECE_LIMITS.materials}
          placeholder="Wool on cotton backing"
          onChange={(materials) => change({ materials }, { materials })}
          onBlur={blur}
        />
        <WordsField
          label="Describe the photo (alt text)"
          value={piece.alt}
          limit={PIECE_LIMITS.alt}
          multiline
          rows={2}
          help="Describes the photo for people who can't see it, and for search engines. If you leave it blank we'll use the title."
          onChange={(alt) => change({ alt }, { alt })}
          onBlur={blur}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Where it shows</legend>
          <label className="text-body flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 size-4"
              checked={piece.hero}
              onChange={(event) => {
                const hero = event.target.checked;
                change({ hero }, { hero });
              }}
            />
            <span>
              Show at the top of the page
              <span className="text-muted-foreground text-meta block">
                One piece at a time: ticking this one unticks any other.
              </span>
            </span>
          </label>
          <label className="text-body flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 size-4"
              checked={piece.visible}
              onChange={(event) => {
                const visible = event.target.checked;
                change({ visible }, { visible });
              }}
            />
            <span>
              Show on the site
              <span className="text-muted-foreground text-meta block">
                Untick to keep it here without showing it.
              </span>
            </span>
          </label>
        </fieldset>
      </div>
    </div>
  );
}

/**
 * "Categories" for one piece: a tick for each, saved at once (not with the
 * rest of the form), in the categories' own order. A refusal puts the ticks
 * back and says why.
 */
function PieceCategories({
  slug,
  piece,
  categories,
  onLocal,
}: {
  slug: string;
  piece: DraftPiece;
  categories: DraftCategory[];
  onLocal: (ids: string[]) => void;
}) {
  const [said, setSaid] = useState<string | null>(null);
  // One save at a time: the boxes wait while one is on its way, so a refusal
  // never puts back a list older than what's ticked.
  const [pending, start] = useTransition();
  const ticked = new Set(categoryIdsOf(piece));
  const title = piece.title.trim() || "this piece";

  const tick = (id: string, on: boolean) => {
    if (pending) return;
    const before = categoryIdsOf(piece);
    const want = new Set(before);
    if (on) want.add(id);
    else want.delete(id);
    const next = categories.filter((one) => want.has(one.id)).map((one) => one.id);
    onLocal(next);
    setSaid(null);
    start(async () => {
      try {
        const done = await setPieceCategories(slug, piece.id, next);
        if ("error" in done) {
          onLocal(before);
          setSaid(done.error);
        } else noteDraftChanged();
      } catch {
        onLocal(before);
        setSaid(NETWORK);
      }
    });
  };

  return (
    <fieldset
      className="border-border flex flex-col gap-2 rounded-xl border p-3"
      aria-busy={pending}
    >
      <legend className="text-label px-1 font-semibold">Categories</legend>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {categories.map((one) => (
          <li key={one.id}>
            <label className="text-body flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4"
                checked={ticked.has(one.id)}
                disabled={pending}
                onChange={(event) => tick(one.id, event.target.checked)}
              />
              {one.name.trim() || one.slug}
              <span className="sr-only"> for {title}</span>
            </label>
          </li>
        ))}
      </ul>
      {said && (
        <p role="alert" className="text-brick text-meta">
          {said}
        </p>
      )}
    </fieldset>
  );
}
