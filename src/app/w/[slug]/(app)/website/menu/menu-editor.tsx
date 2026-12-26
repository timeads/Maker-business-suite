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
import type { DraftPage } from "@/lib/website/data";
import {
  MENU_LIMITS,
  MENU_WORDS,
  automaticMenu,
  itemMissing,
  menuLinkTarget,
  type MenuRow,
} from "@/lib/website/menu";
import { previewBus } from "@/lib/website/preview-bus";
import { linkOk } from "@/lib/website/sections";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "../confirm-dialog";
import { LivePreview } from "../live-preview";
import { deleteMenuItem, orderMenu, saveMenuItem, setOwnMenu, startMenu } from "../menu-actions";
import { linkChoices, type LinkPage } from "../pages/button-editor";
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
  outdented,
  withOrder,
} from "./menu-tree";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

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
 * it myself" and "Go back" always show what the database now holds.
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
}: {
  slug: string;
  ownMenu: boolean;
  items: MenuRow[];
  pages: DraftPage[];
  canWrite: boolean;
  previewUrl: string | null;
  settingsHref: string;
  canSetUp: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [previewShown, setPreviewShown] = useState(true);
  const [previewWidth, setPreviewWidth] = useState(45);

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
    <OwnMenuEditor key="own" slug={slug} initial={items} pages={pages} canWrite={canWrite} />
  ) : (
    <AutomaticMenu
      key="automatic"
      slug={slug}
      pages={pages}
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
  hasItems,
  canWrite,
}: {
  slug: string;
  pages: DraftPage[];
  hasItems: boolean;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<string | null>(null);
  const now = automaticMenu(pages);
  const choices = linkChoices(toLinkPages(pages));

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
    })),
  }));

type Pressed = { id: string; want: string[] };

/**
 * On: the items along the top, each with its submenu items indented
 * beneath. Items move by their handle (drag or keyboard, within their own
 * level) or their buttons, go into the submenu above or out of their
 * submenu, are hidden, shown or deleted, and are opened to change their
 * label and link (saved as typed). Every change tells the preview.
 */
function OwnMenuEditor({
  slug,
  initial,
  pages,
  canWrite,
}: {
  slug: string;
  initial: MenuRow[];
  pages: DraftPage[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [said, setSaid] = useState<{ id: string | null; words: string } | null>(null);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MenuRow | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [adding, setAdding] = useState<{ parent: string | null } | null>(null);
  const locked = !canWrite;

  const tree = useMemo(() => menuTree(items), [items]);
  const linkPages = useMemo(() => toLinkPages(pages), [pages]);
  const choices = useMemo(() => linkChoices(linkPages), [linkPages]);

  // Focus goes back to the button pressed (or the one that now does the
  // opposite) once the list draws again: up/down, into/out of a submenu.
  const listRef = useRef<HTMLOListElement>(null);
  const pressed = useRef<Pressed | null>(null);
  useLayoutEffect(() => {
    const want = pressed.current;
    const root = listRef.current;
    if (!want || !root) return;
    const active = document.activeElement;
    if (active && active !== document.body && root.contains(active)) {
      const same = active.getAttribute("data-item") === want.id;
      if (!same) return;
    }
    for (const move of want.want) {
      const button = root.querySelector<HTMLButtonElement>(
        `button[data-move="${move}"][data-item="${CSS.escape(want.id)}"]`,
      );
      if (button && !button.disabled) {
        if (document.activeElement !== button) button.focus();
        return;
      }
    }
  }, [items]);

  /** Shows the change at once, runs the server's, and puts things back if it was refused. */
  const act = (
    next: MenuRow[] | null,
    calls: (() => Promise<Result>)[],
    at: string | null,
    then?: (results: Result[]) => void,
  ) => {
    const before = items;
    if (next) setItems(next);
    setSaid(null);
    start(async () => {
      const results: Result[] = [];
      try {
        for (const call of calls) {
          const done = await call();
          results.push(done);
          if ("error" in done) {
            if (results.length === 1) setItems(before);
            setSaid({ id: at, words: done.error });
            if (results.length > 1) noteDraftChanged();
            return;
          }
        }
        then?.(results);
        noteDraftChanged();
      } catch {
        setItems(before);
        setSaid({ id: at, words: NETWORK });
      }
    });
  };

  const order = (parentId: string | null, from: number, to: number, id: string) => {
    if (pending || locked) return;
    const ids = levelIds(items, parentId);
    if (to < 0 || to >= ids.length || from === to) return;
    const next = moveTo(ids, from, to);
    act(withOrder(items, parentId, next), [() => orderMenu(slug, parentId, next)], id);
  };

  const indent = (id: string) => {
    if (pending || locked) return;
    const check = canIndent(items, id);
    if (!check.ok) {
      setSaid({ id, words: check.why });
      return;
    }
    pressed.current = { id, want: ["out", "in"] };
    act(
      indented(items, id, check.parentId),
      [() => saveMenuItem(slug, id, { parent_id: check.parentId })],
      id,
    );
  };

  const outdent = (id: string) => {
    if (pending || locked) return;
    const check = canOutdent(items, id);
    if (!check.ok) {
      setSaid({ id, words: check.why });
      return;
    }
    pressed.current = { id, want: ["in", "out"] };
    const ids = outdentOrder(items, id);
    act(
      outdented(items, id),
      [() => saveMenuItem(slug, id, { parent_id: null }), () => orderMenu(slug, null, ids)],
      id,
    );
  };

  const hide = (item: MenuRow) => {
    if (locked) return;
    act(
      items.map((row) => (row.id === item.id ? { ...row, hidden: !item.hidden } : row)),
      [() => saveMenuItem(slug, item.id, { hidden: !item.hidden })],
      item.id,
    );
  };

  const remove = (item: MenuRow) => {
    act(null, [() => deleteMenuItem(slug, item.id)], null, () => {
      setItems((current) =>
        current.filter((row) => row.id !== item.id && row.parent_id !== item.id),
      );
      if (open === item.id) setOpen(null);
    });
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
          setAdding(null);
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
    linkPages,
    busy: pending || locked,
    locked,
    open: open === item.id,
    said: said && said.id === item.id ? said.words : null,
    onToggle: () => setOpen((now) => (now === item.id ? null : item.id)),
    onLocal: (patch: Partial<MenuRow>) =>
      setItems((current) =>
        current.map((row) => (row.id === item.id ? { ...row, ...patch } : row)),
      ),
    onMove: (to: number) => {
      pressed.current = { id: item.id, want: to < index ? ["up", "down"] : ["down", "up"] };
      order(item.parent_id, index, to, item.id);
    },
    onIndent: () => indent(item.id),
    onOutdent: () => outdent(item.id),
    onHide: () => hide(item),
    onDelete: () => setDeleting(item),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-title-sm">Your menu</h2>
        <p className="text-meta text-muted-foreground">
          Left to right along the top of your site. An item can open a submenu of up to{" "}
          {MENU_LIMITS.perParent} more. Changes save by themselves and go live when you publish.
        </p>
      </div>

      {tree.length === 0 ? (
        <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
          No items yet, so your site uses the automatic header for now. Add one to start.
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragStart={() => {
            pressed.current = null;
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
                          linkPages={linkPages}
                          busy={pending}
                          onAdd={(label, link) => add(level.item.id, label, link)}
                          onCancel={() => setAdding(null)}
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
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
          linkPages={linkPages}
          busy={pending}
          onAdd={(label, link) => add(null, label, link)}
          onCancel={() => setAdding(null)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={pending || locked || topProblem !== null}
            onClick={() => setAdding({ parent: null })}
          >
            <Plus aria-hidden />
            Add an item
          </Button>
          {topProblem && <span className="text-meta text-muted-foreground">{topProblem}</span>}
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
  linkPages: LinkPage[];
  pages: DraftPage[];
  busy: boolean;
  locked: boolean;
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
  linkPages,
  pages,
  busy,
  locked,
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
  const target = menuLinkTarget(item.link, pages);
  const nowhere =
    target === "missing_page" || target === "missing_anchor"
      ? `That ${target === "missing_page" ? "page" : "section"} isn't on your site, so this item won't go anywhere.`
      : null;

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
                {linkWords(item.link, choices)}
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
                disabled={busy || index === 0}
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
                disabled={busy}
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
              disabled={busy || index === 0}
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
              disabled={busy || index === count - 1}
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
        {nowhere && <p className="text-ochre-text text-meta px-3 pb-2 sm:px-4">{nowhere}</p>}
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

type Kind = "page" | "classes" | "email" | "web" | "none";

const KIND_WORDS: Record<Kind, string> = {
  page: "A page or a section of one",
  classes: "Classes",
  web: "A web address",
  email: "An email address",
  none: "None (only opens its submenu)",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function kindOf(link: string | null, isTop: boolean): Kind {
  if (link === null) return isTop ? "none" : "page";
  if (link === "/classes") return "classes";
  if (link.startsWith("mailto:")) return "email";
  if (link.startsWith("https://")) return "web";
  return "page";
}

/** A bare `#anchor` is a section of home, as the site reads it. */
const homeAnchor = (link: string | null) =>
  link !== null && link.startsWith("#") ? `/${link}` : link;

/**
 * Where an item goes: a page or a section of one (the button editor's
 * choices), Classes, a web address, an email address, or, along the top
 * only, nowhere (it opens its submenu). A link is handed over only once the
 * site can use it; an emptied box is no link (null) along the top, and
 * waits in a submenu, where an item needs one.
 */
function MenuLinkPicker({
  value,
  isTop,
  choices,
  linkPages,
  disabled = false,
  onChange,
  onBlur,
}: {
  value: string | null;
  isTop: boolean;
  choices: { link: string; words: string }[];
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
  const kinds = (Object.keys(KIND_WORDS) as Kind[]).filter((one) => isTop || one !== "none");
  const emailReady = EMAIL.test(email.trim());
  const webReady = web.trim().startsWith("https://") && linkOk(web.trim());
  const target = menuLinkTarget(link, linkPages);
  const known = link !== null && choices.some((one) => one.link === link);

  /** Empty is no link along the top; in a submenu it waits for one. */
  const empty = () => {
    if (isTop) onChange(null);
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
              if (next === "none") onChange(null);
              else if (next === "classes") onChange("/classes");
              else if (next === "email") {
                if (emailReady) onChange(`mailto:${email.trim()}`);
                else empty();
              } else if (next === "web") {
                if (webReady) onChange(web.trim());
                else empty();
              } else onChange(choices[0]?.link ?? "/");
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
              value={known ? (link as string) : ""}
              disabled={disabled}
              onChange={(event) => {
                if (event.target.value) onChange(event.target.value);
              }}
              onBlur={onBlur}
            >
              {!known && (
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
                if (EMAIL.test(next)) onChange(`mailto:${next}`);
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
                if (next.startsWith("https://") && linkOk(next)) onChange(next);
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
      {kind === "classes" && (
        <p className="text-muted-foreground text-meta">
          Goes to your upcoming classes, wherever that section is on your site.
        </p>
      )}
      {kind === "none" && (
        <p className="text-muted-foreground text-meta">
          Tapping it opens its submenu. It shows once it has a submenu item that&apos;s finished.
        </p>
      )}
      {(target === "missing_page" || target === "missing_anchor") && (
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
  linkPages,
  busy,
  onAdd,
  onCancel,
}: {
  parentName: string | null;
  isTop: boolean;
  choices: { link: string; words: string }[];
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
