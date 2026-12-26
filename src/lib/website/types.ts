/**
 * Pure. The shapes the Website tool's server actions hand back, kept out of
 * the "use server" files (which may export only actions) so the pages and
 * components can import them.
 */

import type { SizeLabel } from "./limits";
import type { LabelKey, SectionKind, SectionTheme } from "./sections";

/** The six things the publish bar can say. */
export type StatusKey =
  "published" | "unpublished" | "preview_building" | "preview_ready" | "publishing" | "live";

export type HookKind = "publish" | "preview";

/** What the publish bar shows, worked out by `siteStatus`. Never carries a hook address or the token. */
export type StatusView = {
  key: StatusKey;
  /** The status line's words, e.g. "Unpublished changes". */
  words: string;
  /** A plain extra sentence when we couldn't confirm something, else null. */
  note: string | null;
  liveUrl: string | null;
  previewUrl: string | null;
  /**
   * The preview address is a live preview server: its `/site-version.json`
   * reports the current draft revision right now, so it needs no build.
   */
  livePreview: boolean;
  /** A preview address is saved, so "Open preview" has somewhere to go. */
  canOpenPreview: boolean;
  /** The draft has changes the last publish didn't take. */
  unpublished: boolean;
  publishedVersion: number;
  draftRevision: number;
  publishHookSet: boolean;
  previewHookSet: boolean;
  hasDraftToken: boolean;
  draftTokenMadeAt: string | null;
  /** The last time a build hook was called, and how it went. */
  lastHook: { kind: HookKind; ok: boolean; at: string } | null;
  /** The words the last hook call failed with (null when it went, or never ran). */
  lastHookError: string | null;
  importedAt: string | null;
  pieceCount: number;
  /** When this was worked out (ISO). */
  checkedAt: string;
};

export type ActionError = { error: string };

/** Every draft edit answers with the draft's new revision. */
export type EditResult = { ok: true; revision: number } | ActionError;
export type PieceResult = { ok: true; revision: number; id: string } | ActionError;

export type PublishResult =
  | { ok: true; version: number; hookFailed?: false }
  | { ok: true; version: number; hookFailed: true; message: string }
  | ActionError;

/**
 * `url` is the preview address (null when none is saved); `live` says it is a
 * live preview server already showing this revision, so no build was asked for.
 */
export type PreviewResult =
  | { ok: true; revision: number; url: string | null; live?: boolean; hookFailed?: false }
  | { ok: true; revision: number; url: string | null; hookFailed: true; message: string }
  | ActionError;

export type StatusResult = StatusView | ActionError;

export type SettingsResult = { ok: true } | ActionError;
export type DraftTokenResult = { ok: true; token: string; madeAt: string | null } | ActionError;

/** What `saveSiteText` takes: only the keys given change. */
export type SiteTextPatch = Partial<{
  display_name: string;
  tagline: string;
  intro: string;
  bio: string;
  about_photo_id: string | null;
  instagram_url: string;
  contact_email: string;
  cancellation_policy: string;
  seo_title: string;
  seo_description: string;
  /** A short line at the foot of every page (schema 2). */
  footer_note: string;
  /**
   * The words on class pages (§4.3), sent whole: a key left out, null or
   * blank goes back to the site's own words.
   */
  labels: Partial<Record<LabelKey, string | null>>;
}>;

/** A page or section change: the draft's new revision and the row's id. */
export type IdResult = { ok: true; revision: number; id: string } | ActionError;
export type PageResult = IdResult;
export type SectionResult = IdResult;
/** A copied section: its id and the link name it was given (null: its kind's own, or none). */
export type DuplicateResult =
  { ok: true; revision: number; id: string; anchor: string | null } | ActionError;

/** What `savePage` takes: only the keys given change. */
export type PagePatch = Partial<{
  title: string;
  /** Made from the title for a new page when not given. Home's stays ''. */
  slug: string;
  in_nav: boolean;
  nav_label: string | null;
  /** Null or blank: the site's own. */
  seo_title: string | null;
  seo_description: string | null;
}>;

/**
 * What `saveSection` takes. `id` null adds a section to `pageId`, below
 * `after` (at the top when null), and then `type` is needed. On an existing
 * section only the keys given change; `type` can't change, and `fields`, when
 * given, replaces all of them (checked by `validateSection` first).
 */
export type SectionInput = {
  id: string | null;
  pageId: string;
  after?: string | null;
  type?: SectionKind;
  theme?: SectionTheme | null;
  anchor?: string | null;
  nav_label?: string | null;
  hidden?: boolean;
  fields?: Record<string, unknown>;
};

/** What `savePiece` takes: only the keys given change (all of them for a new piece). */
export type PiecePatch = Partial<{
  title: string;
  photo_id: string | null;
  alt: string;
  year: number | null;
  size: number | null;
  size_label: SizeLabel;
  materials: string;
  hero: boolean;
  visible: boolean;
}>;

/** What `saveClassExtra` takes. */
export type ClassExtraPatch = Partial<{
  photo_id: string | null;
  /** "More photos" (§4.7): the whole list, in order, up to 12. */
  photos: { photo_id: string; alt: string }[];
  summary: string;
  whats_included: string;
  what_to_bring: string;
}>;

/**
 * What `saveMenuItem` takes (docs/website-menu.md): only the keys given
 * change. `parent_id` null makes it a top-level item (at the end); an item's
 * id puts it last under that item. `link` null or '' is no link (a top-level
 * item that only opens its submenu). A new item needs nothing: it starts
 * unfinished at the end of its level.
 */
export type MenuItemPatch = Partial<{
  parent_id: string | null;
  label: string;
  link: string | null;
  hidden: boolean;
}>;

/** A saved menu item: its id and the draft's new revision. */
export type MenuItemResult = IdResult;
