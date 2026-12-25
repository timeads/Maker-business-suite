# Website tool v2: pages, sections and live preview

The Website tool (docs/website-tool.md, PR #8) gave a maker their pieces and a
fixed list of text fields. v2 lets them edit every heading and block of words,
add pages (Press, FAQ, Studio…), add, reorder, hide and remove sections, and see
their real site update beside the fields as they save. The contract is §4 of
`docs/DATA_CONTRACT.md` in the site's repo, copied below under "The contract
(§4)". §3 (docs/website-tool.md) still holds; schema 2 only adds to it.

Nothing here is about one business. Section kinds, their words and limits are
the contract's; the site styles every block from its own design.

## Decisions

- **Two new tables**, `website_pages` and `website_sections`, like the other
  `website_*` tables: `tenant_id`, RLS, a RESTRICTIVE tool policy,
  `tool_write_guard('website')`, select only for clients, every write a checked
  function, every change bumping `draft_revision`. A section's kind-specific
  fields are one `jsonb` column (`fields`), checked by ONE rule per kind with a
  TypeScript twin (`src/lib/website/sections.ts`), held equal by
  `tests/db/website-sections-twin.test.ts` over a shared list of cases
  (`tests/fixtures/website-section-cases.json`).
- **Photos in sections** are `website_photos` ids inside `fields`
  (`photo_id`, gallery `photos[].photo_id`), checked to be the workspace's on
  save and turned into `{path,width,height}` by the snapshot, exactly like pieces.
  A hero's `piece_id` and a work section's `piece_ids` are checked to be the
  workspace's pieces when they change.
- **Blank** is what JavaScript's `trim()` takes off (spaces, tabs, line
  breaks, no-break and the other Unicode spaces, the byte-order mark), in SQL
  as in TypeScript (`private.website_trim` / `website_has_text`).
- **Changing a section** checks only the fields that changed: a field handed
  back exactly as kept isn't checked again (`website_section_fields(…,
p_old)`, `validateSectionChange`), so an about section made from a v1 bio
  longer than its cap keeps it whole, says "These words are over 5,000
  characters. Shorten them to change this section." and its other fields
  still save.
- **What is refused on save** (plain words, 22023): bad or reserved slugs, a
  second home, deleting home, a Button link outside the contract's forms, an
  anchor that breaks its pattern or repeats on its page (counting the kinds'
  default anchors: two `work` sections with no anchor collide), more than 20
  pages or 30 sections a page, a second hero on a page or a hero not first, a
  second `classes` or `newsletter` on the site, more than 24 gallery photos or
  30 questions, unknown fields, and text over its cap.
- **Required fields** (text `body`, text_photo `body` + `photo`, gallery
  `photos` (1+), quote `text`, faq `items` (1+, each both), button `button`)
  may be empty in the DRAFT, so a section can be added and then filled in.
  Such an unfinished section is left out of the draft answer (so the preview
  server never receives anything §4.1 forbids) and the editor marks it
  "Not finished: it won't show until …". **Publish refuses** while any visible
  section is unfinished, naming it. So every published snapshot validates.
  (Raised with the site session: the brief's "refuse to save missing required
  fields" is read as "refuse to publish them".)
- **Moving to schema 2** (§4.4): `website_ensure_pages(tenant)` makes the home
  page from today's content the first time the editor opens v2 (no pages yet;
  called from the browser once Pages has drawn, never during a server render):
  hero (`body` = `intro`, `piece_id` null, `button` = `{label: "See upcoming
classes", link: "/#classes"}`), classes, work, about (`body` = `bio`, `photo`
  = `about_photo`), newsletter, with `nav_label`s Classes, Work, About,
  Newsletter in that page order (the header follows page order; the site
  session accepted "Classes, Work, About, Newsletter"). Home's title is the
  site's display name. That bumps the draft (the bar then says "Unpublished
  changes"; publishing switches the live site to schema 2 with the same look).
  Its TS twin `defaultHomePage(text)` (pure, tested) is the same rule.
- **`site.intro`, `site.bio`, `site.about_photo`** keep being sent: from the
  home page's first hero `body` / first about section's `body` and photo when
  the snapshot has pages, else from `website_text` as in v1.
- A snapshot with no pages is a schema-1 answer (no `schema`, no `pages`),
  exactly as v1. Published versions from v1 stay schema 1 until the next
  publish.
- `website_text` gains `footer_note` (≤ 200) and `labels jsonb` (only the §4.3
  keys, each ≤ 300; null or missing = the site's default). The answer always
  sends every §4.3 key, null where unset.
- **Restore never loses what a person made** (v1's promise: missing pieces are
  kept hidden). `website_publish` keeps the whole draft beside each new
  version under the private key `_draft`: every page and section, hidden and
  unfinished ones included, every column as stored (fields with photo ids,
  positions). `website_published_content` drops every top-level key starting
  with `_` from what it serves, and `content.ts` ignores them too.
  `website_restore`:
  - with `_draft`: pages and sections come back exactly from it, by id (a
    page or section deleted since comes back);
  - a schema-2 version from before `_draft`: what it carries (its pages and
    their shown sections) comes back, by id;
  - either way NOTHING is deleted: a page the version didn't have stays, out
    of the menu (`in_nav` false), after the version's pages, on its own
    address or the first free one like it (`press-2`; home's own becomes
    `home`); a section it didn't have stays, hidden, at the end of its page,
    with a link name of its own if the version's sections now use its one
    (`work-2`). A second opening section kept hidden can't be shown while the
    other one shows (and goes back to the top when it is), nor a second
    classes or newsletter section; a hidden opening section may sit anywhere;
  - a schema-1 version (no pages) where there are pages: every page and
    section stays; its intro goes into home's first opening section, its bio
    and about photo into home's first about section (where those exist), and
    its text, pieces and class extras as v1.
    Publish refuses more than 20 pages (a restore can keep one past them).
- **Preview**: the bar's Preview just opens the preview address (at the page
  being edited) in a new tab. If the preview address is a live preview server
  (its `/site-version.json` already reports the current draft revision), no
  hook is called. Otherwise the preview hook still runs as in v1. With nothing
  unpublished the bar says "All changes published" and still offers "Open
  preview".
- **Live preview pane**: an iframe of the preview address at the page being
  edited, beside the editor on desktop (resizable, can be hidden), a
  "Preview" tab on phones, a phone / desktop width toggle. After each saved
  change it posts `{type: "site-preview:reload"}`; opening a section card posts
  `{type: "site-preview:show", section}`; a `site-preview:select` message is
  taken only from the preview address's exact origin and opens that section
  (switching page if needed). If the frame can't load, one line says so with
  "Try again"; editing is never blocked. All messages go to the preview origin
  only, never `*`.

## Database (`supabase/migrations/20270410000100_website_pages.sql`)

- `website_pages`: `id`, `tenant_id`, `position int`, `slug text` ('' = home),
  `title`, `in_nav bool default true`, `nav_label`, `seo_title`,
  `seo_description`, timestamps. Unique `(tenant_id, slug)`; one home per
  tenant (unique partial index); home ignores `in_nav`.
- `website_sections`: `id`, `tenant_id`, `page_id` (same-tenant composite FK,
  cascade), `position int`, `type` (the 11 kinds), `theme` (indigo / marigold /
  bone / null), `anchor`, `nav_label`, `hidden bool default false`,
  `fields jsonb not null default '{}'`, timestamps.
- `website_text`: `footer_note text not null default ''`,
  `labels jsonb not null default '{}'`.
- `private.website_section_fields(p_tenant uuid, p_type text, p_fields jsonb,
p_old jsonb default null) returns jsonb`: the ONE SQL rule per kind (known
  keys only, caps, link rule, photo and piece ids the workspace's, counts),
  returning the normalised fields; with `p_old`, fields unchanged from it
  aren't checked again.
  `private.website_section_finished(p_type text, p_fields jsonb) returns boolean`.
  `private.website_link_ok(text) returns boolean`,
  `private.website_slug_ok(text) returns boolean` (pattern and not reserved).
- Checked functions (team with the tool, as v1's):
  `website_ensure_pages(p_tenant_id uuid) returns uuid` (home's id; makes the
  §4.4 page once), `website_save_page(p_tenant_id, p_id uuid, p_page jsonb)
returns uuid` (null id adds at the end; slug made by the app),
  `website_delete_page(p_tenant_id, p_id)` (never home),
  `website_order_pages(p_tenant_id, p_ids uuid[])` (home stays first),
  `website_save_section(p_tenant_id, p_id uuid, p_page_id uuid, p_after uuid,
p_section jsonb) returns uuid` (null id adds below `p_after`, or at the top
  when `p_after` is null; `p_section` = `{type, theme, anchor, nav_label,
hidden, fields}`, only keys given change on an existing section; type can't
  change), `website_duplicate_section(p_tenant_id, p_id) returns uuid` (just
  below; nav_label cleared, anchor the first free `<kind's>-<n>` where the
  kind's own is taken (the app reads it back); refused for hero / classes /
  newsletter), `website_delete_section(p_tenant_id, p_id)`,
  `website_order_sections(p_tenant_id, p_page_id, p_ids uuid[])` (a shown
  hero stays first). `website_save_text` accepts `footer_note` and `labels`.
  A `nav_label` on a section of a page other than home is refused ("Only
  sections on your home page can have a name in the menu"), in the action too
  (`navLabelAllowed`).
- `private.website_snapshot` adds `schema: 2`, `pages` (pages in header order,
  home first; each with VISIBLE, FINISHED sections in order, photos resolved,
  `fields` spread into the section object) when the workspace has pages, plus
  `site.footer_note`, `labels`, and the copied `intro` / `bio` /
  `about_photo`. `website_publish` additionally refuses an unfinished visible
  section ("The text section on Press needs its words before you publish").
  `website_restore` as above. `website_status` adds `has_pages`. The answer
  sends home with `in_nav: false` (home is never listed) and `nav_label: null`
  on every section of other pages; `content.ts` does the same and
  `contract.ts` holds both.
- Tests: `tests/db/website-pages.test.ts` (RLS and cross-tenant for both
  tables and every function, member without the tool, every save refusal,
  ensure from v1 content, revision bumps, publish refusing unfinished, the
  snapshot's schema-2 shape, restore both ways) and the twin test.

## App

- **One link rule, the site's.** The site checks a Button's link with
  `isValidLink` (an https link must parse with WHATWG `new URL()`, protocol
  `https:`, a host). `private.website_https_ok` (also behind
  `website_link_ok` and v1's `website_url`, the Instagram link), `SITE_LINK`
  in `limits.ts` and `linkOk` in `sections.ts` agree exactly, held by the link
  cases in the shared case file: `https://` and `mailto:` in small letters
  only; no whitespace of any kind (Unicode spaces too); a port 1–65535; a host
  of labels of letters, digits and dashes, none empty and none `xn--` (punycode
  can't be checked in SQL); a last label of digits (or `0x` hex) only as a
  whole dotted IPv4 address (four parts 0–255, no leading zeros); no IPv6
  (refused on purpose: no brackets); no name or password. A mailto is
  `name@host.tld` with no `?` or blank inside it, then optionally `?…`. In
  TypeScript `httpsLinkOk` also asks `new URL()`; a test holds that the rule
  alone never takes what the parser refuses.
- `src/lib/website/sections.ts` (pure): kinds, defaults (theme, anchor, words),
  limits, Zod schema per kind, `validateSection`, `sectionFinished`,
  `linkOk`, `slugOk`, `slugFrom(title)`, `anchorFrom(label)`,
  `LABEL_KEYS` + defaults, `defaultHomePage(text, heroPieceId)`,
  `linkTarget(link, pages)` (for the editor's "that page or section isn't
  there" warning). Tested.
- `src/lib/website/content.ts`: schema 2 output; `src/lib/website/contract.ts`:
  a Zod schema of the contract's answer, used by the tests to check every
  answer; `tests/fixtures/site-content-schema2.json`: a full schema-2 answer
  the site's repo can reuse, checked against `contract.ts`.
- Actions (`website/page-actions.ts`): `ensurePages`, `savePage`,
  `deletePage`, `orderPages`, `saveSection`, `duplicateSection`,
  `deleteSection`, `orderSections`; `saveSiteText` takes `footer_note` and
  `labels`. Each returns `{ok, revision}` (+ `id`) or `{error}`.
- Pages: `website/pages` (list, header order), `website/pages/[id]` (the page
  editor with the live preview pane), `website/about` becomes "Site-wide"
  (name, tagline, Instagram, email, cancellation policy, search title and
  description, footer note, "Words on class pages"); intro, bio and about photo
  move into the home page's hero and about sections once pages exist.
  Menu: Pages, Pieces, Site-wide, Class extras, History.
- `src/lib/website/preview-bus.ts` (browser): one small event bus: autosave
  emits `saved`, cards emit `show`, the pane emits `select`.
- `website/live-preview.tsx`: the pane. Settings → Website: the preview
  address's help explains the live preview server and `FRAME_ANCESTORS`.

## End-to-end test

`tests/e2e/website-editor.spec.ts` adds a page with a text-and-photo section
(uploading `tests/e2e/fixtures/rug.jpg`), adds a quote, moves it up, publishes
and checks the order after a reload, then deletes the page, all through the
real editor by roles and labels. CI and this repo's default `pnpm test:e2e`
have no Supabase, so it skips itself unless a signed-in test workspace is
given:

```sh
E2E_SUPABASE_URL=https://<test-project>.supabase.co \
E2E_SUPABASE_PUBLISHABLE_KEY=<its publishable key> \
SUPABASE_SECRET_KEY=<its secret key> \
E2E_EMAIL=<test user> E2E_PASSWORD=<their password> \
E2E_WORKSPACE=<slug of a workspace they own> \
pnpm exec playwright test tests/e2e/website-editor.spec.ts
```

The app's sign-in is magic link or Google only, so the test signs in with
Supabase's password sign-in (make the user with a password in the dashboard)
and hands the session cookies to the browser. `playwright.config.ts` points
the app at the same project when `E2E_SUPABASE_URL` is set. The workspace
needs Website on its plan, its site named, and nothing unfinished showing, so
the publish can go. Use a test project, never production.

## Order of work

1. In parallel, against the names above:
   - **Data** (one agent): the migration, `tests/db/website-pages.test.ts`,
     the case file and the twin test.
   - **Rules and endpoint** (one agent): `sections.ts`, `content.ts`,
     `contract.ts`, the fixture, route tests, `page-actions.ts`, status and
     preview detection.
   - **Editor** (one agent): pages list, page editor, section picker and
     forms, Site-wide, menu, publish bar's "Open preview".
   - **Live preview** (one agent): the pane, the bus, the message protocol.
2. Lead review, an independent reviewer, fixes, full CI, PR.

## The contract (§4)

Schema 2 adds to §3, it removes nothing: a response without `pages` is schema
1 and the site lays the home page out as before (§4.4).

### 4.1 Response additions (`/api/site/content`, published and draft)

```jsonc
{
  "found": true, "version": 9, "draft": false,
  "schema": 2,
  "site": {   // §3.1 fields stay; intro, bio, about_photo still sent (copied from
              // the home page's first hero / about section) for older builds
    "display_name": "…", "tagline": "…" | null, "instagram_url": "…" | null,
    "contact_email": "…" | null, "cancellation_policy": "…" | null,
    "seo_title": "…" | null, "seo_description": "…" | null,
    "footer_note": "…" | null
  },
  "labels": { … },     // §4.3; every key optional, null = the site's default
  "pieces": [ … ],     // as §3.1
  "class_extras": [ … ],
  "pages": [ Page, … ] // exactly one has "slug": ""
}
```

Page: `{ id, slug ("" = home, exactly one, always first; else
^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$ and not reserved: classes, api, assets,
_astro, admin, 404, robots, sitemap, site-version, content-export, preview),
title (required), in_nav, nav_label | null, seo_title | null,
seo_description | null, sections (visible only, page order) }`. At most 20
pages and 30 sections a page. Pages in header order.

Section: `{ id, type, theme: "indigo" | "marigold" | "bone" | null, anchor:
^[a-z][a-z0-9-]{0,39}$ | null (unique on its page), nav_label | null (home
only), …type fields }`. Plain text only; empty strings sent as null.

| type       | fields (nullable unless marked)                                                                          | default theme · anchor | at most              |
| ---------- | -------------------------------------------------------------------------------------------------------- | ---------------------- | -------------------- |
| hero       | heading, body, button Button, piece_id, photo Photo + alt + caption                                      | indigo · —             | 1 a page, first only |
| classes    | heading ("Upcoming classes"), empty_text                                                                 | marigold · classes     | 1 a site             |
| work       | heading ("Work"), piece_ids uuid[] (null = every visible piece less a hero's), show_count (default true) | bone · work            | —                    |
| about      | heading ("About"), body, photo Photo + alt                                                               | indigo · about         | —                    |
| newsletter | heading, body, button_label ("Sign up")                                                                  | indigo · news          | 1 a site             |
| text       | heading, body (required)                                                                                 | bone · —               | —                    |
| text_photo | heading, body (required), photo (required) + alt, photo_side left/right (default right), button          | bone · —               | —                    |
| gallery    | heading, photos (required, 1–24): [{photo, alt, caption}]                                                | bone · —               | —                    |
| quote      | text (required), attribution                                                                             | marigold · —           | —                    |
| faq        | heading ("Questions"), items (required, 1–30): [{question, answer}] (both required)                      | bone · faq             | —                    |
| button     | heading, body, button (required)                                                                         | marigold · —           | —                    |

Button = `{label, link}`, both required; link is `https://…`, `mailto:…`, `/`
or `/<page slug>`, `#<anchor>` or `/<page slug>#<anchor>` (`/#<anchor>` for
home), or `/classes`. `/classes` goes to wherever the classes section is. A
hero `button: null` means no button. A link to a page or anchor that doesn't
exist is only a broken link (the editor warns). Unknown section types or
`schema` values fail the build; unknown label keys are ignored; `nav_label` is
ignored on pages other than home.

4.2 Header: home sections with a `nav_label`, in page order (`/#<anchor>`),
then other pages with `in_nav` (`/<slug>`).

4.3 labels (default): class_eyebrow (Class), class_about_heading (About the
class), class_included_heading (What’s included), class_bring_heading (What to
bring), class_policy_heading (Cancellation policy), book_button (Book a seat),
waitlist_button (Join the waitlist), waitlist_note (This class is full. Join the
waitlist and you’ll get an email if a seat opens up.), sold_out (Sold out),
eventbrite_note (Also listed on Eventbrite), not_found_text (That page doesn’t
exist, or the class has already happened.).

4.5 Live preview: the site run with `LIVE_PREVIEW=true` renders every page from
the draft on request, sends `frame-ancestors <suite origin>`, `noindex`,
`no-store`; its `/site-version.json` answers with the draft it just read. The
suite shows it in an iframe and posts `{type: "site-preview:reload"}` after each
saved change. Each section carries `data-section-id`; a click posts
`{type: "site-preview:select", section, page}` to the parent; the editor can post
`{type: "site-preview:show", section}`. Messages from any other origin are
ignored. Publish is unchanged.

## Live preview: how it talks to the site

As built (`src/lib/website/preview-messages.ts`, `preview-bus.ts`,
`website/live-preview.tsx`):

- **Which address is framed.** `previewOrigin(previewUrl)` keeps only the
  preview address's origin, and only for `https:` with no user name or
  password; outside production `http://localhost:<port>` and
  `http://127.0.0.1:<port>` are allowed too. Anything else (http, `javascript:`,
  `data:`, no scheme) is "can't be used". `framePath` is that origin plus `/`
  for home or `/<slug>` for a page whose slug matches the contract's pattern;
  nothing else of the typed address (path, query, hash) is ever framed, and a
  page path that isn't a slug frames home. The pane also refuses an address on
  the app's own origin, since a same-origin frame with scripts could reach
  into the app.
- **The frame.** `title="Preview of your site"`,
  `sandbox="allow-scripts allow-same-origin allow-popups allow-forms"` (the
  site needs its own scripts and storage; it is another origin, so it can't
  touch the app; no top navigation), `referrerPolicy="no-referrer"`,
  `loading="lazy"`. Phone is a 390px frame in the middle; Desktop lays the site
  out at 1100px and scales it down to fit when the pane is narrower.
- **Suite → site**, always `contentWindow.postMessage(message, <preview
origin>)`, never `"*"` (if the frame has gone to another origin the browser
  drops it):
  - `{type: "site-preview:reload"}`: 300 ms after the last `saved` on
    `previewBus` (autosave emits it once a change is stored), only once the
    frame has loaded.
  - `{type: "site-preview:show", section: <uuid, lowercased>}`: when a section
    card emits `show`; held until the frame loads if it hasn't yet. A value that
    isn't a uuid is never sent.
- **Site → suite**: `{type: "site-preview:select", section: <uuid>, page: ""
| <slug>}` is taken only when `event.source` is our frame's own window, the
  origin is exactly the preview origin, and the data is exactly that shape (a
  plain object with those three keys and nothing else). It is passed on as
  `previewBus.emit("select", {section, page})`; the editor opens the card,
  switching page if needed. Everything else is ignored silently.
- **Can't load.** If the frame hasn't fired `load` 12 s after it came on screen
  (the clock waits while a lazy frame is out of sight), one line says "We
  couldn't show your site here. It may not allow being shown in this app, or it
  may be down." with "Try again", which mounts a fresh frame; so does the
  toolbar's Reload. A site that refuses framing (`frame-ancestors` without the
  suite's origin) usually still fires `load` with the browser's error page,
  which the suite can't see across origins: the person sees the browser's
  refusal in the pane and "Open in a new tab" still works. Editing is never
  held up either way.
- **No address.** Owners and admins get a line linking to Settings → Website;
  everyone else is told an owner or admin can add it.
- **Our own headers.** Workspace pages send no `Content-Security-Policy`
  (only the public help centre does, with `frame-ancestors 'none'`, which
  limits who frames the help centre, not what it frames), so nothing in
  `next.config.ts` or `src/proxy.ts` stops the editor framing the preview
  origin. If a CSP is ever added to workspace pages, its `frame-src` must allow
  the workspace's preview origin.
