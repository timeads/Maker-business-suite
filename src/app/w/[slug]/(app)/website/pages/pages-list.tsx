"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { ArrowDown, ArrowUp, GripVertical, House, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { MAX_PAGES, PAGE_LIMITS, slugFrom, slugOk } from "@/lib/website/sections";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "../confirm-dialog";
import { OwnMenuNote } from "../menu/own-menu-note";
import { deletePage, orderPages, savePage } from "../page-actions";
import { noteDraftChanged } from "../use-autosave";
import { moveTo, pagePath, slugProblem } from "./section-spots";
import type { EditorPage } from "./types";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

/**
 * The site's pages in header order. Home is first and stays there: it can't
 * be moved or deleted. Every other page moves by its handle (drag or
 * keyboard) or its up and down buttons; each can be renamed, shown in the
 * header or not, opened, and deleted. Changes save at once. While the
 * workspace arranges its header itself (`ownMenu`), the header ticks and
 * badges give way to one line pointing at Website → Menu.
 */
export function PagesList({
  slug,
  host,
  initial,
  ownMenu = false,
}: {
  slug: string;
  host: string;
  initial: EditorPage[];
  ownMenu?: boolean;
}) {
  const router = useRouter();
  const [list, setList] = useState(initial);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [deleting, setDeleting] = useState<EditorPage | null>(null);

  const home = list.find((page) => page.slug === "") ?? null;
  const others = list.filter((page) => page.slug !== "");
  const titleOf = (page: EditorPage | null | undefined) => page?.title.trim() || "Untitled page";

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Focus goes back to the up or down button pressed once the list draws again.
  const listRef = useRef<HTMLOListElement>(null);
  const pressed = useRef<{ id: string; dir: "up" | "down" } | null>(null);
  useLayoutEffect(() => {
    const want = pressed.current;
    const root = listRef.current;
    if (!want || !root) return;
    const active = document.activeElement;
    const button = (dir: "up" | "down") =>
      root.querySelector<HTMLButtonElement>(
        `button[data-move="${dir}"][data-page="${CSS.escape(want.id)}"]`,
      );
    const same = button(want.dir);
    const other = button(want.dir === "up" ? "down" : "up");
    if (active && active !== document.body && active !== same && active !== other) return;
    const target = same && !same.disabled ? same : other;
    if (target && active !== target) target.focus();
  }, [list]);

  /** Moves among the pages after home (indexes into `others`). */
  const move = (from: number, to: number) => {
    if (pending) return;
    if (to < 0 || to >= others.length || from === to) return;
    const before = list;
    const next = [...(home ? [home] : []), ...moveTo(others, from, to)];
    setList(next);
    setSaid(null);
    start(async () => {
      try {
        const done = await orderPages(
          slug,
          next.map((page) => page.id),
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

  const change = (page: EditorPage, patch: { title?: string; in_nav?: boolean }) => {
    const before = list;
    setList((current) => current.map((p) => (p.id === page.id ? { ...p, ...patch } : p)));
    setSaid(null);
    start(async () => {
      try {
        const done = await savePage(slug, page.id, patch);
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

  const remove = (page: EditorPage) => {
    setSaid(null);
    start(async () => {
      try {
        const done = await deletePage(slug, page.id);
        if ("error" in done) setSaid(done.error);
        else {
          setList((current) => current.filter((p) => p.id !== page.id));
          noteDraftChanged();
          // The helpers' cards above are drawn by the server: a Classes or Work page gone offers them again.
          router.refresh();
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
      `Picked up ${titleOf(others.find((p) => p.id === active.id))}. Use the up and down arrows to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${titleOf(others.find((p) => p.id === active.id))} would be page ${others.findIndex((p) => p.id === over.id) + 2}.`
        : "Not over the list.",
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(others.find((p) => p.id === active.id))} is page ${others.findIndex((p) => p.id === over.id) + 2} now.`
        : "Dropped where it was.",
    onDragCancel: () => "Move canceled. Nothing changed.",
  };
  const end = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(
      others.findIndex((p) => p.id === active.id),
      others.findIndex((p) => p.id === over.id),
    );
  };

  const base = `/w/${slug}/website/pages`;

  return (
    <div className="flex flex-col gap-4">
      {ownMenu && <OwnMenuNote slug={slug} />}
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
              "Press Space to pick this page up. Then use the up and down arrows to move it, Space to drop it, or Escape to cancel.",
          },
        }}
      >
        <SortableContext items={others.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <ol
            ref={listRef}
            className="flex flex-col gap-2"
            aria-label="Your pages, in the order they show in the header"
          >
            {home && (
              <PageRow
                page={home}
                host={host}
                href={`${base}/${home.id}`}
                busy={pending}
                ownMenu={ownMenu}
                onRename={(title) => change(home, { title })}
              />
            )}
            {others.map((page, index) => (
              <SortablePageRow
                key={page.id}
                page={page}
                host={host}
                href={`${base}/${page.id}`}
                index={index}
                count={others.length}
                busy={pending}
                ownMenu={ownMenu}
                onMove={(to) => {
                  pressed.current = { id: page.id, dir: to < index ? "up" : "down" };
                  move(index, to);
                }}
                onRename={(title) => change(page, { title })}
                onInNav={(in_nav) => change(page, { in_nav })}
                onDelete={() => setDeleting(page)}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      {said && (
        <p role="alert" className="text-brick text-meta">
          {said}
        </p>
      )}

      <AddPage
        slug={slug}
        host={host}
        taken={list.map((page) => page.slug)}
        full={list.length >= MAX_PAGES}
        ownMenu={ownMenu}
        onAdded={(id) => {
          noteDraftChanged();
          router.push(`${base}/${id}`);
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${titleOf(deleting)}?`}
        body="The page and its sections come off your draft now, and off your site the next time you publish. You can bring it back from History, from any version you published with it."
        confirm="Delete the page"
        danger
        busy={pending}
        onConfirm={() => deleting && remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

type RowProps = {
  page: EditorPage;
  host: string;
  href: string;
  busy: boolean;
  /** The header is the workspace's own menu: no header ticks or badges here. */
  ownMenu: boolean;
  onRename: (title: string) => void;
};

/** Home: first, fixed, never deleted. */
function PageRow(props: RowProps) {
  return (
    <li className="border-border bg-card rounded-xl border">
      <RowBody {...props} lead={<HomeMark />} />
    </li>
  );
}

function HomeMark() {
  return (
    <span className="text-muted-foreground flex size-9 shrink-0 items-center justify-center max-sm:hidden">
      <House aria-hidden className="size-4" />
    </span>
  );
}

function SortablePageRow({
  index,
  count,
  onMove,
  onInNav,
  onDelete,
  ...props
}: RowProps & {
  index: number;
  count: number;
  onMove: (to: number) => void;
  onInNav: (inNav: boolean) => void;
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
  } = useSortable({ id: props.page.id });
  const title = props.page.title.trim() || "Untitled page";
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
      <RowBody
        {...props}
        lead={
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
        }
        extra={
          <>
            {!props.ownMenu && (
              <label className="text-meta flex items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={props.page.in_nav}
                  disabled={props.busy}
                  onChange={(event) => onInNav(event.target.checked)}
                />
                Show in the header
              </label>
            )}
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={props.busy}
              onClick={onDelete}
            >
              Delete
            </Button>
          </>
        }
        moves={
          <div className="flex shrink-0 gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="size-9 px-0"
              aria-label={`Move ${title} up`}
              data-move="up"
              data-page={props.page.id}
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
              data-page={props.page.id}
              disabled={index === count - 1}
              onClick={() => onMove(index + 1)}
            >
              <ArrowDown aria-hidden />
            </Button>
          </div>
        }
      />
    </li>
  );
}

function RowBody({
  page,
  host,
  href,
  busy,
  ownMenu,
  onRename,
  lead,
  extra,
  moves,
}: RowProps & { lead: React.ReactNode; extra?: React.ReactNode; moves?: React.ReactNode }) {
  const id = useId();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(page.title);
  const isHome = page.slug === "";
  const title = page.title.trim() || "Untitled page";

  const finish = (keep: boolean) => {
    setRenaming(false);
    const next = draft.trim();
    if (keep && next && next !== page.title) onRename(next);
    else setDraft(page.title);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 p-2 sm:gap-3 sm:p-3">
      {lead}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {renaming ? (
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={`${id}-title`} className="sr-only">
              Page title
            </Label>
            <Input
              id={`${id}-title`}
              autoFocus
              value={draft}
              maxLength={PAGE_LIMITS.title}
              className="max-w-sm"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => finish(true)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  finish(true);
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  finish(false);
                }
              }}
            />
          </div>
        ) : (
          <Link
            href={href}
            className={cn(
              "text-body w-fit truncate font-semibold hover:underline",
              !page.title.trim() && "text-muted-foreground",
            )}
          >
            {title}
          </Link>
        )}
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-meta text-muted-foreground font-read break-all">
            {isHome ? "/" : pagePath(page.slug)}
            <span className="sr-only"> on {host}</span>
          </span>
          {isHome ? (
            <Badge tone="closed">Home page</Badge>
          ) : (
            page.in_nav && !ownMenu && <Badge tone="open">In the header</Badge>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href={href}>
            Open<span className="sr-only"> {title}</span>
          </Link>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy || renaming}
          onClick={() => {
            setDraft(page.title);
            setRenaming(true);
          }}
        >
          Rename<span className="sr-only"> {title}</span>
        </Button>
        {extra}
      </div>
      {moves}
    </div>
  );
}

/** "Add a page": a title, its address (made from the title until changed) and the header tick (unticked to start). */
function AddPage({
  slug,
  host,
  taken,
  full,
  ownMenu,
  onAdded,
}: {
  slug: string;
  host: string;
  taken: string[];
  full: boolean;
  ownMenu: boolean;
  onAdded: (id: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [address, setAddress] = useState("");
  const [ownAddress, setOwnAddress] = useState(false);
  // Off until ticked (docs/website-menu.md): a new page joins the header only when asked.
  const [inNav, setInNav] = useState(false);
  const [tried, setTried] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const takenSet = new Set(taken.filter(Boolean));
  const shown = ownAddress ? address : title.trim() ? slugFrom(title, takenSet) : "";
  const problem = slugProblem(shown, slugOk, taken);
  const titleProblem = title.trim() ? null : "Give the page a title.";

  if (full) {
    return (
      <p className="text-muted-foreground text-meta">
        Your site has {MAX_PAGES} pages, as many as it can hold. Delete one to add another.
      </p>
    );
  }

  if (!open) {
    return (
      <div>
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          Add a page
        </Button>
      </div>
    );
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    setSaid(null);
    if (titleProblem || problem) return;
    start(async () => {
      try {
        const done = await savePage(slug, null, {
          title: title.trim(),
          slug: shown,
          in_nav: ownMenu ? false : inNav,
        });
        if ("error" in done) setSaid(done.error);
        else if (done.id) onAdded(done.id);
      } catch {
        setSaid(NETWORK);
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Add a page</CardTitle>
        <CardDescription>
          A page of its own, like Press, Questions or Studio. You&apos;ll add its sections next.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex max-w-xl flex-col gap-4" onSubmit={submit} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-title`}>Title</Label>
            <Input
              id={`${id}-title`}
              value={title}
              maxLength={PAGE_LIMITS.title}
              autoFocus
              aria-invalid={tried && Boolean(titleProblem)}
              aria-describedby={tried && titleProblem ? `${id}-title-note` : undefined}
              onChange={(event) => setTitle(event.target.value)}
            />
            {tried && titleProblem && (
              <p id={`${id}-title-note`} className="text-brick text-meta">
                {titleProblem}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-slug`}>Address</Label>
            <div className="flex min-w-0 items-center gap-1">
              <span className="text-muted-foreground text-body shrink-0" aria-hidden>
                {host}/
              </span>
              <Input
                id={`${id}-slug`}
                value={shown}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={Boolean(shown || tried) && Boolean(problem)}
                aria-describedby={`${id}-slug-help`}
                onChange={(event) => {
                  setOwnAddress(true);
                  setAddress(event.target.value.trim().toLowerCase());
                }}
              />
            </div>
            <p
              id={`${id}-slug-help`}
              className={cn(
                "text-meta",
                (shown || tried) && problem ? "text-brick" : "text-muted-foreground",
              )}
            >
              {(shown || tried) && problem
                ? problem
                : `The page will be at ${host}/${shown || "…"}. Made from the title; change it if you like.`}
            </p>
          </div>
          {ownMenu ? (
            <OwnMenuNote slug={slug} />
          ) : (
            <label className="text-body flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4"
                checked={inNav}
                onChange={(event) => setInNav(event.target.checked)}
              />
              Show in the header
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Adding…" : "Add the page"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                setTried(false);
                setSaid(null);
              }}
            >
              Cancel
            </Button>
            {said && (
              <p role="alert" className="text-brick text-meta">
                {said}
              </p>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
