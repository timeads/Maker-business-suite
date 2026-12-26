# Website tool: a Classes page and a Work portfolio (contract §4.7)

Classes and work can each have a page of their own, with a short version on the
home page linking to it. Built on Website v2 (docs/website-v2.md) and the menu
(docs/website-menu.md, PR #23, which this branch starts from). Every v2 rule
holds: tables with `tenant_id`, RLS, the restrictive tool policy and
`tool_write_guard('website')`; writes only through checked functions; every
change bumps `draft_revision`; the snapshot, `_draft` and a restore that
never deletes; SQL/TypeScript twins over shared cases; plain words.

## Decisions

- **The address `classes`.** It is no longer reserved: one page may use it
  (slugs are unique already). `private.website_slug_ok` / `slugOk` drop it from
  the reserved list. Links `/classes`, `/classes#anchor` and the rest follow
  the general rules.
- **One more link form**, for Buttons and menu items alike: `/<page slug>/<category
slug>`, both slugs matching the page slug rule, the page slug not empty, no
  `#` after it. It is added to `private.website_link_ok` and `linkOk`, with new
  cases in both case files. The editor warns, without refusing, when:
  - the page isn't there;
  - the page has no work section with `show_filter`;
  - the category isn't there;
  - the category has no visible pieces.
- **`classes` section.** New fields:
  - `layout`: `"rows"` | `"cards"`, null meaning rows;
  - `limit`: 1–50 or null;
  - `button`: a Button or null.

  It is now at most one a page, not one a site, everywhere: save, order,
  show-again after restore, and the publish checks. Its default anchor is
  still `classes`.

- **`class_extras.photos`.** A jsonb array of `{photo_id, alt}`, 0–12. Photos
  are the workspace's, checked like every photo. Sent as `[{photo: Photo,
alt}]` after `photo`.
- **Work categories.** A new table, `website_piece_categories` (`id`,
  `tenant_id`, `position`, `slug`, `name`, `description`):
  - at most 20;
  - the slug follows the page slug rule, is unique per workspace and is
    refused if reserved;
  - the name is 1–40 code points after trimming;
  - the description is up to 500.

  Pieces gain `category_ids uuid[]`, each one of the workspace's categories.
  Deleting a category takes its id off every piece and clears any work
  section's `category_id` pointing at it, in the same transaction.
  `piece_categories` is sent at the top level in her order.

- **`work` section.** New fields:
  - `category_id`: must be one of hers when set;
  - `limit`: 1–200 or null;
  - `show_filter`: boolean, default false. Refused on the home page and on
    the `classes` page, and at most one work section a site may have it on;
  - `button`.
- **Old answers stay as they were.** The new fields (`piece_categories`,
  pieces' `category_ids`, class extras' `photos`, the new section fields)
  are sent only in schema-2 answers, so a schema-1 answer is unchanged
  byte for byte.
- **`_draft` and restore.** `_draft` gains the categories, each piece's
  `category_ids` and each class extra's `photos`. Restore brings them back by
  id. A category in the current draft but not in the version is kept (a
  category has no hidden state, so it simply stays). Nothing is deleted.
- **The two helpers** are checked functions doing the whole change in one
  transaction, refused in plain words when the address is taken:
  - `website_give_classes_page(tenant)`:
    - makes page `classes`, titled "Classes", with one classes section
      (heading "Coming up", `layout: "cards"`, `limit: null`);
    - sets the home classes section to `limit: 3` with the button "See all
      classes" → `/classes`;
    - points the home hero's button at `/classes`, keeping its label, or
      sets "See upcoming classes" → `/classes` when it has none;
    - in the automatic header, MOVES the header link rather than setting a
      fixed one:
      - the home classes section has a `nav_label`: the new page gets
        `in_nav` true and that `nav_label`, and the section's is cleared;
      - it has none (it wasn't in the header): the page gets `in_nav` false
        and no `nav_label`, and the section's header setting is untouched;
      - there is no home classes section: the page gets `in_nav` true and
        `nav_label` "Classes";
    - while her own menu is on, the page gets `in_nav` false and only menu
      items are re-pointed: those linking `/#<anchor>` or `#<anchor>` go to
      `/classes`, where the anchor is the home section's own, else
      `classes` (only that one anchor, never `classes` as well).
  - `website_give_work_page(tenant)`: the same for `work`:
    - page `work` "Work" with a work section (heading "All work",
      `show_filter: true`);
    - home work section `limit: 6` with "See all work" → `/work`;
    - the header link moved as for classes (no home work section: `in_nav`
      true, `nav_label` "Work");
    - with her own menu, items linking to the home work section's one anchor
      (its own, else `work`) re-pointed to `/work`;
    - the hero is not changed.
  - Each confirm says exactly that: "the next 3 dates" (rows) or "3 classes"
    (cards) on home, and "moves 'X' in the header to the new page" only
    when it does (`give-page-words.ts`).

## Database (`supabase/migrations/20270413000100_website_classes_work.sql`)

- **Tables and columns:**
  - `website_piece_categories` with policies, guard, revision trigger and
    grants as `website_sections`;
  - `website_pieces.category_ids uuid[] not null default '{}'`;
  - `website_class_extras.photos jsonb not null default '[]'`.
- **Checked functions** (team with the tool):
  - `website_save_category(p_tenant_id uuid, p_id uuid, p_category jsonb) returns uuid`
    (keys `slug`, `name`, `description`; a null id adds at the end);
  - `website_delete_category(p_tenant_id uuid, p_id uuid)`;
  - `website_order_categories(p_tenant_id uuid, p_ids uuid[])`;
  - `website_set_piece_categories(p_tenant_id uuid, p_piece_id uuid, p_category_ids uuid[])`;
  - `website_give_classes_page(p_tenant_id uuid) returns uuid` and
    `website_give_work_page(p_tenant_id uuid) returns uuid` (each returns the
    new page's id).
  - `website_save_class_extra` accepts `photos`.
- **Replaced in place, changing only the §4.7 parts.** Keep their other
  behaviour and grants:
  - `private.website_slug_ok` and `private.website_link_ok`;
  - `private.website_section_fields` (the new fields, and the one-a-page
    classes rule);
  - the save, order and show-again checks that count classes sections;
  - `website_publish` (if it re-checks);
  - `private.website_snapshot`, `private.website_draft_copy` and
    `public.website_restore`;
  - the class extra save (`photos`, each photo once);
  - `website_duplicate_piece` (the copy keeps the piece's `category_ids`).
- **Tests:**
  - `tests/db/website-classes-work.test.ts`;
  - new cases in `tests/fixtures/website-section-cases.json` and
    `website-menu-cases.json`;
  - a new `tests/fixtures/website-category-cases.json` run through both
    twins.

## App

- **Rules** (`sections.ts`, `menu.ts`, a new `categories.ts`, all pure and
  tested): the new section fields and their limits, the link form, the
  category rules (`categoryProblem`), and `categoryLinkTarget` for the
  warnings.
- **The answer** (`content.ts`, `contract.ts`): `piece_categories`, pieces'
  `category_ids` (only known ids), class extras' `photos`, and the new section
  fields; the fixture gains a classes page with cards, a work page with the
  filter and categories.
- **Actions:** `category-actions.ts` (`saveCategory`, `deleteCategory`,
  `orderCategories`, `setPieceCategories`, `giveClassesPage`,
  `giveWorkPage`); `saveClassExtra` gains `photos`.
- **Editor:**
  - the Categories card on Pieces (add, rename, change the address, reorder,
    delete with a confirm naming how many pieces are in it), and a category
    picker on each piece;
  - Class extras gets "More photos" (up to 12, each with alt text);
  - the classes and work section forms gain "Layout", "How many to show",
    the category, "Show the categories above the pieces" and a button;
  - the helpers are offered on the Pages screen and on the home classes and
    work section cards, each with a confirm that says what will change;
  - the link pickers (Buttons, menu) offer "A category of your work";
  - the live preview works as usual.

## The contract (§4.7)

### 4.7 A Classes page and a Work portfolio (**site side built; suite side in progress**)

Classes and work can each have a page of their own, with a short version on the home page
linking to it. Everything here adds to §4.1; a response without these fields renders as before.

**Pages.** `classes` stops being reserved for one page: at most one page may have the slug
`classes` (it's served at `/classes`, beside the class pages at `/classes/<slug>`). `work` was
never reserved. The Button link `/classes` goes to that page when it exists, else to the first
classes section, as before.

**`classes` section**: new fields, all optional.

| Field    | Meaning                                                                                                                                                                                                                                                          |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout` | `"rows"` (default: today's list, one row per date) or `"cards"`: one card per class type, with its photos (class extras), name, summary (else description), price and location, and under it every coming date of that type with places left and a link to book. |
| `limit`  | 1–50 or null (null = all). Rows: how many dates. Cards: how many class types (each card still lists all its dates).                                                                                                                                              |
| `button` | Button or null, shown under the list, e.g. `{ "label": "See all classes", "link": "/classes" }`.                                                                                                                                                                 |

The "1 a site" limit becomes **1 a page**. Default anchor stays `classes` on every page.

**`class_extras`** (§3.1): each entry gains `photos`: `[{ "photo": Photo, "alt": "…" | null }]`, 0–12,
after `photo`. Cards show `photo` then `photos` (first one large, the rest small); the class page
shows them as a row of photos under the description. No zoom on any photo.

**Work categories.** A new top-level list, in her order:

```jsonc
"piece_categories": [ { "id": "uuid", "slug": "vases", "name": "Vases", "description": "…" | null } ]
```

At most 20; `slug` matches the page slug rule and is unique; `name` 1–40 characters. Each piece
in `pieces` gains `category_ids`: uuid[] (0 or more, each one of `piece_categories`).

**`work` section**: new fields, all optional.

| Field         | Meaning                                                                                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `category_id` | uuid or null: only pieces in that category. Ignored when `piece_ids` is set.                                                                                                                          |
| `limit`       | 1–200 or null (null = all): how many pieces, after the above.                                                                                                                                         |
| `show_filter` | true/false (default false). Shows the categories as links above the grid ("All", then each category with visible pieces). Only on a page other than home, and only one work section with it per site. |
| `button`      | Button or null, under the grid, e.g. `{ "label": "See all work", "link": "/work" }`.                                                                                                                  |

With `show_filter`, the site also builds `/<page slug>/<category slug>` for every category that has
visible pieces: the same page with that category picked. The filter links are plain links (no
JavaScript), the picked one is marked, and each category page has its own title ("Vases · Work ·
Tiernan Alexander") and the category's description under the heading. Menu and Button links may
point at `/<page slug>/<category slug>` (an addition to the Button link rules), and the suite
warns when the category doesn't exist or has no visible pieces.

**Suite helpers** (editor only; the response is the usual pages and sections):

- "Give classes their own page": makes a page `classes` titled "Classes" with a classes section
  (`layout: "cards"`, `limit: null`), sets the home classes section to `limit: 3` with the button
  "See all classes" → `/classes`, points the home hero's button at `/classes`, and in the
  automatic header (§4.2) moves the Classes link from the home section to the new page.
- "Give your work its own page": the same for `work`, with `show_filter: true` there, and the
  home work section set to `limit: 6` with "See all work" → `/work`.
- Both can be undone by hand (delete the page, clear the limit and button).
- The helpers set the new page's classes / work section `heading` to words that don't
  repeat the page title: "Coming up" on the Classes page, "All work" on the Work page.

**Settled while building the site** (the suite refuses these on save, as the site fails the build):

- `show_filter` is refused on the `classes` page (`/classes/<x>` is a class page).
- A work section's `category_id` must be one of `piece_categories`.
- A category page shows every visible piece in that category (less one in a hero on the page),
  then `limit`; it ignores the section's `piece_ids` and `category_id`. "All" shows the section's
  usual selection.
- Filter links on a section that isn't first on its page end in `#<anchor>`.
- Category page `<title>`: `<category name> · <page title or seo_title>`; description: the
  category's, else the page's.
- Cards with dates at different prices show "From $<lowest>" and each date's price; different
  locations move onto each date.
