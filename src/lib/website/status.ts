/**
 * Pure. What the publish bar says, from the site row's facts
 * (`website_status`) and what the live and preview sites' `/site-version.json`
 * report (read by `safeSiteFetch`; null when there is no address or it
 * couldn't be read).
 *
 * Precedence, first that holds wins:
 *
 * 1. "Publishing…": a publish was asked for less than WAIT_MS ago, its hook
 *    is saved and didn't fail, and the live site doesn't yet show the
 *    published version (or couldn't be read, which is usual mid-build). Publishing outranks the
 *    preview because it is what reaches visitors.
 * 2. "Preview building…": a preview was asked for less than WAIT_MS ago, its
 *    hook is saved and didn't fail, and the preview site's draft revision is
 *    still below the one saved when Preview was pressed.
 * 3. "Preview ready": the preview shows that revision or later and nothing
 *    was edited since Preview was pressed (an edit makes it stale), and
 *    there is something unpublished to look at.
 * 4. "Live": nothing unpublished and the live site shows the published
 *    version, within LIVE_FOR_MS of the publish; after that it settles to…
 * 5. "Unpublished changes" when the draft is ahead of the last publish, else
 * 6. "All changes published".
 *
 * A live preview server (docs/website-v2.md: its `/site-version.json` already
 * reports the current draft revision) is never "building": it shows each
 * change as it is saved, so Preview just opens it.
 *
 * A wait that runs past WAIT_MS falls through to 3–6 with a `note` saying we
 * couldn't confirm it. A hook that failed is the caller's to show
 * (`lastHookError`); the status doesn't pretend a build is running.
 */

import type { HookKind, StatusKey, StatusView } from "./types";

export type { StatusKey, StatusView } from "./types";

/** How long we wait for a build before saying we couldn't confirm it. */
export const WAIT_MS = 15 * 60 * 1000;
/** How long "Live" shows after a publish is confirmed. */
export const LIVE_FOR_MS = 60 * 60 * 1000;

export const STATUS_WORDS: Record<StatusKey, string> = {
  published: "All changes published",
  unpublished: "Unpublished changes",
  preview_building: "Preview building… (about 2 minutes)",
  preview_ready: "Preview ready: open it",
  publishing: "Publishing…",
  live: "Live",
};

/** What a build wrote to `/site-version.json`. */
export type SiteVersion = {
  /** The published version it was built from, or null for a draft build. */
  contentVersion: number | null;
  /** The draft revision it was built from, or null for a published build. */
  draftRevision: number | null;
  draft: boolean;
  builtAt: string | null;
};

const DRAFT_VERSION = /^draft-(\d{1,9})$/;

/** Reads `/site-version.json`'s text (or parsed value); null when it isn't one. */
export function parseSiteVersion(raw: unknown): SiteVersion | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const builtAt = typeof body.built_at === "string" ? body.built_at : null;
  const version = body.content_version;
  if (typeof version === "number" && Number.isSafeInteger(version) && version >= 0) {
    return { contentVersion: version, draftRevision: null, draft: body.draft === true, builtAt };
  }
  if (typeof version === "string") {
    const match = DRAFT_VERSION.exec(version.trim());
    if (match) {
      return { contentVersion: null, draftRevision: Number(match[1]), draft: true, builtAt };
    }
    if (/^\d{1,9}$/.test(version.trim())) {
      return {
        contentVersion: Number(version.trim()),
        draftRevision: null,
        draft: body.draft === true,
        builtAt,
      };
    }
  }
  return null;
}

/** The site row's facts, as `website_status` returns them. */
export type StatusFacts = {
  live_url: string | null;
  preview_url: string | null;
  draft_revision: number;
  published_version: number;
  published_revision: number;
  preview_revision: number | null;
  preview_requested_at: string | null;
  publish_requested_at: string | null;
  publish_hook_set: boolean;
  preview_hook_set: boolean;
  has_draft_token: boolean;
  draft_token_made_at: string | null;
  last_hook_kind: HookKind | null;
  last_hook_ok: boolean | null;
  last_hook_at: string | null;
  last_hook_error: string | null;
  imported_at: string | null;
  has_unpublished: boolean;
  piece_count: number;
};

const int = (value: unknown, fallback = 0): number => {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) ? n : fallback;
};
const str = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** One row of `website_status` (or the row itself), read defensively. */
export function readStatusFacts(raw: unknown): StatusFacts {
  const row = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null | undefined;
  const r = row && typeof row === "object" ? row : {};
  const kind =
    r.last_hook_kind === "publish" || r.last_hook_kind === "preview" ? r.last_hook_kind : null;
  const previewRevision = int(r.preview_revision, -1);
  return {
    live_url: str(r.live_url),
    preview_url: str(r.preview_url),
    draft_revision: int(r.draft_revision),
    published_version: int(r.published_version),
    published_revision: int(r.published_revision),
    preview_revision: previewRevision >= 0 ? previewRevision : null,
    preview_requested_at: str(r.preview_requested_at),
    publish_requested_at: str(r.publish_requested_at),
    publish_hook_set: r.publish_hook_set === true,
    preview_hook_set: r.preview_hook_set === true,
    has_draft_token: r.has_draft_token === true,
    draft_token_made_at: str(r.draft_token_made_at),
    last_hook_kind: kind,
    last_hook_ok: typeof r.last_hook_ok === "boolean" ? r.last_hook_ok : null,
    last_hook_at: str(r.last_hook_at),
    last_hook_error: str(r.last_hook_error),
    imported_at: str(r.imported_at),
    has_unpublished:
      typeof r.has_unpublished === "boolean"
        ? r.has_unpublished
        : int(r.draft_revision) > int(r.published_revision),
    piece_count: int(r.piece_count),
  };
}

const time = (iso: string | null): number | null => {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
};

/** Whether the hook for this kind failed on the call made at or after `since`. */
function hookFailedSince(facts: StatusFacts, kind: HookKind, since: number): boolean {
  if (facts.last_hook_kind !== kind || facts.last_hook_ok !== false) return false;
  const at = time(facts.last_hook_at);
  return at !== null && at >= since;
}

export type StatusLine = { key: StatusKey; words: string; note: string | null };

const line = (key: StatusKey, note: string | null = null): StatusLine => ({
  key,
  words: STATUS_WORDS[key],
  note,
});

/** The publish bar's line. See the precedence at the top of this file. */
export function statusLine(
  facts: StatusFacts,
  live: SiteVersion | null,
  preview: SiteVersion | null,
  now: number = Date.now(),
): StatusLine {
  let note: string | null = null;
  const liveVersion = live?.contentVersion ?? null;
  const liveShowsPublished =
    facts.published_version > 0 && liveVersion !== null && liveVersion >= facts.published_version;

  // 1. Publishing.
  const publishAt = time(facts.publish_requested_at);
  if (
    publishAt !== null &&
    facts.publish_hook_set &&
    facts.published_version > 0 &&
    !liveShowsPublished &&
    !hookFailedSince(facts, "publish", publishAt)
  ) {
    if (!facts.live_url) {
      // Nothing to watch: we can't say when it's live.
    } else if (now - publishAt < WAIT_MS) {
      return line("publishing");
    } else {
      note = "We couldn't confirm your site rebuilt. Have a look, or press Publish again.";
    }
  }

  // 2 and 3. The preview.
  const previewAt = time(facts.preview_requested_at);
  const wanted = facts.preview_revision;
  if (previewAt !== null && wanted !== null && facts.preview_url) {
    const shown = preview?.draftRevision ?? null;
    const ready = shown !== null && shown >= wanted;
    // With no preview hook saved, nothing was asked to build.
    if (!ready && facts.preview_hook_set && !hookFailedSince(facts, "preview", previewAt)) {
      if (now - previewAt < WAIT_MS) return line("preview_building", note);
      note ??= "We couldn't confirm the preview was built. Try Preview again.";
    }
    if (ready && facts.draft_revision === wanted && facts.has_unpublished) {
      return line("preview_ready", note);
    }
  }

  // 4. Live, for a while after a confirmed publish.
  if (
    !facts.has_unpublished &&
    liveShowsPublished &&
    publishAt !== null &&
    now - publishAt < LIVE_FOR_MS
  ) {
    return line("live", note);
  }

  // 5 and 6.
  if (facts.has_unpublished) return line("unpublished", note);
  if (facts.published_version === 0) note ??= "Nothing has been published yet.";
  return line("published", note);
}

/**
 * The preview address is a live preview server: right now it reports the
 * draft revision the editor is on (`draft-<draft_revision>`).
 */
export function isLivePreview(facts: StatusFacts, preview: SiteVersion | null): boolean {
  return (
    facts.preview_url !== null &&
    preview !== null &&
    preview.draftRevision !== null &&
    preview.draftRevision === facts.draft_revision
  );
}

/** The whole view the publish bar reads. */
export function statusView(
  facts: StatusFacts,
  live: SiteVersion | null,
  preview: SiteVersion | null,
  now: number = Date.now(),
): StatusView {
  const shown = statusLine(facts, live, preview, now);
  return {
    ...shown,
    liveUrl: facts.live_url,
    previewUrl: facts.preview_url,
    livePreview: isLivePreview(facts, preview),
    canOpenPreview: facts.preview_url !== null,
    unpublished: facts.has_unpublished,
    publishedVersion: facts.published_version,
    draftRevision: facts.draft_revision,
    publishHookSet: facts.publish_hook_set,
    previewHookSet: facts.preview_hook_set,
    hasDraftToken: facts.has_draft_token,
    draftTokenMadeAt: facts.draft_token_made_at,
    lastHook:
      facts.last_hook_kind && facts.last_hook_at && facts.last_hook_ok !== null
        ? { kind: facts.last_hook_kind, ok: facts.last_hook_ok, at: facts.last_hook_at }
        : null,
    lastHookError: facts.last_hook_ok === false ? facts.last_hook_error : null,
    importedAt: facts.imported_at,
    pieceCount: facts.piece_count,
    checkedAt: new Date(now).toISOString(),
  };
}
