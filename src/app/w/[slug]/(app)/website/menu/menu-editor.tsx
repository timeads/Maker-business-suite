"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripVertical,
  IndentDecrease,
  IndentIncrease,
  Plus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { categoryLinkTarget } from "@/lib/website/categories";
import type { DraftCategory, DraftPage, DraftPiece } from "@/lib/website/data";
import {
  MENU_LIMITS,
  MENU_WORDS,
  automaticMenu,
  countsProblem,
  itemMissing,
  menuLinkTarget,
  shownCountsProblem,
  type MenuRow,
} from "@/lib/website/menu";
import { previewBus } from "@/lib/website/preview-bus";
import { linkOk } from "@/lib/website/sections";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "../confirm-dialog";
import { LivePreview } from "../live-preview";
import { deleteMenuItem, orderMenu, saveMenuItem, setOwnMenu, startMenu } from "../menu-actions";
import {
  CategorySelect,
  NO_CATEGORY_LINKS,
  linkChoices,
  type LinkPage,
} from "../pages/button-editor";
import {
  categoryChoices,
  categoryWarning,
  isCategoryLink,
  type CategoryChoice,
} from "../pages/category-links";
import { SplitView } from "../pages/[id]/page-editor";
import { moveTo } from "../pages/section-spots";
import { SaveStatus } from "../save-status";
import { flushAllSaves, noteDraftChanged, usePatchAutosave } from "../use-autosave";
import {
  addProblem,
  canIndent,
  canOutdent,
  indented,
  levelIds,
  linkWords,
  menuTree,
  outdentOrder,
  withOrder,
} from "./menu-tree";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";
const SAVE_FIRST =
  "A change you made didn't save, so nothing moved. Save it again (Try again beside it), then move it.";

type Result = { ok: true; revision?: number; id?: string } | { error: string };
type ItemPatch = {
  parent_id?: string | null;
  label?: string;
  link?: string | null;
  hidden?: boolean;
};

/** Characters as the site counts a label: trimmed, an emoji is one. */
const labelLength = (label: string) => [...label.trim()].length;
const nameOf = (item: MenuRow | null | undefined) => item?.label.trim() || "this item";

/**
 * Links to one category of the work: the choices (under each page that
 * shows the categories) and what to say when one won't lead anywhere.
 */
type CategoryLinks = {
  choices: CategoryChoice[];
  warn: (link: string | null) => string | null;
};

function useCategoryLinks(
  linkPages: LinkPage[],
  categories: DraftCategory[],
  pieces: DraftPiece[],
): CategoryLinks {
  return useMemo(
    () => ({
      choices: categoryChoices(linkPages, categories),
      warn: (link) =>
        link && isCategoryLink(link)
          ? categoryWarning(categoryLinkTarget(link, linkPages, categories, pieces), "item")
          : null,
    }),
    [linkPages, categories, pieces],
  );
}

const notFinished = (missing: string[]) =>
  missing.length === 0
    ? null
    : `Not finished: it won't show on your site or in the preview until it has ${missing.join(" and ")}.`;

/**
 * The Menu screen (docs/website-menu.md): the header made automatically, or
 * the business's own menu, on the left; the live preview of the home page on
 * the right on a desktop (resizable or hidden), or as a "Preview" tab on a
 * phone, exactly as the page editor lays it out. The editor below is drawn
 * again from the server whenever the switch flips (its `key`), so "Arrange
 * it myself" and "Go back" always show what the database now holds, and
 * whenever a change went only part of the way or we lost touch with the
 * server (`reread`: the page is read again, then the editor starts afresh
 * from it, keeping the words it had to say and the button to focus).
 */
export function MenuScreen({
  slug,
  ownMenu,
  items,
  pages,
  canWrite,
  previewUrl,
  settingsHref,
  canSetUp,
  categories = [],
  pieces = [],
}: {
  slug: string;
  ownMenu: boolean;
  items: MenuRow[];
  pages: DraftPage[];
  /** The work's categories and pieces, for links to one category. */
  categories?: DraftCategory[];
  pieces?: DraftPiece[];
  canWrite: boolean;
  previewUrl: string | null;
  settingsHref: string;
  canSetUp: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [previewShown, setPreviewShown] = useState(true);
  const [previewWidth, setPreviewWidth] = useState(45);

  // Reading the menu again: once the refresh has landed, the editor is drawn
  // anew (a new `key`), so its `useState(initial)` takes what the server holds.
  const [refreshing, startRefresh] = useTransition();
  const [generation, setGeneration] = useState(0);
  const [carried, setCarried] = useState<Said | null>(null);
  const rereading = useRef(false);
  const pressedRef = useRef<Pressed | null>(null);
  const reread = useCallback(
    (said: Said | null) => {
      setCarried(said);
      rereading.current = true;
      startRefresh(() => router.refresh());
    },
    [router],
  );
  useEffect(() => {
    if (refreshing || !rereading.current) return;
    rereading.current = false;
    setGeneration((n) => n + 1);
  }, [refreshing]);

  // A section clicked in the preview opens its card on its page.
  useEffect(
    () =>
      previewBus.on("select", ({ section }) => {
        const owner = pages.find((one) => one.sections.some((s) => s.id === section));
        if (!owner) return;
        void flushAllSaves().then(() =>
          router.push(
            `/w/${slug}/website/pages/${owner.id}?section=${encodeURIComponent(section)}`,
          ),
        );
      }),
    [pages, router, slug],
  );

  const editor = ownMenu ? (
    <OwnMenuEditor
      key={`own-${generation}`}
      slug={slug}
      initial={items}
      initialSaid={carried}
      pages={pages}
      categories={categories}
      pieces={pieces}
      canWrite={canWrite}
      pressedRef={pressedRef}
      reread={reread}
    />
  ) : (
    <AutomaticMenu
      key="automatic"
      slug={slug}
      pages={pages}
      categories={categories}
      pieces={pieces}
      hasItems={items.length > 0}
      canWrite={canWrite}
    />
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Phones: one thing at a time. */}
      <div role="tablist" aria-label="Edit or preview" className="flex gap-2 lg:hidden">
        {(["edit", "preview"] as const).map((one) => (
          <Button
            key={one}
            type="button"
            role="tab"
            aria-selected={tab === one}
            variant={tab === one ? "dark" : "outline"}
            size="sm"
            onClick={() => setTab(one)}
          >
            {one === "edit" ? "Edit" : "Preview"}
          </Button>
        ))}
      </div>
      {/* Desktops: the preview beside, or out of the way. */}
      <div className="flex justify-end max-lg:hidden">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={!previewShown}
          onClick={() => setPreviewShown((shown) => !shown)}
        >
          {previewShown ? "Hide preview" : "Show preview"}
        </Button>
      </div>

      <SplitView
        shown={previewShown}
        width={previewWidth}
        onWidth={setPreviewWidth}
        editor={<div className={cn("min-w-0", tab !== "edit" && "max-lg:hidden")}>{editor}</div>}
        preview={
          <div
            className={cn(
              "min-w-0",
              tab !== "preview" && "max-lg:hidden",
              !previewShown && "lg:hidden",
            )}
          >
            <LivePreview
              previewUrl={previewUrl}
              pagePath=""
              settingsHref={settingsHref}
              canSetUp={canSetUp}
              className="h-[calc(100dvh-14rem)] min-h-96 lg:sticky lg:top-28 lg:h-[calc(100dvh-8.5rem)]"
            />
          </div>
        }
      />
    </div>
  );
}

/** Off: the header as it is made today, and the way to arrange it by hand. */
function AutomaticMenu({
  slug,
  pages,
  categories,
  pieces,
  hasItems,
  canWrite,
}: {
  slug: string;
  pages: DraftPage[];
  categories: DraftCategory[];
  pieces: DraftPiece[];
  hasItems: boolean;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<string | null>(null);
  const now = automaticMenu(pages, { all: true });
  const linkPages = useMemo(() => toLinkPages(pages), [pages]);
  const categoryLinks = useCategoryLinks(linkPages, categories, pieces);
  const choices = [...linkChoices(linkPages), ...categoryLinks.choices];

  const arrange = () => {
    setSaid(null);
    start(async () => {
      try {
        const done = await startMenu(slug);
        if ("error" in done) setSaid(done.error);
        else {
          noteDraftChanged();
          router.refresh();
        }
      } catch {
        setSaid(NETWORK);
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Your header is made automatically</CardTitle>
        <CardDescription>
          Your header is made automatically from your pages and sections: the home page&apos;s
          sections you show in the header, then your other pages in the header.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {now.length === 0 ? (
          <p className="text-muted-foreground text-body">
            Nothing is in your header yet. Tick &quot;Show in the header&quot; on a page or a home
            page section, or arrange it yourself.
          </p>
        ) : (
          <ol aria-label="Your header now" className="flex flex-col gap-1">
            {now.map((item, index) => (
              <li
                key={`${item.link}-${index}`}
                className="border-border flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-xl border px-3 py-2"
              >
                <span className="text-body font-semibold">{item.label}</span>
                <span className="text-meta text-muted-foreground">
                  {linkWords(item.link, choices)}
                </span>
              </li>
            ))}
          </ol>
        )}
        <p className="text-meta text-muted-foreground">
          {hasItems
            ? "You arranged a menu before. It's kept just as you left it."
            : now.length > MENU_LIMITS.top
              ? `Arrange it yourself to change the words, the order, add submenus or links to other websites. A menu can have ${MENU_LIMITS.top} items along the top, so the first ${MENU_LIMITS.top} are copied to start you off.`
              : "Arrange it yourself to change the words, the order, add submenus or links to other websites. We'll start you off with what's there now."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="dark" onClick={arrange} disabled={pending || !canWrite}>
            {pending ? "One moment…" : hasItems ? "Use my own menu again" : "Arrange it myself"}
          </Button>
          {said && (
            <p role="alert" className="text-brick text-meta">
              {said}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

const toLinkPages = (pages: DraftPage[]): LinkPage[] =>
  pages.map((page) => ({
    title: page.title,
    slug: page.slug,
    sections: page.sections.map((s) => ({
      type: s.type,
      anchor: s.anchor,
      heading: typeof s.fields.heading === "string" ? s.fields.heading : "",
      fields: s.fields,
      hidden: s.hidden,
    })),
  }));

/** The move button pressed, and the ones to give focus back to, first choice first. */
type Pressed = { id: string; want: string[] };
type Said = { id: string | null; words: string };
/** One call to the server, and what the editor then shows (what the server now holds). */
type Step = { call: () => Promise<Result>; then?: () => void };

/**
 * On: the items along the top, each with its submenu items indented
 * beneath. Items move by their handle (drag or keyboard, within their own
 * level) or their buttons, go into the submenu above or out of their
 * submenu, are hidden, shown or deleted, and are opened to change their
 * label and link (saved as typed). Every change tells the preview. A change
 * that went only part of the way, or a lost connection, reads the menu again
 * (`reread`), so what's on screen is always what the server holds.
 */
function OwnMenuEditor({
  slug,
  initial,
  initialSaid,
  pages,
  categories,
  pieces,
  canWrite,
  pressedRef,
  reread,
}: {
  slug: string;
  initial: MenuRow[];
  initialSaid: Said | null;
  pages: DraftPage[];
  categories: DraftCategory[];
  pieces: DraftPiece[];
  canWrite: boolean;
  pressedRef: React.RefObject<Pressed | null>;
  reread: (said: Said | null) => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [said, setSaid] = useState<Said | null>(initialSaid);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MenuRow | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [adding, setAdding] = useState<{ parent: string | null } | null>(null);
  const locked = !canWrite;

  const tree = useMemo(() => menuTree(items), [items]);
  const linkPages = useMemo(() => toLinkPages(pages), [pages]);
  const choices = useMemo(() => linkChoices(linkPages), [linkPages]);
  const categoryLinks = useCategoryLinks(linkPages, categories, pieces);

  // Focus goes back to the button pressed, or the one that now does the
  // opposite when it can't be pressed again, once the list draws again:
  // up/down, into/out of a submenu. Kept until the move is over (a move can
  // be two calls), then let go; let go at once if focus went elsewhere.
  const listRef = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const want = pressedRef.current;
    const root = listRef.current;
    if (!want || !root) return;
    const buttons = want.want.map((move) =>
      root.querySelector<HTMLButtonElement>(
        `button[data-move="${move}"][data-item="${CSS.escape(want.id)}"]`,
      ),
    );
    const active = document.activeElement;
    if (active && active !== document.body && !buttons.includes(active as HTMLButtonElement)) {
      pressedRef.current = null;
      return;
    }
    const target = buttons.find((button) => button && !button.disabled);
    if (target && active !== target) target.focus();
    if (!pending) pressedRef.current = null;
  }, [items, pending, pressedRef]);

  // After adding or cancelling, focus goes back to the Add button it came from.
  const addsRef = useRef<HTMLDivElement>(null);
  const backTo = useRef<string | null>(null);
  useEffect(() => {
    const where = backTo.current;
    if (adding !== null || where === null) return;
    backTo.current = null;
    addsRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-add="${CSS.escape(where)}"]`)
      ?.focus();
  }, [adding]);
  const closeAdd = () => {
    backTo.current = adding?.parent ?? "top";
    setAdding(null);
  };

  /**
   * Shows the change (`next`, if any) and runs the server's steps in turn,
   * each followed by what the server then holds. Refused at the first step:
   * put back as it was. Refused later, or the server out of reach: the menu
   * is read again. With `flush`, every unsaved change is saved first, and
   * nothing moves if one won't save.
   */
  const act = (
    next: MenuRow[] | null,
    steps: Step[],
    at: string | null,
    options: { flush?: boolean } = {},
  ) => {
    const before = items;
    setSaid(null);
    // Shown at once; after saving first, once that's done.
    if (next && !options.flush) setItems(next);
    start(async () => {
      let landed = 0;
      try {
        if (options.flush) {
          if (!(await flushAllSaves())) {
            setSaid({ id: at, words: SAVE_FIRST });
            return;
          }
          if (next) setItems(next);
        }
        for (const step of steps) {
          const done = await step.call();
          if ("error" in done) {
            const words = { id: at, words: done.error };
            if (landed === 0) {
              setItems(before);
              setSaid(words);
            } else {
              noteDraftChanged();
              reread(words);
            }
            return;
          }
          landed += 1;
          step.then?.();
        }
        noteDraftChanged();
      } catch {
        if (landed > 0) noteDraftChanged();
        else setItems(before);
        reread({ id: at, words: NETWORK });
      }
    });
  };

  const order = (
    parentId: string | null,
    from: number,
    to: number,
    id: string,
    want: string[] | null = null,
  ) => {
    if (pending || locked) return;
    const ids = levelIds(items, parentId);
    if (to < 0 || to >= ids.length || from === to) return;
    if (want) pressedRef.current = { id, want };
    const next = moveTo(ids, from, to);
    act(withOrder(items, parentId, next), [{ call: () => orderMenu(slug, parentId, next) }], id, {
      flush: true,
    });
  };

  const indent = (id: string) => {
    if (pending || locked) return;
    const check = canIndent(items, id);
    if (!check.ok) {
      setSaid({ id, words: check.why });
      return;
    }
    pressedRef.current = { id, want: ["out", "in"] };
    act(
      indented(items, id, check.parentId),
      [{ call: () => saveMenuItem(slug, id, { parent_id: check.parentId }) }],
      id,
      { flush: true },
    );
  };

  const outdent = (id: string) => {
    if (pending || locked) return;
    const check = canOutdent(items, id);
    if (!check.ok) {
      setSaid({ id, words: check.why });
      return;
    }
    pressedRef.current = { id, want: ["in", "out"] };
    const ids = outdentOrder(items, id);
    // The server puts it last along the top, then in its place after the
    // item it was under: each shown as it lands.
    const lastAlongTop = items
      .filter((row) => row.parent_id === null)
      .reduce((max, row) => Math.max(max, row.position), -1);
    act(
      null,
      [
        {
          call: () => saveMenuItem(slug, id, { parent_id: null }),
          then: () =>
            setItems((current) =>
              current.map((row) =>
                row.id === id ? { ...row, parent_id: null, position: lastAlongTop + 1 } : row,
              ),
            ),
        },
        {
          call: () => orderMenu(slug, null, ids),
          then: () => setItems((current) => withOrder(current, null, ids)),
        },
      ],
      id,
      { flush: true },
    );
  };

  const hide = (item: MenuRow) => {
    if (pending || locked) return;
    const next = items.map((row) => (row.id === item.id ? { ...row, hidden: !item.hidden } : row));
    // Shown again: only the items shown are held to the limits.
    const over = item.hidden ? shownCountsProblem(next) : null;
    if (over) {
      setSaid({ id: item.id, words: over });
      return;
    }
    act(next, [{ call: () => saveMenuItem(slug, item.id, { hidden: !item.hidden }) }], item.id);
  };

  const remove = (item: MenuRow) => {
    if (pending) return;
    act(
      null,
      [
        {
          call: () => deleteMenuItem(slug, item.id),
          then: () => {
            setItems((current) =>
              current.filter((row) => row.id !== item.id && row.parent_id !== item.id),
            );
            if (open === item.id) setOpen(null);
          },
        },
      ],
      null,
    );
    setDeleting(null);
  };

  const add = (parent: string | null, label: string, link: string | null) =>
    new Promise<string | null>((resolve) => {
      setSaid(null);
      start(async () => {
        try {
          const done = await saveMenuItem(slug, null, { parent_id: parent, label, link });
          if ("error" in done) return resolve(done.error);
          const id = done.id;
          if (id) {
            setItems((current) => {
              const last = current
                .filter((row) => row.parent_id === parent)
                .reduce((max, row) => Math.max(max, row.position), -1);
              return [
                ...current,
                { id, parent_id: parent, position: last + 1, label, link, hidden: false },
              ];
            });
          } else router.refresh();
          noteDraftChanged();
          closeAdd();
          resolve(null);
        } catch {
          resolve(NETWORK);
        }
      });
    });

  const leave = () => {
    start(async () => {
      try {
        await flushAllSaves();
        const done = await setOwnMenu(slug, false);
        if ("error" in done) {
          setSaid({ id: null, words: done.error });
          setLeaving(false);
        } else {
          noteDraftChanged();
          router.refresh();
        }
      } catch {
        setSaid({ id: null, words: NETWORK });
        setLeaving(false);
      }
    });
  };

  // Drag: within one level only.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const parentOf = (id: unknown) => items.find((row) => row.id === id)?.parent_id ?? null;
  const collision: CollisionDetection = (args) => {
    const parent = args.active.data.current?.parent ?? null;
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (one) => (one.data.current?.parent ?? null) === parent,
      ),
    });
  };
  const labelOf = (id: unknown) => nameOf(items.find((row) => row.id === id));
  const placeOf = (id: unknown) => levelIds(items, parentOf(id)).indexOf(String(id)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${labelOf(active.id)}. Use the up and down arrows to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) =>
      over ? `${labelOf(active.id)} would be item ${placeOf(over.id)}.` : "Not over the list.",
    onDragEnd: ({ active, over }) =>
      over ? `${labelOf(active.id)} is item ${placeOf(over.id)} now.` : "Dropped where it was.",
    onDragCancel: () => "Move canceled. Nothing changed.",
  };
  const end = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const parent = parentOf(active.id);
    if (parentOf(over.id) !== parent) return;
    const ids = levelIds(items, parent);
    order(parent, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)), String(active.id));
  };

  const topProblem = addProblem(items, null);
  // A restore can leave more items than the limits (the extra ones hidden).
  const overLimits = countsProblem(items) !== null;
  const deletingChildren = deleting
    ? items.filter((row) => row.parent_id === deleting.id).sort((a, b) => a.position - b.position)
    : [];

  const rowProps = (item: MenuRow, index: number, count: number, isTop: boolean) => ({
    slug,
    item,
    index,
    count,
    isTop,
    choices,
    categoryLinks,
    linkPages,
    busy: pending || locked,
    locked,
    pending,
    open: open === item.id,
    said: said && said.id === item.id ? said.words : null,
    onToggle: () => setOpen((now) => (now === item.id ? null : item.id)),
    onLocal: (patch: Partial<MenuRow>) =>
      setItems((current) =>
        current.map((row) => (row.id === item.id ? { ...row, ...patch } : row)),
      ),
    onMove: (to: number) =>
      order(item.parent_id, index, to, item.id, to < index ? ["up", "down"] : ["down", "up"]),
    onIndent: () => indent(item.id),
    onOutdent: () => outdent(item.id),
    onHide: () => hide(item),
    onDelete: () => setDeleting(item),
  });

  return (
    <div ref={addsRef} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-title-sm">Your menu</h2>
        <p className="text-meta text-muted-foreground">
          Left to right along the top of your site. An item can open a submenu of up to{" "}
          {MENU_LIMITS.perParent} more. Changes save by themselves and go live when you publish.
        </p>
      </div>

      {overLimits && (
        <p className="text-ochre-text text-meta" role="status">
          {MENU_WORDS.over}
        </p>
      )}

      {tree.length === 0 ? (
        <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
          No items yet, so your site uses the automatic header for now. Add one to start.
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragStart={() => {
            pressedRef.current = null;
          }}
          onDragEnd={end}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable:
                "Press Space to pick this item up. Then use the up and down arrows to move it among the items at its level, Space to drop it, or Escape to cancel.",
            },
          }}
        >
          <SortableContext
            items={tree.map((level) => level.item.id)}
            strategy={verticalListSortingStrategy}
          >
            <ol ref={listRef} className="flex flex-col gap-2" aria-label="Your menu, in order">
              {tree.map((level, index) => {
                const underProblem = addProblem(items, level.item.id);
                return (
                  <MenuItemRow
                    key={level.item.id}
                    {...rowProps(level.item, index, tree.length, true)}
                    missing={itemMissing(level.item, level.children)}
                    pages={pages}
                  >
                    {level.children.length > 0 && (
                      <SortableContext
                        items={level.children.map((child) => child.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        <ol
                          className="border-border ml-4 flex flex-col gap-2 border-l-2 pl-3 sm:ml-8"
                          aria-label={`Submenu of ${nameOf(level.item)}`}
                        >
                          {level.children.map((child, childIndex) => (
                            <MenuItemRow
                              key={child.id}
                              {...rowProps(child, childIndex, level.children.length, false)}
                              missing={itemMissing(child)}
                              pages={pages}
                              parentHidden={level.item.hidden}
                            />
                          ))}
                        </ol>
                      </SortableContext>
                    )}
                    <div className="ml-4 flex flex-col gap-1 sm:ml-8">
                      {adding?.parent === level.item.id ? (
                        <AddItem
                          parentName={nameOf(level.item)}
                          isTop={false}
                          choices={choices}
                          categoryLinks={categoryLinks}
                          linkPages={linkPages}
                          busy={pending}
                          onAdd={(label, link) => add(level.item.id, label, link)}
                          onCancel={closeAdd}
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            data-add={level.item.id}
                            disabled={pending || locked || underProblem !== null}
                            onClick={() => setAdding({ parent: level.item.id })}
                          >
                            <Plus aria-hidden />
                            Add a submenu item
                            <span className="sr-only"> under {nameOf(level.item)}</span>
                          </Button>
                          {underProblem && (
                            <span className="text-meta text-muted-foreground">{underProblem}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </MenuItemRow>
                );
              })}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      {said && said.id === null && (
        <p role="alert" className="text-brick text-meta">
          {said.words}
        </p>
      )}

      {adding?.parent === null ? (
        <AddItem
          parentName={null}
          isTop
          choices={choices}
          categoryLinks={categoryLinks}
          linkPages={linkPages}
          busy={pending}
          onAdd={(label, link) => add(null, label, link)}
          onCancel={closeAdd}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            data-add="top"
            disabled={pending || locked || topProblem !== null}
            onClick={() => setAdding({ parent: null })}
          >
            <Plus aria-hidden />
            Add an item
          </Button>
          {topProblem && !overLimits && (
            <span className="text-meta text-muted-foreground">{topProblem}</span>
          )}
        </div>
      )}

      <div className="border-border flex flex-col items-start gap-2 border-t pt-4">
        <p className="text-meta text-muted-foreground">
          Rather have the header made from your pages and sections again?
        </p>
        <Button
          type="button"
          variant="ghost"
          disabled={pending || locked}
          onClick={() => setLeaving(true)}
        >
          Go back to the automatic header
        </Button>
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${nameOf(deleting)}?`}
        body={
          <>
            <p>It comes off your draft now, and off your site the next time you publish.</p>
            {deletingChildren.length > 0 && (
              <p className="mt-2">
                Its submenu goes with it:{" "}
                {deletingChildren
                  .map((child) => child.label.trim() || "an item with no label")
                  .join(", ")}
                .
              </p>
            )}
          </>
        }
        confirm={deletingChildren.length > 0 ? "Delete it and its submenu" : "Delete it"}
        danger
        busy={pending}
        onConfirm={() => deleting && remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
      <ConfirmDialog
        open={leaving}
        title="Go back to the automatic header?"
        body="Your header will be made from your pages and sections again. Your items are kept, so you can switch back."
        confirm="Go back to the automatic header"
        busy={pending}
        onConfirm={leave}
        onCancel={() => setLeaving(false)}
      />
    </div>
  );
}

type RowProps = {
  slug: string;
  item: MenuRow;
  index: number;
  count: number;
  isTop: boolean;
  choices: { link: string; words: string }[];
  categoryLinks: CategoryLinks;
  linkPages: LinkPage[];
  pages: DraftPage[];
  busy: boolean;
  locked: boolean;
  pending: boolean;
  open: boolean;
  said: string | null;
  missing: string[];
  parentHidden?: boolean;
  onToggle: () => void;
  onLocal: (patch: Partial<MenuRow>) => void;
  onMove: (to: number) => void;
  onIndent: () => void;
  onOutdent: () => void;
  onHide: () => void;
  onDelete: () => void;
  children?: React.ReactNode;
};

function MenuItemRow({
  slug,
  item,
  index,
  count,
  isTop,
  choices,
  categoryLinks,
  linkPages,
  pages,
  busy,
  locked,
  pending,
  open,
  said,
  missing,
  parentHidden = false,
  onToggle,
  onLocal,
  onMove,
  onIndent,
  onOutdent,
  onHide,
  onDelete,
  children,
}: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, data: { parent: item.parent_id } });
  const bodyId = useId();
  const autosave = usePatchAutosave<ItemPatch>((patch) => saveMenuItem(slug, item.id, patch));
  const name = item.label.trim() || "Item with no label";
  const note = notFinished(missing);
  const target = isCategoryLink(item.link) ? "ok" : menuLinkTarget(item.link, pages);
  const nowhere =
    target === "missing_page" || target === "missing_anchor"
      ? `That ${target === "missing_page" ? "page" : "section"} isn't on your site, so this item won't go anywhere.`
      : categoryLinks.warn(item.link);
  const allChoices = [...choices, ...categoryLinks.choices];

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: transform
          ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      className={cn("flex flex-col gap-2", isDragging && "relative z-10")}
    >
      <div
        className={cn(
          "border-border bg-card rounded-xl border",
          isDragging && "shadow-lg",
          open && "ring-ring/40 ring-2",
        )}
      >
        <div className="flex flex-wrap items-center gap-2 p-2 sm:gap-3 sm:p-3">
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            disabled={locked}
            aria-label={`Move ${name}`}
            className="text-muted-foreground hover:bg-hover focus-visible:ring-ring flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 active:cursor-grabbing max-sm:hidden"
          >
            <GripVertical aria-hidden className="size-4" />
          </button>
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
                  !item.label.trim() && "text-muted-foreground",
                )}
              >
                {name}
              </span>
              <span className="text-meta text-muted-foreground font-read truncate">
                {linkWords(item.link, allChoices)}
              </span>
              <span className="flex flex-wrap gap-1.5">
                {item.hidden && <Badge tone="closed">Hidden</Badge>}
                {!item.hidden && parentHidden && (
                  <Badge tone="closed">Hidden with its menu item</Badge>
                )}
                {note && <Badge tone="waiting">Not finished</Badge>}
              </span>
            </span>
            <ChevronDown
              aria-hidden
              className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
            />
          </button>
          <div className="flex shrink-0 gap-1">
            {isTop ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-9 px-0"
                aria-label={`Move ${name} into the submenu above`}
                title="Move into the submenu above"
                data-move="in"
                data-item={item.id}
                aria-disabled={pending || undefined}
                disabled={locked || index === 0}
                onClick={onIndent}
              >
                <IndentIncrease aria-hidden />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-9 px-0"
                aria-label={`Move ${name} out of the submenu`}
                title="Move out of the submenu"
                data-move="out"
                data-item={item.id}
                aria-disabled={pending || undefined}
                disabled={locked}
                onClick={onOutdent}
              >
                <IndentDecrease aria-hidden />
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="size-9 px-0"
              aria-label={`Move ${name} up`}
              data-move="up"
              data-item={item.id}
              aria-disabled={pending || undefined}
              disabled={locked || index === 0}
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
              data-item={item.id}
              aria-disabled={pending || undefined}
              disabled={locked || index === count - 1}
              onClick={() => onMove(index + 1)}
            >
              <ArrowDown aria-hidden />
            </Button>
          </div>
        </div>
        {note && (
          <p className="text-ochre-text text-meta px-3 pb-2 sm:px-4">
            {note}
            {item.hidden ? " It's hidden for now, so publishing isn't held up by it." : ""}
          </p>
        )}
        {/* Open, the link picker says it beside the link. */}
        {nowhere && !open && (
          <p className="text-ochre-text text-meta px-3 pb-2 sm:px-4">{nowhere}</p>
        )}
        {said && (
          <p role="alert" className="text-brick text-meta px-3 pb-2 sm:px-4">
            {said}
          </p>
        )}

        {open && (
          <div id={bodyId} className="border-border/60 flex flex-col gap-4 border-t p-3 sm:p-5">
            <LabelField
              value={item.label}
              disabled={locked}
              onChange={(label) => {
                onLocal({ label });
                if (labelLength(label) <= MENU_LIMITS.label) autosave.set({ label: label.trim() });
              }}
              onBlur={() => void autosave.flush()}
            />
            <MenuLinkPicker
              value={item.link}
              isTop={isTop}
              choices={choices}
              categoryLinks={categoryLinks}
              linkPages={linkPages}
              disabled={locked}
              onChange={(link) => {
                onLocal({ link });
                autosave.set({ link });
              }}
              onBlur={() => void autosave.flush()}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onHide}>
                  {item.hidden ? "Show it" : "Hide it"}
                </Button>
                <Button type="button" variant="danger" size="sm" disabled={busy} onClick={onDelete}>
                  Delete<span className="sr-only"> {name}</span>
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
      </div>
      {children}
    </li>
  );
}

/** The item's words, counted as the site counts them (trimmed, up to 30). */
function LabelField({
  value,
  disabled = false,
  autoFocus = false,
  onChange,
  onBlur,
}: {
  value: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  const id = useId();
  const length = labelLength(value);
  const over = length > MENU_LIMITS.label;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>Label</Label>
      <Input
        id={id}
        value={value}
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder="Classes"
        aria-invalid={over}
        aria-describedby={`${id}-count`}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
      <div className="text-meta flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="text-muted-foreground font-read min-w-0 flex-1">
          Short is best, like Classes or About.
        </p>
        <span
          id={`${id}-count`}
          className={cn("tabular-nums", over ? "text-brick" : "text-muted-foreground")}
        >
          {over
            ? `${length} of ${MENU_LIMITS.label}: too long to save`
            : `${length} of ${MENU_LIMITS.label}`}
        </span>
      </div>
    </div>
  );
}

type Kind = "page" | "category" | "classes" | "email" | "web" | "none";

const KIND_WORDS: Record<Kind, string> = {
  page: "A page or a section of one",
  category: "A category of your work",
  classes: "Classes",
  web: "A web address",
  email: "An email address",
  none: "None (only opens its submenu)",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function kindOf(link: string | null, isTop: boolean): Kind {
  if (link === null) return isTop ? "none" : "page";
  if (link === "/classes") return "classes";
  if (isCategoryLink(link)) return "category";
  if (link.startsWith("mailto:")) return "email";
  if (link.startsWith("https://")) return "web";
  return "page";
}

/** A bare `#anchor` is a section of home, as the site reads it. */
const homeAnchor = (link: string | null) =>
  link !== null && link.startsWith("#") ? `/${link}` : link;

/**
 * Where an item goes: a page or a section of one (the button editor's
 * choices), a category of the work, Classes, a web address, an email address, or, along the top
 * only, nowhere (it opens its submenu). A link is handed over only once the
 * site can use it. Switching to a kind whose box is still empty never leaves
 * the old link quietly in place: along the top it becomes no link (null); in
 * a submenu, where an item needs one, the old link stays and the picker says
 * so until the new one is typed or picked. The kind follows the link when it
 * changes from elsewhere.
 */
function MenuLinkPicker({
  value,
  isTop,
  choices,
  categoryLinks,
  linkPages,
  disabled = false,
  onChange,
  onBlur,
}: {
  value: string | null;
  isTop: boolean;
  choices: { link: string; words: string }[];
  categoryLinks: CategoryLinks;
  linkPages: LinkPage[];
  disabled?: boolean;
  onChange: (link: string | null) => void;
  onBlur?: () => void;
}) {
  const id = useId();
  const link = homeAnchor(value);
  const [kind, setKind] = useState<Kind>(() => kindOf(value, isTop));
  const [email, setEmail] = useState(link?.startsWith("mailto:") ? link.slice(7) : "");
  const [web, setWeb] = useState(link?.startsWith("https://") ? link : "");
  // The link as this picker last handed it over (or was given it): a new
  // value from anywhere else sets the kind and boxes from it.
  const [known, setKnown] = useState(value);
  if (value !== known) {
    setKnown(value);
    const next = kindOf(value, isTop);
    if (next !== kind) setKind(next);
    if (value?.startsWith("mailto:") && value.slice(7) !== email.trim()) setEmail(value.slice(7));
    if (value?.startsWith("https://") && value !== web.trim()) setWeb(value);
  }
  const hand = (next: string | null) => {
    setKnown(next);
    onChange(next);
  };
  const kinds = (Object.keys(KIND_WORDS) as Kind[]).filter((one) => isTop || one !== "none");
  const emailReady = EMAIL.test(email.trim());
  const webReady = web.trim().startsWith("https://") && linkOk(web.trim());
  const target = isCategoryLink(link) ? "ok" : menuLinkTarget(link, linkPages);
  const categoryNote = categoryLinks.warn(link);
  const listed = link !== null && choices.some((one) => one.link === link);
  // The link stored is of another kind than the one chosen (a submenu item
  // keeps its old link until the new one is there).
  const stale = link !== null && kindOf(value, isTop) !== kind;

  /** Nothing chosen yet: no link along the top; in a submenu the old one waits. */
  const empty = () => {
    if (isTop) hand(null);
  };

  return (
    <fieldset className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <legend className="text-label px-1 font-semibold">Where it goes</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-kind`}>Kind of link</Label>
          <Select
            id={`${id}-kind`}
            value={kind}
            disabled={disabled}
            onChange={(event) => {
              const next = event.target.value as Kind;
              setKind(next);
              if (next === "none") hand(null);
              else if (next === "classes") hand("/classes");
              else if (next === "category") {
                const first = categoryLinks.choices[0]?.link;
                if (first && kindOf(value, isTop) !== "category") hand(first);
                else if (!first) empty();
              } else if (next === "email") {
                if (emailReady) hand(`mailto:${email.trim()}`);
                else empty();
              } else if (next === "web") {
                if (webReady) hand(web.trim());
                else empty();
              } else if (kindOf(value, isTop) !== "page" || value === null) {
                // Nothing is picked until a page or section is chosen.
                empty();
              }
            }}
            onBlur={onBlur}
          >
            {kinds.map((one) => (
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
              value={listed && !stale ? (link as string) : ""}
              disabled={disabled}
              onChange={(event) => {
                if (event.target.value) hand(event.target.value);
              }}
              onBlur={onBlur}
            >
              {!(listed && !stale) && (
                <option value="">
                  {link && !stale ? `${link} (not on your site)` : "Choose one"}
                </option>
              )}
              {choices.map((one) => (
                <option key={one.link} value={one.link}>
                  {one.words}
                </option>
              ))}
            </Select>
          </div>
        )}
        {kind === "category" && categoryLinks.choices.length > 0 && (
          <CategorySelect
            id={`${id}-category`}
            link={stale ? null : link}
            choices={categoryLinks.choices}
            disabled={disabled}
            onChange={hand}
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
              disabled={disabled}
              aria-describedby={email.trim() && !emailReady ? `${id}-email-help` : undefined}
              onChange={(event) => {
                setEmail(event.target.value);
                const next = event.target.value.trim();
                if (EMAIL.test(next)) hand(`mailto:${next}`);
                else if (!next) empty();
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
              disabled={disabled}
              aria-describedby={web.trim() && !webReady ? `${id}-web-help` : undefined}
              onChange={(event) => {
                setWeb(event.target.value);
                const next = event.target.value.trim();
                if (next.startsWith("https://") && linkOk(next)) hand(next);
                else if (!next) empty();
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
      {stale && (
        <p className="text-ochre-text text-meta" role="status">
          It still goes to {link}.{" "}
          {kind === "page"
            ? "Choose the new page or section to change it."
            : kind === "category"
              ? "Choose the new category to change it."
              : "Type the new address to change it."}
        </p>
      )}
      {kind === "classes" && (
        <p className="text-muted-foreground text-meta">
          Goes to your Classes page if you have one, else to your upcoming classes section.
        </p>
      )}
      {kind === "category" && categoryLinks.choices.length === 0 && (
        <p className="text-muted-foreground text-meta">{NO_CATEGORY_LINKS}</p>
      )}
      {!stale && categoryNote && (
        <p className="text-ochre-text text-meta" role="status">
          {categoryNote}
        </p>
      )}
      {kind === "none" && (
        <p className="text-muted-foreground text-meta">
          Tapping it opens its submenu. It shows once it has a submenu item that&apos;s finished.
        </p>
      )}
      {!stale && (target === "missing_page" || target === "missing_anchor") && (
        <p className="text-ochre-text text-meta" role="status">
          That {target === "missing_page" ? "page" : "section"} isn&apos;t on your site, so the item
          won&apos;t go anywhere.
        </p>
      )}
      {!isTop && link === null && (
        <p className="text-ochre-text text-meta">{MENU_WORDS.childLink}</p>
      )}
    </fieldset>
  );
}

/** "Add an item" / "Add a submenu item": its label and where it goes, saved together. */
function AddItem({
  parentName,
  isTop,
  choices,
  categoryLinks,
  linkPages,
  busy,
  onAdd,
  onCancel,
}: {
  parentName: string | null;
  isTop: boolean;
  choices: { link: string; words: string }[];
  categoryLinks: CategoryLinks;
  linkPages: LinkPage[];
  busy: boolean;
  onAdd: (label: string, link: string | null) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState("");
  const [link, setLink] = useState<string | null>(isTop ? null : (choices[0]?.link ?? "/"));
  const [said, setSaid] = useState<string | null>(null);
  const finish = useCallback(async () => {
    setSaid(null);
    if (!label.trim()) return setSaid("Give it a label.");
    if (labelLength(label) > MENU_LIMITS.label) return setSaid(MENU_WORDS.label);
    if (!isTop && link === null) return setSaid(MENU_WORDS.childLink);
    const refused = await onAdd(label.trim(), link);
    if (refused) setSaid(refused);
  }, [isTop, label, link, onAdd]);

  const title = isTop ? "Add an item" : `Add a submenu item under ${parentName}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h3">{title}</CardTitle>
        <CardDescription>
          {isTop
            ? "It goes at the end along the top. Leave the link as None if it only opens a submenu."
            : "It goes at the end of the submenu."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          noValidate
          aria-label={title}
          onSubmit={(event) => {
            event.preventDefault();
            void finish();
          }}
        >
          <LabelField value={label} autoFocus onChange={setLabel} />
          <MenuLinkPicker
            value={link}
            isTop={isTop}
            choices={choices}
            categoryLinks={categoryLinks}
            linkPages={linkPages}
            onChange={setLink}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="outline" disabled={busy}>
              {busy ? "Adding…" : isTop ? "Add the item" : "Add the submenu item"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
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
