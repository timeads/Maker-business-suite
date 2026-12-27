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
import {
  anchorFromHeading,
  shownNowhereNote,
  typesShownNowhere,
  type ClassType,
} from "@/lib/website/class-types";
import type { DraftCategory, DraftPiece } from "@/lib/website/data";
import { previewBus } from "@/lib/website/preview-bus";
import {
  PAGE_LIMITS,
  SECTION_INFO,
  SECTION_KINDS,
  THEMES,
  anchorFrom,
  anchorOk,
  effectiveAnchor,
  emptyFields,
  overCap,
  sectionMissing,
  slugOk,
  validateSectionChange,
  type FilterSection,
  type SectionKind,
  type SectionTheme,
} from "@/lib/website/sections";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "../../confirm-dialog";
import { WordsField } from "../../fields";
import { LivePreview } from "../../live-preview";
import { OwnMenuNote } from "../../menu/own-menu-note";
import {
  deleteSection,
  duplicateSection,
  orderSections,
  savePage,
  saveSection,
} from "../../page-actions";
import { SaveStatus } from "../../save-status";
import { flushAllSaves, noteDraftChanged, usePatchAutosave } from "../../use-autosave";
import type { LinkPage } from "../button-editor";
import { GivePageButton } from "../give-page";
import { giveFacts, hasPage, type GiveFacts, type GiveKind } from "../give-page-words";
import { toLocal, type Fields, type LocalSection } from "../local-section";
import { SectionForm } from "../section-form";
import { SectionPicker, Sketch } from "../section-picker";
import {
  canDuplicate,
  canMove,
  firstWords,
  kindsAllowedAt,
  moveTo,
  notFinishedNote,
  pagePath,
  slugProblem,
} from "../section-spots";
import type { EditorPage, PagePatch } from "../types";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

type LocalPage = {
  id: string;
  slug: string;
  title: string;
  in_nav: boolean;
  nav_label: string;
  seo_title: string;
  seo_description: string;
  sections: LocalSection[];
};

type SectionPatch = Partial<{
  theme: SectionTheme | null;
  anchor: string | null;
  nav_label: string | null;
  hidden: boolean;
  fields: Fields;
}>;

const text = (value: unknown) => (typeof value === "string" ? value : "");

function toLocalPages(pages: EditorPage[], pictures: Map<string, string>): LocalPage[] {
  return pages.map((page) => ({
    id: page.id,
    slug: page.slug ?? "",
    title: text(page.title),
    in_nav: page.in_nav !== false,
    nav_label: text(page.nav_label),
    seo_title: text(page.seo_title),
    seo_description: text(page.seo_description),
    sections: (page.sections ?? [])
      .map((section) => toLocal(section as Parameters<typeof toLocal>[0], pictures))
      .filter((section): section is LocalSection => section !== null),
  }));
}

const PREVIEW_MIN = 25;
const PREVIEW_MAX = 70;

/**
 * One page's editor: its settings and its sections on the left, the site's
 * live preview on the right (desktop; resizable or hidden), or as a
 * "Preview" tab on a phone. Every change saves by itself and tells the
 * preview (`noteDraftChanged` → `previewBus` "saved"); opening a card asks the
 * preview to show that section, and a section clicked in the preview opens
 * its card here (switching page if it is on another one).
 */
export function PageEditor({
  slug,
  pageId,
  initialPages,
  pieces,
  categories = [],
  classTypes = [],
  previewUrl,
  settingsHref,
  canSetUp,
  openSection,
  ownMenu = false,
  canWrite = false,
}: {
  slug: string;
  pageId: string;
  initialPages: EditorPage[];
  pieces: DraftPiece[];
  /** The work's categories (Website → Pieces), for the work section and category links. */
  categories?: DraftCategory[];
  /** Her class types (Bookings workshops), for a classes section's "Which classes" (§4.8). */
  classTypes?: ClassType[];
  previewUrl: string | null;
  settingsHref: string;
  canSetUp: boolean;
  openSection: string | null;
  /** The header is the workspace's own menu (Website → Menu): no header fields here. */
  ownMenu?: boolean;
  /** The workspace can write (the plan, as the Pages screen asks): the helpers are offered only then. */
  canWrite?: boolean;
}) {
  const router = useRouter();
  const [pictures, setPictures] = useState(() => {
    const map = new Map<string, string>();
    for (const piece of pieces) if (piece.photo) map.set(piece.photo.id, piece.photo.url);
    return map;
  });
  const [pages, setPages] = useState(() => toLocalPages(initialPages, pictures));
  // §4.8: classes sections added here beside another, whose link name follows
  // their heading ("Printmaking" → #printmaking) until it is set by hand.
  const [following, setFollowing] = useState<ReadonlySet<string>>(() => new Set());
  const stopFollowing = (id: string) =>
    setFollowing((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  const page = pages.find((one) => one.id === pageId)!;
  const sections = page.sections;
  const isHome = page.slug === "";

  const [open, setOpen] = useState<string | null>(openSection);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [deleting, setDeleting] = useState<LocalSection | null>(null);
  const [picking, setPicking] = useState<{ after: string | null; index: number | null } | null>(
    null,
  );
  // A refusal of the section asked for, shown in the picker (which stays open).
  const [pickError, setPickError] = useState<string | null>(null);
  const pickAt = (spot: { after: string | null; index: number | null } | null) => {
    setPickError(null);
    setPicking(spot);
  };

  // Layout: on a phone one tab at a time; on a desktop the preview beside, resizable or hidden.
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [previewShown, setPreviewShown] = useState(true);
  const [previewWidth, setPreviewWidth] = useState(45);

  const addPicture = useCallback((photo: { id: string; url: string }) => {
    setPictures((current) => {
      if (current.get(photo.id) === photo.url) return current;
      const next = new Map(current);
      next.set(photo.id, photo.url);
      return next;
    });
  }, []);

  const setSections = useCallback(
    (update: (current: LocalSection[]) => LocalSection[]) =>
      setPages((current) =>
        current.map((one) =>
          one.id === pageId ? { ...one, sections: update(one.sections) } : one,
        ),
      ),
    [pageId],
  );
  const updateSection = useCallback(
    (id: string, update: (section: LocalSection) => LocalSection) =>
      setSections((current) => current.map((s) => (s.id === id ? update(s) : s))),
    [setSections],
  );

  const siteSections = useMemo(() => pages.flatMap((one) => one.sections), [pages]);
  const linkPages: LinkPage[] = useMemo(
    () =>
      pages.map((one) => ({
        title: one.title,
        slug: one.slug,
        sections: one.sections.map((s) => ({
          type: s.type,
          anchor: s.anchor,
          heading: text(s.fields.heading),
          fields: s.fields,
          hidden: s.hidden,
        })),
      })),
    [pages],
  );
  // Every section on the site with its page, for the one-a-site rules in the forms.
  const sitePlaces = useMemo(
    () =>
      pages.flatMap((one) =>
        one.sections.map((s) => ({
          id: s.id,
          type: s.type,
          fields: s.fields,
          hidden: s.hidden,
          pageSlug: one.slug,
          pageTitle: one.title,
        })),
      ),
    [pages],
  );
  // "Give classes / your work their own page", offered on the home section's card.
  const give = useMemo(() => giveFacts(pages, ownMenu), [pages, ownMenu]);
  const canGive = (type: string): GiveKind | null =>
    canWrite && isHome && (type === "classes" || type === "work") && !hasPage(pages, type)
      ? type
      : null;

  // Open a card: the preview shows that section, and the card comes into view.
  const listRef = useRef<HTMLOListElement>(null);
  const reveal = useCallback((id: string) => {
    requestAnimationFrame(() => {
      const card = listRef.current?.querySelector<HTMLElement>(
        `[data-section="${CSS.escape(id)}"]`,
      );
      card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, []);
  const toggle = (id: string) => {
    const next = open === id ? null : id;
    setOpen(next);
    if (next) previewBus.emit("show", next);
  };

  // The card asked for in the address opens once, and the preview is told.
  useEffect(() => {
    if (!openSection) return;
    previewBus.emit("show", openSection);
    reveal(openSection);
  }, [openSection, reveal]);

  // A section clicked in the preview: open it here, or go to its page.
  useEffect(
    () =>
      previewBus.on("select", ({ section }) => {
        const owner = pages.find((one) => one.sections.some((s) => s.id === section));
        if (!owner) return;
        if (owner.id === pageId) {
          setOpen(section);
          setTab("edit");
          reveal(section);
        } else {
          void flushAllSaves().then(() =>
            router.push(
              `/w/${slug}/website/pages/${owner.id}?section=${encodeURIComponent(section)}`,
            ),
          );
        }
      }),
    [pages, pageId, reveal, router, slug],
  );

  // Moving by button: focus goes back to the button pressed once the list draws again.
  const pressed = useRef<{ id: string; dir: "up" | "down" } | null>(null);
  useLayoutEffect(() => {
    const want = pressed.current;
    const root = listRef.current;
    if (!want || !root) return;
    const active = document.activeElement;
    const button = (dir: "up" | "down") =>
      root.querySelector<HTMLButtonElement>(
        `button[data-move="${dir}"][data-section-id="${CSS.escape(want.id)}"]`,
      );
    const same = button(want.dir);
    const other = button(want.dir === "up" ? "down" : "up");
    if (active && active !== document.body && active !== same && active !== other) return;
    const target = same && !same.disabled ? same : other;
    if (target && active !== target) target.focus();
  }, [sections]);

  const move = (from: number, to: number) => {
    if (pending || !canMove(sections, from, to)) return;
    const before = sections;
    const next = moveTo(sections, from, to);
    setSections(() => next);
    setSaid(null);
    start(async () => {
      try {
        const done = await orderSections(
          slug,
          pageId,
          next.map((s) => s.id),
        );
        if ("error" in done) {
          setSections(() => before);
          setSaid(done.error);
        } else noteDraftChanged();
      } catch {
        setSections(() => before);
        setSaid(NETWORK);
      }
    });
  };

  const add = (kind: SectionKind) => {
    const spot = picking;
    if (!spot) return;
    setSaid(null);
    setPickError(null);
    // A second Your work, About you or Questions on this page: its kind's own
    // link name is taken, so it gets the next free one (about-2).
    const own = SECTION_INFO[kind].anchor;
    const taken = new Set(
      sections.map((s) => effectiveAnchor(s)).filter((a): a is string => Boolean(a)),
    );
    const anchor = own && taken.has(own) ? anchorFrom(own, taken) : null;
    start(async () => {
      try {
        const fields = emptyFields(kind) as Fields;
        const done = await saveSection(slug, {
          id: null,
          pageId,
          after: spot.after,
          type: kind,
          fields,
          ...(anchor ? { anchor } : {}),
        });
        if ("error" in done) {
          setPickError(done.error);
          return;
        }
        if (!done.id) return;
        const made: LocalSection = {
          id: done.id,
          type: kind,
          theme: null,
          anchor,
          nav_label: null,
          hidden: false,
          fields,
        };
        setSections((current) => {
          const at = spot.after === null ? 0 : current.findIndex((s) => s.id === spot.after) + 1;
          const next = current.slice();
          next.splice(at, 0, made);
          return next;
        });
        if (kind === "classes" && sections.some((s) => s.type === "classes")) {
          const madeId = done.id;
          setFollowing((current) => new Set(current).add(madeId));
        }
        setPicking(null);
        setOpen(done.id);
        noteDraftChanged();
        previewBus.emit("show", done.id);
        reveal(done.id);
      } catch {
        setPickError(NETWORK);
      }
    });
  };

  const duplicate = (section: LocalSection) => {
    setSaid(null);
    start(async () => {
      try {
        // The copy is made from what's saved, so save what's waiting first.
        await flushAllSaves();
        const done = await duplicateSection(slug, section.id);
        if ("error" in done) {
          setSaid(done.error);
          return;
        }
        if (!done.id) return;
        const copyId = done.id;
        const copyAnchor = done.anchor;
        setSections((current) => {
          const at = current.findIndex((s) => s.id === section.id);
          const source = at >= 0 ? current[at] : section;
          const next = current.slice();
          next.splice(at + 1, 0, { ...source, id: copyId, anchor: copyAnchor, nav_label: null });
          return next;
        });
        setOpen(copyId);
        noteDraftChanged();
        previewBus.emit("show", copyId);
        reveal(copyId);
      } catch {
        setSaid(NETWORK);
      }
    });
  };

  const remove = (section: LocalSection) => {
    setSaid(null);
    start(async () => {
      try {
        const done = await deleteSection(slug, section.id);
        if ("error" in done) setSaid(done.error);
        else {
          setSections((current) => current.filter((s) => s.id !== section.id));
          noteDraftChanged();
        }
      } catch {
        setSaid(NETWORK);
      } finally {
        setDeleting(null);
      }
    });
  };

  const nameOf = (section: LocalSection | null | undefined) =>
    section ? SECTION_INFO[section.type].name : "section";
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${nameOf(sections.find((s) => s.id === active.id))}. Use the up and down arrows to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${nameOf(sections.find((s) => s.id === active.id))} would be number ${sections.findIndex((s) => s.id === over.id) + 1}.`
        : "Not over the list.",
    onDragEnd: ({ active, over }) =>
      over
        ? `${nameOf(sections.find((s) => s.id === active.id))} is number ${sections.findIndex((s) => s.id === over.id) + 1} now.`
        : "Dropped where it was.",
    onDragCancel: () => "Move canceled. Nothing changed.",
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const end = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(
      sections.findIndex((s) => s.id === active.id),
      sections.findIndex((s) => s.id === over.id),
    );
  };

  const spotKinds = (after: number | null) =>
    kindsAllowedAt(SECTION_KINDS, sections, siteSections, after);
  const pickerKinds = picking ? spotKinds(picking.index) : [];
  // §4.8: a kind of class with dates coming up that no classes section shows.
  const nowhere = shownNowhereNote(typesShownNowhere(pages, classTypes));

  const editor = (
    <div className="flex min-w-0 flex-col gap-4">
      <PageSettings
        slug={slug}
        page={page}
        otherSlugs={pages.filter((one) => one.id !== pageId).map((one) => one.slug)}
        ownMenu={ownMenu}
        onLocal={(patch) =>
          setPages((current) =>
            current.map((one) => (one.id === pageId ? { ...one, ...patch } : one)),
          )
        }
      />

      <section aria-labelledby={`${pageId}-sections`} className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <h2 id={`${pageId}-sections`} className="text-title-sm">
            Sections
          </h2>
          <p className="text-meta text-muted-foreground">
            {isHome && !ownMenu
              ? "Top to bottom, as they show on your home page. The header follows the order of sections on the home page: those shown in the header come first, then your other pages."
              : "Top to bottom, as they show on this page."}{" "}
            A button that goes to /classes takes people to your Classes page if you have one, else
            to your first upcoming classes section.
          </p>
          {nowhere && (
            <p role="status" className="text-ochre-text text-meta">
              {nowhere}
            </p>
          )}
        </div>

        {spotKinds(null).length > 0 && (
          <AddSpot onAdd={() => pickAt({ after: null, index: null })} disabled={pending} />
        )}

        {sections.length === 0 ? (
          <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
            No sections yet. Add one to start this page.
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
                  "Press Space to pick this section up. Then use the up and down arrows to move it, Space to drop it, or Escape to cancel.",
              },
            }}
          >
            <SortableContext
              items={sections.map((s) => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <ol
                ref={listRef}
                className="flex flex-col gap-2"
                aria-label="Sections, top to bottom"
              >
                {sections.map((section, index) => (
                  <li key={section.id} className="flex flex-col gap-2">
                    <SectionCard
                      slug={slug}
                      pageId={pageId}
                      isHome={isHome}
                      ownMenu={ownMenu}
                      pageSlug={page.slug}
                      section={section}
                      siblings={sections}
                      index={index}
                      open={open === section.id}
                      busy={pending}
                      pictures={pictures}
                      addPicture={addPicture}
                      pieces={pieces}
                      categories={categories}
                      classTypes={classTypes}
                      followHeading={following.has(section.id)}
                      onStopFollowing={() => stopFollowing(section.id)}
                      siteSections={sitePlaces}
                      give={canGive(section.type)}
                      giveFacts={give}
                      linkPages={linkPages}
                      onToggle={() => toggle(section.id)}
                      onMove={(to) => {
                        pressed.current = { id: section.id, dir: to < index ? "up" : "down" };
                        move(index, to);
                      }}
                      onLocal={(update) => updateSection(section.id, update)}
                      onDuplicate={() => duplicate(section)}
                      onDelete={() => setDeleting(section)}
                    />
                    {spotKinds(index).length > 0 && (
                      <AddSpot
                        onAdd={() => pickAt({ after: section.id, index })}
                        disabled={pending}
                        last={index === sections.length - 1}
                      />
                    )}
                  </li>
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
      </section>
    </div>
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
        editor={<div className={cn(tab !== "edit" && "max-lg:hidden")}>{editor}</div>}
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
              pagePath={page.slug}
              settingsHref={settingsHref}
              canSetUp={canSetUp}
              className="h-[calc(100dvh-14rem)] min-h-96 lg:sticky lg:top-28 lg:h-[calc(100dvh-8.5rem)]"
            />
          </div>
        }
      />

      <SectionPicker
        open={picking !== null}
        kinds={pickerKinds}
        busy={pending}
        error={pickError}
        onPick={add}
        onClose={() => pickAt(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete this ${nameOf(deleting).toLowerCase()} section?`}
        body="It comes off your draft now, and off your site the next time you publish. You can bring it back from History, from any version you published with it."
        confirm="Delete it"
        danger
        busy={pending}
        onConfirm={() => deleting && remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/** Editor and preview side by side on a desktop, with a divider to drag (or arrow keys on it). */
export function SplitView({
  shown,
  width,
  onWidth,
  editor,
  preview,
}: {
  shown: boolean;
  width: number;
  onWidth: (width: number) => void;
  editor: React.ReactNode;
  preview: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const clamp = (value: number) => Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, Math.round(value)));
  const fromPointer = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    onWidth(clamp(((rect.right - clientX) / rect.width) * 100));
  };
  return (
    <div
      ref={box}
      className="flex flex-col gap-4 lg:grid lg:gap-0"
      style={{
        gridTemplateColumns: shown ? `minmax(0,1fr) 1.5rem ${width}%` : "minmax(0,1fr)",
      }}
    >
      {editor}
      {shown && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Preview width"
          aria-valuemin={PREVIEW_MIN}
          aria-valuemax={PREVIEW_MAX}
          aria-valuenow={width}
          aria-valuetext={`Preview ${width}% of the width`}
          tabIndex={0}
          className="group focus-visible:ring-ring flex cursor-col-resize touch-none justify-center rounded-full outline-none focus-visible:ring-2 max-lg:hidden"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event.clientX);
          }}
          onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") onWidth(clamp(width + 5));
            else if (event.key === "ArrowRight") onWidth(clamp(width - 5));
            else if (event.key === "Home") onWidth(PREVIEW_MAX);
            else if (event.key === "End") onWidth(PREVIEW_MIN);
            else return;
            event.preventDefault();
          }}
        >
          <span className="bg-border group-hover:bg-foreground/40 sticky top-28 h-[calc(100dvh-8.5rem)] w-0.5 rounded-full" />
        </div>
      )}
      {preview}
    </div>
  );
}

function AddSpot({
  onAdd,
  disabled,
  last = false,
}: {
  onAdd: () => void;
  disabled: boolean;
  last?: boolean;
}) {
  return (
    <div className={cn("flex", last ? "justify-start" : "justify-center")}>
      <Button
        type="button"
        variant={last ? "outline" : "ghost"}
        size="sm"
        disabled={disabled}
        onClick={onAdd}
      >
        <Plus aria-hidden />
        {last ? "Add a section" : "Add a section here"}
      </Button>
    </div>
  );
}

/** The page's own settings: title, address, header, search words. Saved as typed. */
function PageSettings({
  slug,
  page,
  otherSlugs,
  ownMenu,
  onLocal,
}: {
  slug: string;
  page: LocalPage;
  otherSlugs: string[];
  ownMenu: boolean;
  onLocal: (patch: Partial<LocalPage>) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(page.slug);
  const autosave = usePatchAutosave<PagePatch>((patch) => savePage(slug, page.id, patch));
  const blur = () => void autosave.flush();
  const isHome = page.slug === "";
  const problem = isHome ? null : slugProblem(address, slugOk, otherSlugs);

  const field = (
    key: "title" | "nav_label" | "seo_title" | "seo_description",
    label: string,
    max: number,
    more: { help?: string; multiline?: boolean; rows?: number; required?: boolean } = {},
  ) => (
    <WordsField
      label={label}
      value={page[key]}
      limit={{ max, hint: Math.min(max, key === "seo_description" ? 160 : 60) }}
      onChange={(value) => {
        onLocal({ [key]: value });
        autosave.set({ [key]: value });
      }}
      onBlur={blur}
      {...more}
    />
  );

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle as="h2">Page settings</CardTitle>
          <CardDescription>
            {isHome
              ? "Your home page's title and what search engines show for it."
              : ownMenu
                ? "Its title, its address, and what search engines show."
                : "Its title, its address, whether it's in the header, and what search engines show."}
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setOpen((now) => !now)}
        >
          {open ? "Close" : "Open"}
          <ChevronDown aria-hidden className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      </CardHeader>
      {open && (
        <CardContent id={`${id}-body`} className="flex flex-col gap-4">
          {field("title", "Title", PAGE_LIMITS.title, { required: true })}
          {!isHome && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-slug`}>Address</Label>
                <div className="flex min-w-0 items-center gap-1">
                  <span className="text-muted-foreground text-body shrink-0" aria-hidden>
                    /
                  </span>
                  <Input
                    id={`${id}-slug`}
                    value={address}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-invalid={Boolean(problem)}
                    aria-describedby={`${id}-slug-help`}
                    onChange={(event) => {
                      const next = event.target.value.trim().toLowerCase();
                      setAddress(next);
                      if (!slugProblem(next, slugOk, otherSlugs)) {
                        onLocal({ slug: next });
                        autosave.set({ slug: next });
                      }
                    }}
                    onBlur={blur}
                  />
                </div>
                <p
                  id={`${id}-slug-help`}
                  className={cn("text-meta", problem ? "text-brick" : "text-muted-foreground")}
                >
                  {problem
                    ? `${problem} This won't save until it can be used.`
                    : "Changing it changes the page's link: buttons that went to the old address won't find it."}
                </p>
              </div>
              {ownMenu ? (
                <OwnMenuNote slug={slug} />
              ) : (
                <>
                  <label className="text-body flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={page.in_nav}
                      onChange={(event) => {
                        onLocal({ in_nav: event.target.checked });
                        autosave.set({ in_nav: event.target.checked });
                        void autosave.flush();
                      }}
                    />
                    Show in the header
                  </label>
                  {page.in_nav &&
                    field("nav_label", "Words in the header", PAGE_LIMITS.nav_label, {
                      help: "Leave it blank to use the title.",
                    })}
                </>
              )}
            </>
          )}
          {field("seo_title", "Search title", PAGE_LIMITS.seo_title, {
            help: "What search engines show as the link. Leave it blank to use the title.",
          })}
          {field("seo_description", "Search description", PAGE_LIMITS.seo_description, {
            multiline: true,
            rows: 2,
            help: "A sentence or two under the link in search results.",
          })}
          <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
        </CardContent>
      )}
      {!open && autosave.state.kind === "error" && (
        <CardContent>
          <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
        </CardContent>
      )}
    </Card>
  );
}

function SectionCard({
  slug,
  pageId,
  isHome,
  ownMenu,
  pageSlug,
  section,
  siblings,
  index,
  open,
  busy,
  pictures,
  addPicture,
  pieces,
  categories,
  classTypes,
  followHeading,
  onStopFollowing,
  siteSections,
  give,
  giveFacts: facts,
  linkPages,
  onToggle,
  onMove,
  onLocal,
  onDuplicate,
  onDelete,
}: {
  slug: string;
  pageId: string;
  isHome: boolean;
  ownMenu: boolean;
  pageSlug: string;
  section: LocalSection;
  siblings: LocalSection[];
  index: number;
  open: boolean;
  busy: boolean;
  pictures: Map<string, string>;
  addPicture: (photo: { id: string; url: string }) => void;
  pieces: DraftPiece[];
  categories: DraftCategory[];
  classTypes: ClassType[];
  /** §4.8: a classes section added beside another, its link name following its heading. */
  followHeading: boolean;
  onStopFollowing: () => void;
  siteSections: FilterSection[];
  /** A helper to offer on this card (home's classes or work section, with no such page yet). */
  give: GiveKind | null;
  giveFacts: Record<GiveKind, GiveFacts>;
  linkPages: LinkPage[];
  onToggle: () => void;
  onMove: (to: number) => void;
  onLocal: (update: (section: LocalSection) => LocalSection) => void;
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
  } = useSortable({ id: section.id });
  const bodyId = useId();
  const info = SECTION_INFO[section.type];
  const [refused, setRefused] = useState<string | null>(null);
  const autosave = usePatchAutosave<SectionPatch>((patch) =>
    saveSection(slug, { id: section.id, pageId, after: null, ...patch }),
  );
  const blur = () => void autosave.flush();
  // The fields as they were saved when the card was drawn: a field still as it
  // was isn't checked again (a long v1 bio), as the server does.
  const [savedFields] = useState(() => section.fields);

  // The latest fields, so a change worked out from them never starts from an old copy.
  const latest = useRef(section.fields);
  useEffect(() => {
    latest.current = section.fields;
  });

  const setFields = (next: Fields | ((current: Fields) => Fields)) => {
    const before = latest.current;
    const fields = typeof next === "function" ? next(before) : next;
    latest.current = fields;
    onLocal((s) => ({ ...s, fields }));
    // Only what the site can take goes to the server (a link it can't use, words over the cap).
    const checked = validateSectionChange(section.type, fields, savedFields);
    if (!checked.ok) {
      setRefused(`${checked.error} This won't save until it's fixed.`);
      return;
    }
    setRefused(null);
    // §4.8: a new classes section beside another takes its link name from its heading.
    const heading = typeof fields.heading === "string" ? fields.heading : "";
    if (followHeading && section.type === "classes" && heading !== before.heading) {
      const taken = new Set(
        siblings
          .filter((s) => s.id !== section.id)
          .map((s) => effectiveAnchor(s))
          .filter((a): a is string => Boolean(a)),
      );
      const anchor = anchorFromHeading(heading, taken);
      onLocal((s) => ({ ...s, anchor }));
      autosave.set({ fields, anchor });
      return;
    }
    autosave.set({ fields });
  };
  const setOwn = (patch: SectionPatch) => {
    onLocal((s) => ({ ...s, ...patch }));
    autosave.set(patch);
  };

  const missing = sectionMissing(section.type, section.fields);
  const note = notFinishedNote(missing);
  // Words longer than their cap (a long v1 bio) are kept, not "not finished".
  const cap = overCap(section.type, section.fields);
  const longNote =
    cap === null
      ? null
      : `These words are over ${cap.toLocaleString("en")} characters. Shorten them to change this section.`;
  const words = firstWords(section.type, section.fields);
  const name = info.name;
  const inHeader = isHome && !ownMenu && Boolean(section.nav_label);
  const canUp = canMove(siblings, index, index - 1);
  const canDown = canMove(siblings, index, index + 1);
  const fixed = info.firstOnly;

  return (
    <div
      ref={setNodeRef}
      data-section={section.id}
      style={{
        transform: transform
          ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      className={cn(
        "border-border bg-card rounded-xl border",
        isDragging && "relative z-10 shadow-lg",
        open && "ring-ring/40 ring-2",
      )}
    >
      <div className="flex items-center gap-2 p-2 sm:gap-3 sm:p-3">
        {fixed ? (
          <span className="size-9 shrink-0 max-sm:hidden" aria-hidden />
        ) : (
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
        )}
        <Sketch kind={section.type} />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className="hover:bg-hover focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 text-left outline-none focus-visible:ring-2"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-body truncate font-semibold">{name}</span>
            {words && (
              <span className="text-meta text-muted-foreground font-read truncate">{words}</span>
            )}
            <span className="flex flex-wrap gap-1.5">
              {section.hidden && <Badge tone="closed">Hidden</Badge>}
              {note && <Badge tone="waiting">Not finished</Badge>}
              {inHeader && <Badge tone="open">In the header</Badge>}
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
            aria-label={`Move ${name} up`}
            data-move="up"
            data-section-id={section.id}
            disabled={!canUp}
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
            data-section-id={section.id}
            disabled={!canDown}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown aria-hidden />
          </Button>
        </div>
      </div>
      {note && (
        <p className="text-ochre-text text-meta px-3 pb-2 sm:px-4">
          {note}
          {section.hidden ? " It's hidden for now, so publishing isn't held up by it." : ""}
        </p>
      )}
      {longNote && <p className="text-ochre-text text-meta px-3 pb-2 sm:px-4">{longNote}</p>}

      {open && (
        <div id={bodyId} className="border-border/60 flex flex-col gap-4 border-t p-3 sm:p-5">
          <p className="text-meta text-muted-foreground">{info.explain}</p>
          <SectionForm
            slug={slug}
            section={section}
            setFields={setFields}
            pictures={pictures}
            addPicture={addPicture}
            pieces={pieces}
            categories={categories}
            classTypes={classTypes}
            siteSections={siteSections}
            linkPages={linkPages}
            fromSlug={pageSlug}
            blur={blur}
          />
          {give && (
            <div className="border-border flex flex-col gap-2 rounded-xl border p-3">
              <p className="text-meta text-muted-foreground">
                {give === "classes"
                  ? "Want a page just for your classes, with a card for each one? This section then shows the next few dates and links to it."
                  : "Want a page just for your work, with your categories above it? This section then shows a few pieces and links to it."}
              </p>
              <GivePageButton slug={slug} kind={give} facts={facts[give]} size="sm" />
            </div>
          )}
          {refused && (
            <p role="alert" className="text-brick text-meta">
              {refused}
            </p>
          )}
          <ThemeChoice
            value={section.theme}
            fallback={info.theme}
            onChange={(theme) => {
              setOwn({ theme });
              void autosave.flush();
            }}
          />
          {isHome && ownMenu && <OwnMenuNote slug={slug} />}
          {isHome && !ownMenu && (
            <InHeader
              section={section}
              siblings={siblings}
              onChange={(patch) => {
                onStopFollowing();
                setOwn(patch);
              }}
              onBlur={blur}
            />
          )}
          <LinkName
            section={section}
            siblings={siblings}
            pageSlug={pageSlug}
            onChange={(anchor) => {
              onStopFollowing();
              setOwn({ anchor });
            }}
            onBlur={blur}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setOwn({ hidden: !section.hidden });
                  void autosave.flush();
                }}
              >
                {section.hidden ? "Show it" : "Hide it"}
              </Button>
              {canDuplicate(section.type, siblings.length) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onDuplicate}
                  disabled={busy}
                >
                  Duplicate
                </Button>
              )}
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
    </div>
  );
}

const SWATCH: Record<SectionTheme, string> = {
  indigo: "bg-teal",
  marigold: "bg-ochre",
  bone: "bg-sunken",
};

/** Default (the kind's own look), Indigo, Marigold or Bone. */
function ThemeChoice({
  value,
  fallback,
  onChange,
}: {
  value: SectionTheme | null;
  fallback: SectionTheme;
  onChange: (theme: SectionTheme | null) => void;
}) {
  const name = useId();
  const fallbackName = THEMES.find((one) => one.key === fallback)?.name ?? "";
  const options: { key: SectionTheme | null; words: string; swatch: SectionTheme }[] = [
    { key: null, words: `Default (${fallbackName})`, swatch: fallback },
    ...THEMES.map((one) => ({ key: one.key, words: one.name, swatch: one.key })),
  ];
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-label mb-1 font-semibold">Colours</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.key ?? "default"}
            className={cn(
              "border-border text-body has-[:focus-visible]:ring-ring flex cursor-pointer items-center gap-2 rounded-full border-2 py-1 pr-3 pl-1 has-[:focus-visible]:ring-2",
              value === option.key && "border-foreground",
            )}
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === option.key}
              onChange={() => onChange(option.key)}
            />
            <span
              aria-hidden
              className={cn("border-border size-6 rounded-full border", SWATCH[option.swatch])}
            />
            {option.words}
          </label>
        ))}
      </div>
      <p className="text-meta text-muted-foreground">
        Your site draws each in its own design. Default is what this kind of section usually wears.
      </p>
    </fieldset>
  );
}

/** Home only: show this section in the header, under some words; it gets a link name if it has none. */
function InHeader({
  section,
  siblings,
  onChange,
  onBlur,
}: {
  section: LocalSection;
  siblings: LocalSection[];
  onChange: (patch: SectionPatch) => void;
  onBlur: () => void;
}) {
  const [words, setWords] = useState(section.nav_label ?? "");
  // Ticked: the box shows, even while it is emptied to type new words (an
  // empty box saves no name, so the section is out of the header until words
  // are typed; leaving it empty unticks it).
  const [ticked, setTicked] = useState(Boolean(section.nav_label));
  const shown = ticked || Boolean(section.nav_label);
  const anchorFor = (label: string) => {
    if (effectiveAnchor(section)) return {};
    const taken = new Set(
      siblings
        .filter((s) => s.id !== section.id)
        .map((s) => effectiveAnchor(s))
        .filter((a): a is string => Boolean(a)),
    );
    return { anchor: anchorFrom(label, taken) };
  };
  const defaultWords =
    text(section.fields.heading).trim() ||
    SECTION_INFO[section.type].defaultWords.heading ||
    SECTION_INFO[section.type].name;
  return (
    <div className="flex flex-col gap-2">
      <label className="text-body flex items-center gap-2">
        <input
          type="checkbox"
          className="size-4"
          checked={shown}
          onChange={(event) => {
            if (event.target.checked) {
              const label = words.trim() || defaultWords;
              setWords(label);
              setTicked(true);
              onChange({ nav_label: label, ...anchorFor(label) });
            } else {
              setWords("");
              setTicked(false);
              onChange({ nav_label: null });
            }
          }}
        />
        Show in the header
      </label>
      {shown && (
        <WordsField
          label="Words in the header"
          value={words}
          limit={{ max: PAGE_LIMITS.nav_label, hint: 20 }}
          help="Short is best, like Classes or About. The header follows the order of sections on this page."
          onChange={(value) => {
            setWords(value);
            if (value.trim()) onChange({ nav_label: value, ...anchorFor(value) });
            else onChange({ nav_label: null });
          }}
          onBlur={() => {
            if (!words.trim()) setTicked(false);
            onBlur();
          }}
        />
      )}
    </div>
  );
}

/** Advanced: the name after # in a link to this section. */
function LinkName({
  section,
  siblings,
  pageSlug,
  onChange,
  onBlur,
}: {
  section: LocalSection;
  pageSlug: string;
  siblings: LocalSection[];
  onChange: (anchor: string | null) => void;
  onBlur: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(section.anchor ?? "");
  // A link name given elsewhere ("Show in the header" makes one) shows here too.
  const [seen, setSeen] = useState(section.anchor);
  if (seen !== section.anchor) {
    setSeen(section.anchor);
    setValue(section.anchor ?? "");
  }
  const fallback = SECTION_INFO[section.type].anchor;
  const taken = new Set(
    siblings
      .filter((s) => s.id !== section.id)
      .map((s) => effectiveAnchor(s))
      .filter((a): a is string => Boolean(a)),
  );
  const problemOf = (next: string) => {
    if (next === "") {
      return fallback && taken.has(fallback)
        ? `Another section on this page is already called ${fallback}. Give this one its own name.`
        : null;
    }
    if (!anchorOk(next))
      return "Start with a small letter; then small letters, numbers and dashes.";
    if (taken.has(next)) return "Another section on this page already has that name.";
    return null;
  };
  const problem = problemOf(value);
  return (
    <details className="group" open={Boolean(section.anchor) || undefined}>
      <summary className="text-meta text-link w-fit cursor-pointer font-semibold">
        Link name (advanced)
      </summary>
      <div className="mt-2 flex max-w-md flex-col gap-1.5">
        <Label htmlFor={`${id}-anchor`}>Link name</Label>
        <Input
          id={`${id}-anchor`}
          value={value}
          placeholder={fallback ?? "our-studio"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={Boolean(problem)}
          aria-describedby={`${id}-anchor-help`}
          onChange={(event) => {
            const next = event.target.value.trim().toLowerCase();
            setValue(next);
            if (!problemOf(next) || next === "") onChange(next || null);
          }}
          onBlur={onBlur}
        />
        <p
          id={`${id}-anchor-help`}
          className={cn("text-meta", problem ? "text-brick" : "text-muted-foreground")}
        >
          {problem ??
            `What goes after # in a link to this section, so a button can jump straight here${
              fallback ? `. Leave it blank to use “${fallback}”` : ""
            }.`}
        </p>
        {!problem && value && (
          <p className="text-meta text-muted-foreground">
            Links to it:{" "}
            <code className="bg-sunken rounded px-1">{`${pagePath(pageSlug)}#${value}`}</code>
          </p>
        )}
      </div>
    </details>
  );
}
