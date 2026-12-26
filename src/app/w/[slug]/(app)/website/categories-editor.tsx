"use client";

import { useId, useLayoutEffect, useRef, useState, useTransition } from "react";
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
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { CATEGORY_LIMITS, CATEGORY_WORDS, categoryProblem } from "@/lib/website/categories";
import type { CategoryPatch } from "@/lib/website/categories";
import type { DraftCategory } from "@/lib/website/data";
import { slugFrom } from "@/lib/website/sections";
import { cn } from "@/lib/utils";
import { deleteCategory, orderCategories, saveCategory } from "./category-actions";
import { ConfirmDialog } from "./confirm-dialog";
import { WordsField } from "./fields";
import { moveTo } from "./pages/section-spots";
import { SaveStatus } from "./save-status";
import { noteDraftChanged, usePatchAutosave, type SaveResult } from "./use-autosave";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

const MAX_CATEGORIES = CATEGORY_LIMITS.count;
const NAME = { max: CATEGORY_LIMITS.name, hint: 24 };
const DESCRIPTION = { max: CATEGORY_LIMITS.description, hint: 300 };

/** The database's words end without a full stop; ours on screen do. */
const sentence = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`);

const nameOf = (category: DraftCategory | null | undefined) =>
  category?.name.trim() || "this category";
const describe = (category: DraftCategory) => category.description ?? "";

/** Why a category's name, address or description can't be saved, or null. Taken addresses too. */
function problemOf(
  next: { slug: string; name: string; description: string },
  taken: readonly string[],
): string | null {
  if (!next.name.trim()) return CATEGORY_WORDS.name;
  if (taken.includes(next.slug)) return sentence(CATEGORY_WORDS.taken);
  return categoryProblem(next.slug, next.name, next.description);
}

/**
 * Website → Pieces → Categories: the groups her pieces are sorted into, in
 * the order the site lists them. Each can be renamed, given a new address
 * and a description (saved as typed), moved by its handle (drag or keyboard)
 * or its up and down buttons, and deleted; the pieces in it stay. Adding is
 * a name and an address made from it. The categories live in the parent,
 * which also keeps each piece's ticks.
 */
export function CategoriesCard({
  slug,
  host,
  filterPage,
  categories,
  counts,
  onCategories,
  onDeleted,
}: {
  slug: string;
  /** "yourname.com", for showing addresses. */
  host: string;
  /** The page whose work section shows the categories ("work" until there is one). */
  filterPage: string;
  categories: DraftCategory[];
  /** How many pieces are in each category, by id. */
  counts: Map<string, number>;
  onCategories: (update: (current: DraftCategory[]) => DraftCategory[]) => void;
  onDeleted: (id: string) => void;
}) {
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DraftCategory | null>(null);
  // The row's own saves, settled before it is deleted (so none is sent after).
  const settleDeleting = useRef<(() => Promise<void>) | null>(null);
  const prefix = `${host}/${filterPage}/`;
  const full = categories.length >= MAX_CATEGORIES;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Focus goes back to the up or down button pressed once the list draws again (as Pages does).
  const listRef = useRef<HTMLOListElement>(null);
  const pressed = useRef<{ id: string; dir: "up" | "down" } | null>(null);
  useLayoutEffect(() => {
    const want = pressed.current;
    const root = listRef.current;
    if (!want || !root) return;
    const active = document.activeElement;
    const button = (dir: "up" | "down") =>
      root.querySelector<HTMLButtonElement>(
        `button[data-move="${dir}"][data-category="${CSS.escape(want.id)}"]`,
      );
    const same = button(want.dir);
    const other = button(want.dir === "up" ? "down" : "up");
    if (active && active !== document.body && active !== same && active !== other) return;
    const target = same && !same.disabled ? same : other;
    if (target && active !== target) target.focus();
  }, [categories]);

  const move = (from: number, to: number) => {
    if (pending) return;
    if (to < 0 || to >= categories.length || from === to) return;
    const before = categories;
    const next = moveTo(categories, from, to);
    onCategories(() => next);
    setSaid(null);
    start(async () => {
      try {
        const done = await orderCategories(
          slug,
          next.map((one) => one.id),
        );
        if ("error" in done) {
          onCategories(() => before);
          setSaid(done.error);
        } else noteDraftChanged();
      } catch {
        onCategories(() => before);
        setSaid(NETWORK);
      }
    });
  };

  const remove = (category: DraftCategory) => {
    setSaid(null);
    start(async () => {
      try {
        await settleDeleting.current?.();
        const done = await deleteCategory(slug, category.id);
        if ("error" in done) setSaid(done.error);
        else {
          onCategories((current) => current.filter((one) => one.id !== category.id));
          onDeleted(category.id);
          noteDraftChanged();
        }
      } catch {
        setSaid(NETWORK);
      } finally {
        settleDeleting.current = null;
        setDeleting(null);
      }
    });
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${nameOf(categories.find((c) => c.id === active.id))}. Use the up and down arrows to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${nameOf(categories.find((c) => c.id === active.id))} would be number ${categories.findIndex((c) => c.id === over.id) + 1}.`
        : "Not over the list.",
    onDragEnd: ({ active, over }) =>
      over
        ? `${nameOf(categories.find((c) => c.id === active.id))} is number ${categories.findIndex((c) => c.id === over.id) + 1} now.`
        : "Dropped where it was.",
    onDragCancel: () => "Move canceled. Nothing changed.",
  };
  const end = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(
      categories.findIndex((c) => c.id === active.id),
      categories.findIndex((c) => c.id === over.id),
    );
  };

  const deletingCount = deleting ? (counts.get(deleting.id) ?? 0) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Categories</CardTitle>
        <CardDescription>
          Groups for your pieces, like Vases or Rugs. A piece can be in more than one. Your work
          section can show one category, or all of them as links above the pieces.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {categories.length === 0 ? (
          <p className="text-muted-foreground text-meta">
            No categories yet. You don&apos;t need any: they&apos;re there if you&apos;d like to
            sort your work.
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
                  "Press Space to pick this category up. Then use the up and down arrows to move it, Space to drop it, or Escape to cancel.",
              },
            }}
          >
            <SortableContext
              items={categories.map((c) => c.id)}
              strategy={verticalListSortingStrategy}
            >
              <ol
                ref={listRef}
                className="flex flex-col gap-2"
                aria-label="Your categories, in order"
              >
                {categories.map((category, index) => (
                  <CategoryRow
                    key={category.id}
                    slug={slug}
                    prefix={prefix}
                    category={category}
                    taken={categories.filter((c) => c.id !== category.id).map((c) => c.slug)}
                    count={counts.get(category.id) ?? 0}
                    index={index}
                    total={categories.length}
                    open={open === category.id}
                    busy={pending}
                    onToggle={() => setOpen((now) => (now === category.id ? null : category.id))}
                    onMove={(to) => {
                      pressed.current = { id: category.id, dir: to < index ? "up" : "down" };
                      move(index, to);
                    }}
                    onLocal={(patch) =>
                      onCategories((current) =>
                        current.map((c) => (c.id === category.id ? { ...c, ...patch } : c)),
                      )
                    }
                    onDelete={(settle) => {
                      settleDeleting.current = settle;
                      setDeleting(category);
                    }}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}

        {said && (
          <p role="alert" className="text-brick text-meta">
            {said}
          </p>
        )}

        <AddCategory
          slug={slug}
          prefix={prefix}
          taken={categories.map((c) => c.slug)}
          full={full}
          onAdded={(made) => {
            onCategories((current) => [...current, made]);
            noteDraftChanged();
          }}
        />

        <ConfirmDialog
          open={deleting !== null}
          title={`Delete ${nameOf(deleting)}?`}
          body={
            <div className="flex flex-col gap-2">
              <p>
                {deletingCount === 0
                  ? "No pieces are in it."
                  : `${deletingCount === 1 ? "1 piece is" : `${deletingCount} pieces are`} in it.`}{" "}
                The pieces stay, on your site and in any other categories; only the category goes.
              </p>
              <p>
                A work section showing just this category shows all your pieces instead, and links
                to it won&apos;t go anywhere.
              </p>
            </div>
          }
          confirm="Delete the category"
          danger
          busy={pending}
          onConfirm={() => deleting && remove(deleting)}
          onCancel={() => {
            settleDeleting.current = null;
            setDeleting(null);
          }}
        />
      </CardContent>
    </Card>
  );
}

function CategoryRow({
  slug,
  prefix,
  category,
  taken,
  count,
  index,
  total,
  open,
  busy,
  onToggle,
  onMove,
  onLocal,
  onDelete,
}: {
  slug: string;
  prefix: string;
  category: DraftCategory;
  taken: string[];
  count: number;
  index: number;
  total: number;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onMove: (to: number) => void;
  onLocal: (patch: Partial<DraftCategory>) => void;
  /** Asks to delete it, handing over how to settle its saves first. */
  onDelete: (settle: () => Promise<void>) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: category.id });
  const id = useId();
  const name = nameOf(category);
  const autosave = usePatchAutosave<CategoryPatch>(async (patch): Promise<SaveResult> => {
    const done = await saveCategory(slug, category.id, patch);
    return "error" in done ? { error: done.error } : { ok: true };
  });
  const blur = () => void autosave.flush();
  // Before the delete: send what's waiting, then drop anything the server refused.
  const settle = async () => {
    await autosave.flush();
    await autosave.discard();
  };
  // What's typed, even before it can be saved (the address and name are checked first).
  const [typed, setTyped] = useState({
    slug: category.slug,
    name: category.name,
    description: describe(category),
  });
  const problem = problemOf(typed, taken);

  const change = (patch: Partial<typeof typed>) => {
    const next = { ...typed, ...patch };
    setTyped(next);
    if (problemOf(next, taken)) return;
    onLocal(patch);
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
      <div className="flex items-center gap-2 p-2 sm:gap-3">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${name}`}
          className="text-muted-foreground hover:bg-hover focus-visible:ring-ring flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 active:cursor-grabbing max-sm:hidden"
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={`${id}-body`}
          className="hover:bg-hover focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 text-left outline-none focus-visible:ring-2"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body truncate font-semibold">{category.name.trim() || "—"}</span>
            <span className="text-meta text-muted-foreground font-read truncate">
              {prefix}
              {category.slug}
            </span>
          </span>
          <Badge tone={count === 0 ? "waiting" : "closed"}>
            {count === 0 ? "No pieces yet" : count === 1 ? "1 piece" : `${count} pieces`}
          </Badge>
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
            aria-label={`Move ${name} up`}
            data-move="up"
            data-category={category.id}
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
            aria-label={`Move ${name} down`}
            data-move="down"
            data-category={category.id}
            disabled={index === total - 1}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown aria-hidden />
          </Button>
        </div>
      </div>

      {open && (
        <div id={`${id}-body`} className="border-border/60 flex flex-col gap-4 border-t p-3 sm:p-4">
          <WordsField
            label="Name"
            required
            value={typed.name}
            limit={NAME}
            onChange={(value) => change({ name: value })}
            onBlur={blur}
          />
          <AddressField
            id={`${id}-slug`}
            prefix={prefix}
            value={typed.slug}
            help="Changing it changes the category's link: buttons and menu items that went to the old address won't find it."
            onChange={(value) => change({ slug: value })}
            onBlur={blur}
          />
          <WordsField
            label="Description"
            value={typed.description}
            limit={DESCRIPTION}
            multiline
            rows={3}
            help="Shown under the heading when someone picks this category. If you like."
            onChange={(value) => change({ description: value })}
            onBlur={blur}
          />
          {problem && (
            <p role="alert" className="text-brick text-meta">
              {problem} This won&apos;t save until it&apos;s fixed.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() => onDelete(settle)}
            >
              Delete<span className="sr-only"> {name}</span>
            </Button>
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

function AddressField({
  id,
  prefix,
  value,
  help,
  onChange,
  onBlur,
}: {
  id: string;
  prefix: string;
  value: string;
  help: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Address</Label>
      <div className="flex min-w-0 items-center gap-1">
        <span className="text-muted-foreground text-body shrink-0" aria-hidden>
          {prefix}
        </span>
        <Input
          id={id}
          value={value}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={`${id}-help`}
          onChange={(event) => onChange(event.target.value.toLowerCase().replace(/\s/g, "-"))}
          onBlur={onBlur}
        />
      </div>
      <p id={`${id}-help`} className="text-meta text-muted-foreground">
        {help}
      </p>
    </div>
  );
}

/** "Add a category": its name, and an address made from it until changed. */
function AddCategory({
  slug,
  prefix,
  taken,
  full,
  onAdded,
}: {
  slug: string;
  prefix: string;
  taken: string[];
  full: boolean;
  onAdded: (made: DraftCategory) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [ownAddress, setOwnAddress] = useState(false);
  const [tried, setTried] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (full) {
    return (
      <div className="flex flex-col gap-1">
        <div>
          <Button type="button" variant="outline" disabled>
            <Plus aria-hidden />
            Add a category
          </Button>
        </div>
        <p className="text-muted-foreground text-meta">
          You have {MAX_CATEGORIES} categories, as many as a site can hold. Delete one to add
          another.
        </p>
      </div>
    );
  }

  if (!open) {
    return (
      <div>
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          Add a category
        </Button>
      </div>
    );
  }

  const shown = ownAddress ? address : name.trim() ? slugFrom(name, new Set(taken)) : "";
  const problem = problemOf({ slug: shown, name, description: "" }, taken);

  const close = () => {
    setOpen(false);
    setName("");
    setAddress("");
    setOwnAddress(false);
    setTried(false);
    setSaid(null);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    setSaid(null);
    if (problem) return;
    start(async () => {
      try {
        const done = await saveCategory(slug, null, { name: name.trim(), slug: shown });
        if ("error" in done) {
          setSaid(done.error);
          return;
        }
        if (!done.id) return;
        onAdded({
          id: done.id,
          position: taken.length + 1,
          slug: shown,
          name: name.trim(),
          description: null,
        });
        close();
      } catch {
        setSaid(NETWORK);
      }
    });
  };

  return (
    <form
      className="border-border flex max-w-xl flex-col gap-4 rounded-xl border p-3"
      aria-label="Add a category"
      onSubmit={submit}
      noValidate
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={name}
          autoFocus
          autoComplete="off"
          placeholder="Vases"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <AddressField
        id={`${id}-slug`}
        prefix={prefix}
        value={shown}
        help="Made from the name; change it if you like."
        onChange={(value) => {
          setOwnAddress(true);
          setAddress(value);
        }}
      />
      {(tried || (shown && ownAddress)) && problem && (
        <p role="alert" className="text-brick text-meta">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Adding…" : "Add the category"}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={close}>
          Cancel
        </Button>
        {said && (
          <p role="alert" className="text-brick text-meta">
            {said}
          </p>
        )}
      </div>
    </form>
  );
}
