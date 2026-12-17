# Website tool

A maker edits the words and pictures of their own static website here, sees a
preview of the real site, then publishes. No third-party editor. The site reads
what was published from `GET /api/site/content` when it builds (contract:
`docs/DATA_CONTRACT.md` §3 in the site's repo; copied in "The contract" below).

Nothing here is about one business or one host. "Build hook" is any deploy-hook
URL that takes a POST.

## What a person sees

A **Website** tool on the rail (its own dye), with a menu panel:

- **Pieces** (`website`): the pieces in site order. Drag to reorder, with up /
  down buttons for keyboard and phone. Each piece: photo (needed to publish),
  title (needed), year, size and what the size measures (tall / across / wide),
  materials, alt text (optional, explained in plain words), "Show at the top of
  the page" (at most one: ticking one unticks the other), "Show on the site".
  Add, duplicate, delete (with a confirm).
- **About and site text** (`website/about`): name, tagline, intro, bio, about
  photo, Instagram link, contact email, cancellation policy, search title and
  description. Plain text; a blank line in the bio starts a new paragraph.
  Lengths are hints, not errors.
- **Class extras** (`website/classes`): one card per active Bookings workshop
  or appointment (by service), with a photo, summary, what's included, what to
  bring. A class with nothing filled in says "Nothing extra".
- **History** (`website/history`): every published version, when and by whom;
  "Restore" copies it into the draft.
- **Settings** (`settings/website`, owners and admins): live address, preview
  address, publish hook, preview hook, the draft token (shown once, make a new
  one), and "How to connect your site".

Every editor page carries one bar (`PublishBar`) with **Preview** and
**Publish** and a status line:
"All changes published" · "Unpublished changes" · "Preview building… (about 2
minutes)" · "Preview ready: open it" · "Publishing…" · "Live".
Edits save by themselves (debounced, about a second) with a visible "Saving…" /
"Saved" and never reach the live site until Publish.

**Import**: on first open, when the live address is saved, the draft has never
been imported and holds no pieces, the Pieces page offers "Import from my site"
(with a confirm). It runs once.

## Decisions

- `website` is a tool (`ModuleKey`), so it has a rail button, a menu panel, a
  dye, and goes through tools per person like any other (a member can be ticked
  for it). Its entitlement key is `module.website` (the extra key is `website`,
  which admin tool extras can grant).
- **On every plan by default, one switch**: `OPEN_ON_EVERY_PLAN` in
  `lib/billing/plans.ts` lists `website`; it is added to every plan's
  `includedModules`. Take it out of that list and Website becomes a Starter
  choice and a Growth/Studio tool like the others. The resolver
  (`lib/entitlements.ts`) is unchanged.
- The draft is ordinary rows (`website_text`, `website_pieces`,
  `website_class_extras`). A published version is one jsonb snapshot row
  (`website_versions`) made in ONE transaction by `website_publish`, from the
  same SQL that serves the draft (`private.website_snapshot`), so preview and
  publish can never disagree.
- Photos are rows in `website_photos` pointing at the PUBLIC `website` storage
  bucket, `<tenant>/<uuid>.jpg|png`, never overwritten and never deleted (so
  every photo any version uses stays). The browser resizes to a long edge of
  2400px, JPEG; the server reads the type and size from the stored bytes
  (`imageSize` in `lib/social/image-size.ts`) and refuses anything else or
  anything over 2400px.
- Secrets: the two hooks live in Supabase Vault (`website_hook:<kind>:<tenant>`)
  like the chat identity secret; members never read them back (the page says
  "Saved" and when). The draft token is shown once and only its SHA-256 is
  kept (`website_sites.draft_token_hash`, no column grant to clients).
- The public endpoint has no database access of its own: it names the
  workspace, asks `moduleOpen(tenant, "website")`, and calls service-role
  functions. Published answers are kept 30 s in memory per workspace (as the
  class feed does) and cached 60 s at the edge.
- Status polling (`/site-version.json`) is the server's, through
  `safeSiteFetch`: https only, only the saved address's host, redirects followed
  by hand and only on that host, 5 s timeout, 64 KB cap.

## Database (`supabase/migrations/20270326000100_website.sql`)

Every table: `tenant_id`, RLS on, a permissive select policy for members
(`private.user_tenant_ids()`), a RESTRICTIVE select policy for the tool
(`private.tool_tenant_ids(array['website'])`), the `tool_write_guard('website')`
trigger, default grants revoked, `select` granted to `authenticated` (and all to
`service_role`). No client insert/update/delete: every write is a checked
function.

Tables:

- `website_sites` (PK `tenant_id`): `live_url`, `preview_url` (https or null),
  `draft_revision int` (bumped by a trigger on every draft change),
  `published_version int default 0`, `published_revision int default 0` (the
  draft revision the last publish was taken from), `preview_revision int`
  (revision when Preview was last pressed), `preview_requested_at`,
  `publish_requested_at`, `publish_hook_set_at`, `preview_hook_set_at`,
  `last_hook_kind`, `last_hook_ok`, `last_hook_at`, `last_hook_error`,
  `draft_token_hash` (never granted to clients), `draft_token_made_at`,
  `imported_at`, timestamps. A row is made on first need
  (`private.website_site_row`).
- `website_photos`: `id`, `tenant_id`, `path` (unique), `content_type`
  (`image/jpeg` | `image/png`), `width`, `height` (1..2400), `bytes`,
  `source` (`upload` | `import`), `created_by`, `created_at`.
- `website_text` (PK `tenant_id`): `display_name`, `tagline`, `intro`, `bio`,
  `about_photo_id`, `instagram_url`, `contact_email`, `cancellation_policy`,
  `seo_title`, `seo_description` (all text, '' default, capped lengths).
- `website_pieces`: `id`, `tenant_id`, `position int`, `title`, `photo_id`,
  `alt`, `year int null`, `size numeric null`, `size_label`
  (`tall`|`across`|`wide`, default `tall`), `materials`, `hero bool`,
  `visible bool default true`; unique partial index: one hero per tenant.
- `website_class_extras` (PK `tenant_id, service_id`, FK to services on delete
  cascade): `photo_id`, `summary`, `whats_included`, `what_to_bring`.
- `website_versions` (PK `tenant_id, version`): `content jsonb` (the snapshot),
  `published_at`, `published_by`, `from_revision`.

Photo FKs are `(id)` references to `website_photos` with `on delete restrict`
and a check (trigger or composite FK) that the photo is the same tenant's.

Functions (all `security definer set search_path = ''`, each checks the caller):

Team with the tool (`private.require_tool(t, 'website')`, and membership):

- `website_save_text(p_tenant_id uuid, p_text jsonb) returns void` — only the
  keys given change.
- `website_save_piece(p_tenant_id uuid, p_id uuid, p_piece jsonb) returns uuid`
  — `p_id` null adds at the end; hero true unticks the others.
- `website_duplicate_piece(p_tenant_id uuid, p_id uuid) returns uuid` — copy
  just after it, never hero.
- `website_delete_piece(p_tenant_id uuid, p_id uuid) returns void`
- `website_order_pieces(p_tenant_id uuid, p_ids uuid[]) returns void` — must
  be exactly the tenant's pieces; positions 1..N.
- `website_save_class_extra(p_tenant_id uuid, p_service_id uuid, p_extra jsonb) returns void`
- `website_publish(p_tenant_id uuid) returns jsonb` — under a row lock on the
  site row: refuses (22023, plain words) a blank name, a visible piece without
  title or photo; inserts version n+1 with `private.website_snapshot`, sets
  `published_version`, `published_revision`, `publish_requested_at`. Returns
  `{version, published_at}`.
- `website_request_preview(p_tenant_id uuid) returns int` — notes
  `preview_revision = draft_revision`, `preview_requested_at`; returns it.
- `website_note_hook(p_tenant_id uuid, p_kind text, p_ok boolean, p_error text) returns void`
- `website_restore(p_tenant_id uuid, p_version int) returns void` — copies the
  version into the draft rows (pieces by id where they still exist, else new),
  keeps the draft's other pieces hidden at the end, bumps the revision. Photos are kept, so every photo a version names exists.
- `website_import(p_tenant_id uuid, p_content jsonb) returns jsonb` — once
  (`imported_at`), refused when the draft already has pieces; `p_content` has
  photo ids already registered (see Import).
- `website_status(p_tenant_id uuid) returns table(...)` — the site row's
  non-secret facts plus `has_draft_token`, `publish_hook_set`,
  `preview_hook_set`, `has_unpublished` (`draft_revision > published_revision`).

Owners and admins (`private.require_manager` + the tool):

- `website_save_addresses(p_tenant_id uuid, p_live_url text, p_preview_url text) returns void`
  — https only, host required, no credentials, ≤ 300 chars, null clears.
- `website_set_hook(p_tenant_id uuid, p_kind text, p_url text) returns void`
  — `publish` | `preview`; https only; null/'' clears; writes Vault.
- `website_set_draft_token_hash(p_tenant_id uuid, p_hash text) returns timestamptz`
  — 64 lowercase hex.

Service role only:

- `website_hook_url(p_tenant_id uuid, p_kind text) returns text`
- `website_register_photo(p_tenant_id uuid, p_path text, p_content_type text, p_width int, p_height int, p_bytes int, p_source text, p_created_by uuid) returns uuid`
  — path must be `<tenant>/<uuid>.(jpg|png)`; idempotent on path.
- `website_published_content(p_tenant_id uuid) returns jsonb` — the latest
  version `{version, published_at, content}` or null.
- `website_draft_content(p_tenant_id uuid, p_token_hash text) returns jsonb` —
  null unless the hash matches; else `{version, draft_revision, published_at, content}`
  (`published_at` of the latest version, null if none) from
  `private.website_snapshot`.

`private.website_snapshot(p_tenant_id uuid) returns jsonb` — the content in
storage terms: `site` (text fields as stored, about photo as
`{path,width,height}` or null), `pieces` (visible only, by position, photo as
`{path,width,height}`), `class_extras` (`service` = the service's slug, active
services only, rows with something filled in). The app turns paths into public
URLs and '' into null (`lib/website/content.ts`).

Also in the migration: `website` joins the known tools everywhere a list is kept
(`member_tools` and `invites` checks, `private.clean_member_tools`,
`private.choosable_modules`, `tool_grants` check and `admin_set_tool_grant`,
`private.config_tool`); the public `website` bucket (5 MB, jpeg/png), with no
client storage policies (the server signs uploads).

Tests: `tests/db/website.test.ts` (cross-tenant reads and writes, member
without the tool, manager-only functions, service-only functions, publish
atomicity and numbering, hero uniqueness, order, restore, import once, draft
token hash never readable, Vault hooks never readable by members) and
`tests/db/member-tools.test.ts` / `tenant-isolation.test.ts` kept passing.

## App

`src/lib/website/` (server-only unless marked pure):

- `content.ts` (pure): `SiteContent` types (the contract's shape),
  `toPublicContent(snapshot, meta, photoUrl)`; `photoUrl(path)` from
  `NEXT_PUBLIC_SUPABASE_URL`.
- `limits.ts` (pure): field hints (lengths) and the size labels.
- `server.ts`: `getSiteContent(slug, draftToken)` for the route — workspace by
  slug, `moduleOpen`, 30 s memo for published, sha256 of the token.
- `safe-fetch.ts`: `safeSiteFetch(baseUrl, path, opts)` — https only, same host,
  manual redirects (≤ 3, same host), timeout, byte cap.
- `status.ts` (pure): parse `/site-version.json`; `statusLine(facts, live,
preview)` → one of the six states.
- `hooks.ts`: `callHook(tenantId, kind)` — reads the URL via
  `website_hook_url`, POSTs with a timeout, never logs the URL.
- `photos.ts`: start / finish an upload (signed URL; read back; `imageSize`;
  register). `resize.ts` (browser): file → JPEG blob, long edge ≤ 2400.
- `import.ts` (pure parse of `/content-export.json` into what to copy).

Route: `src/app/api/site/content/route.ts` (GET, OPTIONS; CORS `*`;
`Cache-Control: public, max-age=60, s-maxage=60` published,
`no-store` draft and errors). `src/app/api/website/import-photo/route.ts`: a
signed-in member with the tool fetches one photo from their own live site's host
(through `safeSiteFetch`) for the browser to resize and upload.

Pages under `src/app/w/[slug]/(app)/website/`: `page.tsx` (Pieces),
`about/page.tsx`, `classes/page.tsx`, `history/page.tsx`, `actions.ts` (server
actions), components beside them. Settings: `src/app/w/[slug]/(app)/settings/website/page.tsx`.

## Order of work

1. **Foundation** (one agent): the migration and its DB tests; `website` as a
   tool across the app (modules, plans switch, tools per person, extras, dye,
   rail, home, nav menu, settings nav). Everything else compiles against it.
2. In parallel, once the function names above are fixed (they are):
   - **Server** (one agent): `content.ts`, `server.ts`, `safe-fetch.ts`,
     `status.ts`, `hooks.ts`, the content route and its tests, and the server
     actions for publish, preview, status, history, restore and settings.
   - **Photos and import** (one agent): `photos.ts`, `resize.ts`, `import.ts`,
     the import-photo route, their actions and tests.
   - **Editor UI** (one agent): the pages, `PublishBar`, autosave, pieces list
     with drag and buttons, the forms, history, settings page. Calls the
     actions by the names in "Server actions" below.
3. Review (lead), then an independent reviewer over the whole diff; fix; full
   lint, typecheck, tests, e2e build.

### Server actions (`website/actions.ts`, `"use server"`, each takes `slug` first)

Edits (team with the tool): `saveSiteText(slug, patch)`,
`savePiece(slug, id | null, patch) → {id}`, `duplicatePiece(slug, id) → {id}`,
`deletePiece(slug, id)`, `orderPieces(slug, ids)`,
`saveClassExtra(slug, serviceId, patch)`. Each returns `{ ok: true, revision }`
or `{ error }`.

Publishing: `publishSite(slug) → {version} | {error, published?}` (publishes,
then calls the hook; a hook failure returns `{version, hookFailed: true}`),
`previewSite(slug)`, `siteStatus(slug) → StatusView`, `restoreVersion(slug, version)`.

Photos (`website/photo-actions.ts`): `startPhotoUpload(slug, {type, size})`,
`finishPhotoUpload(slug, path) → {id, url, width, height} | {error}`.

Import (`website/import-actions.ts`): `readSiteExport(slug)`,
`importSite(slug, content)`.

Settings (`settings/website/actions.ts`, owners and admins):
`saveAddresses`, `saveHook(slug, kind, url)`, `makeDraftToken(slug) → {token}`.

## The contract (§3 of the site's DATA_CONTRACT.md)

`GET /api/site/content?workspace=<slug>` — public, `s-maxage=60`, the
published version only:

```jsonc
{
  "found": true, "version": 7, "published_at": "…", "draft": false,
  "site": { "display_name": "…", "tagline": "…", "intro": "…", "bio": "…",
            "about_photo": Photo | null, "instagram_url": "…" | null,
            "contact_email": "…" | null, "cancellation_policy": "…" | null,
            "seo_title": "…" | null, "seo_description": "…" | null },
  "pieces": [ { "id": "uuid", "title": "…", "photo": Photo, "alt": "…" | null,
                "year": 2026 | null, "size": 14 | null,
                "size_label": "tall" | "across" | "wide",
                "materials": "…" | null, "hero": false } ],
  "class_extras": [ { "service": "<slug>", "photo": Photo | null,
                      "summary": "…" | null, "whats_included": "…" | null,
                      "what_to_bring": "…" | null } ]
}
// Photo = { "url": "https://…", "width": 2400, "height": 3200 }
```

`{ "found": false }` for an unknown workspace, the tool off, or never
published. Empty strings are sent as null. With `&draft=<token>`: the same
shape with `"draft": true`, `"draft_revision"`, the unpublished content,
`version` the last published (or 0), `Cache-Control: no-store`; a wrong token
counts as none. Every build writes `/site-version.json`
(`{content_version: 7 | "draft-<rev>", draft, built_at}`): Live once the live
site's `content_version` ≥ the published version; Preview ready once the
preview's draft revision ≥ the one saved when Preview was pressed. Every build
also writes `/content-export.json` (today's content in the §3.1 shape, photos
as full-size URLs on the live site), which "Import from my site" reads once.

## Not built

The site's own code (reading the content, its preview mode, the two JSON files,
its `preview` branch). Pages beyond these sections, a blog, a newsletter.
