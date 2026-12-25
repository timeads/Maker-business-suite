import { describe, expect, it } from "vitest";
import {
  LIVE_FOR_MS,
  WAIT_MS,
  parseSiteVersion,
  readStatusFacts,
  statusLine,
  statusView,
  isLivePreview,
  type SiteVersion,
  type StatusFacts,
} from "./status";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({
  ...readStatusFacts({
    live_url: "https://ada.example",
    preview_url: "https://preview.ada.example",
    draft_revision: 10,
    published_version: 3,
    published_revision: 10,
    has_unpublished: false,
    piece_count: 4,
    publish_hook_set: true,
    preview_hook_set: true,
  }),
  ...over,
});

const live = (version: number): SiteVersion => ({
  contentVersion: version,
  draftRevision: null,
  draft: false,
  builtAt: null,
});
const preview = (revision: number): SiteVersion => ({
  contentVersion: null,
  draftRevision: revision,
  draft: true,
  builtAt: null,
});

describe("parseSiteVersion", () => {
  it("reads a published build and a draft build", () => {
    expect(
      parseSiteVersion('{"content_version":7,"draft":false,"built_at":"2026-12-17T10:00:00Z"}'),
    ).toEqual({
      contentVersion: 7,
      draftRevision: null,
      draft: false,
      builtAt: "2026-12-17T10:00:00Z",
    });
    expect(parseSiteVersion({ content_version: "draft-42", draft: true })).toEqual({
      contentVersion: null,
      draftRevision: 42,
      draft: true,
      builtAt: null,
    });
  });

  it("is defensive about anything else", () => {
    for (const raw of [
      "not json",
      "[]",
      null,
      42,
      { content_version: -1 },
      { content_version: 1.5 },
      { content_version: "draft-" },
      { content_version: "draft-x" },
      {},
    ]) {
      expect(parseSiteVersion(raw)).toBeNull();
    }
    expect(parseSiteVersion({ content_version: "8" })?.contentVersion).toBe(8);
  });
});

describe("statusLine", () => {
  it("says all changes are published when settled", () => {
    expect(statusLine(facts(), live(3), null, NOW)).toMatchObject({
      key: "published",
      words: "All changes published",
      note: null,
    });
  });

  it("says there are unpublished changes", () => {
    expect(
      statusLine(facts({ draft_revision: 12, has_unpublished: true }), live(3), null, NOW).key,
    ).toBe("unpublished");
  });

  it("shows publishing until the live site has the version, then live for a while", () => {
    const f = facts({ publish_requested_at: ago(2 * MIN), published_version: 4 });
    expect(statusLine(f, live(3), null, NOW).words).toBe("Publishing…");
    expect(statusLine(f, null, null, NOW).key).toBe("publishing");
    expect(statusLine(f, live(4), null, NOW).words).toBe("Live");
    expect(
      statusLine({ ...f, publish_requested_at: ago(LIVE_FOR_MS + MIN) }, live(4), null, NOW).key,
    ).toBe("published");
  });

  it("stops waiting for a publish after fifteen minutes, with a note", () => {
    const f = facts({ publish_requested_at: ago(WAIT_MS + MIN), published_version: 4 });
    const shown = statusLine(f, live(3), null, NOW);
    expect(shown.key).toBe("published");
    expect(shown.note).toMatch(/couldn't confirm/);
  });

  it("doesn't claim to publish when the hook failed", () => {
    const f = facts({
      publish_requested_at: ago(2 * MIN),
      published_version: 4,
      last_hook_kind: "publish",
      last_hook_ok: false,
      last_hook_at: ago(2 * MIN - 500),
      last_hook_error: "Your host said no.",
    });
    expect(statusLine(f, live(3), null, NOW).key).toBe("published");
    expect(statusView(f, live(3), null, NOW).lastHookError).toBe("Your host said no.");
  });

  it("doesn't wait on a site with no live address", () => {
    const f = facts({ live_url: null, publish_requested_at: ago(MIN), published_version: 4 });
    expect(statusLine(f, null, null, NOW).key).toBe("published");
  });

  it("never says publishing when no publish hook is saved", () => {
    const f = facts({
      publish_requested_at: ago(2 * MIN),
      published_version: 4,
      publish_hook_set: false,
    });
    expect(statusLine(f, live(3), null, NOW).key).toBe("published");
    expect(statusLine(f, null, null, NOW).key).toBe("published");
    expect(statusLine(f, live(3), null, NOW).note).toBeNull();
  });

  it("never says the preview is building when no preview hook is saved", () => {
    const f = facts({
      draft_revision: 12,
      has_unpublished: true,
      preview_revision: 12,
      preview_requested_at: ago(MIN),
      preview_hook_set: false,
    });
    expect(statusLine(f, live(3), preview(11), NOW).key).toBe("unpublished");
    expect(statusLine(f, live(3), null, NOW).note).toBeNull();
    // A preview built some other way still shows as ready.
    expect(statusLine(f, live(3), preview(12), NOW).key).toBe("preview_ready");
  });

  it("shows the preview building, then ready", () => {
    const f = facts({
      draft_revision: 12,
      has_unpublished: true,
      preview_revision: 12,
      preview_requested_at: ago(MIN),
    });
    expect(statusLine(f, live(3), preview(11), NOW).words).toBe(
      "Preview building… (about 2 minutes)",
    );
    expect(statusLine(f, live(3), null, NOW).key).toBe("preview_building");
    expect(statusLine(f, live(3), preview(12), NOW).words).toBe("Preview ready: open it");
    expect(statusLine(f, live(3), preview(13), NOW).key).toBe("preview_ready");
  });

  it("calls the preview stale once the draft is edited again", () => {
    const f = facts({
      draft_revision: 13,
      has_unpublished: true,
      preview_revision: 12,
      preview_requested_at: ago(MIN),
    });
    expect(statusLine(f, live(3), preview(12), NOW).key).toBe("unpublished");
  });

  it("stops waiting for a preview after fifteen minutes", () => {
    const f = facts({
      draft_revision: 12,
      has_unpublished: true,
      preview_revision: 12,
      preview_requested_at: ago(WAIT_MS + MIN),
    });
    const shown = statusLine(f, live(3), preview(11), NOW);
    expect(shown.key).toBe("unpublished");
    expect(shown.note).toMatch(/preview/i);
  });

  it("puts publishing ahead of a preview building", () => {
    const f = facts({
      draft_revision: 12,
      published_version: 4,
      published_revision: 12,
      preview_revision: 12,
      preview_requested_at: ago(MIN),
      publish_requested_at: ago(MIN),
    });
    expect(statusLine(f, live(3), preview(11), NOW).key).toBe("publishing");
  });

  it("notes a site that has never been published", () => {
    const f = facts({ published_version: 0, published_revision: 0, draft_revision: 0 });
    expect(statusLine(f, null, null, NOW)).toMatchObject({
      key: "published",
      note: "Nothing has been published yet.",
    });
  });
});

describe("readStatusFacts", () => {
  it("reads a table answer's first row and survives junk", () => {
    expect(readStatusFacts([{ draft_revision: 5, published_revision: 3 }])).toMatchObject({
      draft_revision: 5,
      has_unpublished: true,
      preview_revision: null,
    });
    expect(readStatusFacts(null)).toMatchObject({ draft_revision: 0, live_url: null });
  });
});

describe("a live preview server", () => {
  it("is one when the preview reports the current draft right now", () => {
    const f = facts({ draft_revision: 12, published_revision: 10, has_unpublished: true });
    expect(isLivePreview(f, preview(12))).toBe(true);
    expect(isLivePreview(f, preview(11))).toBe(false);
    expect(isLivePreview(f, live(3))).toBe(false);
    expect(isLivePreview(f, null)).toBe(false);
    expect(isLivePreview({ ...f, preview_url: null }, preview(12))).toBe(false);
    expect(statusView(f, live(3), preview(12), NOW)).toMatchObject({
      livePreview: true,
      canOpenPreview: true,
      key: "unpublished",
    });
  });

  it("never reads as building, even right after Preview was pressed", () => {
    const f = facts({
      draft_revision: 12,
      published_revision: 10,
      has_unpublished: true,
      preview_revision: 12,
      preview_requested_at: ago(MIN),
    });
    expect(statusLine(f, live(3), preview(12), NOW).key).toBe("preview_ready");
    // An older press, and edits since: the live preview still shows them.
    const later = { ...f, draft_revision: 15, preview_revision: 12 };
    expect(statusLine(later, live(3), preview(15), NOW)).toMatchObject({
      key: "unpublished",
      note: null,
    });
  });

  it("with nothing unpublished still says all changes are published", () => {
    const f = facts({ publish_requested_at: ago(2 * LIVE_FOR_MS) });
    const view = statusView(f, live(3), preview(10), NOW);
    expect(view).toMatchObject({
      key: "published",
      words: "All changes published",
      livePreview: true,
      canOpenPreview: true,
    });
  });

  it("can't be opened without a preview address", () => {
    const view = statusView(facts({ preview_url: null }), live(3), null, NOW);
    expect(view).toMatchObject({ livePreview: false, canOpenPreview: false });
  });
});
