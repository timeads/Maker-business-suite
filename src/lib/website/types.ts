/**
 * Pure. The shapes the Website tool's server actions hand back, kept out of
 * the "use server" files (which may export only actions) so the pages and
 * components can import them.
 */

import type { SizeLabel } from "./limits";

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

export type PreviewResult =
  | { ok: true; revision: number; hookFailed?: false }
  | { ok: true; revision: number; hookFailed: true; message: string }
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
}>;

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
  summary: string;
  whats_included: string;
  what_to_bring: string;
}>;
