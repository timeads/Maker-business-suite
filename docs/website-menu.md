# Website tool: the header menu she arranges herself

Contract: §4.6 of `docs/DATA_CONTRACT.md` in the site's repo (copied below).
Website v2 (docs/website-v2.md) is what this builds on; its rules for tables,
checked functions, the SQL/TypeScript twins, `_draft` and restore all hold.

## Decisions

- **Draft data.** A table `website_menu_items` and a switch
  `website_text.own_menu boolean not null default false`, both draft content.
  Every change bumps `draft_revision`; both go into the snapshot and `_draft`.
- **Item columns.** `id`, `tenant_id`, `parent_id` (null for a top-level item,
  else a top-level item of the same tenant: a same-tenant composite FK, cascade
  on delete), `position`, `label`, `link` (null allowed), `hidden`, timestamps.
- **Refused on save** (plain words, 22023):
  - a submenu item under a submenu item (only two levels);
  - a label over 30 characters;
  - a link failing the Button link rule (`private.website_link_ok` / `linkOk`);
  - a null link on a submenu item;
  - more than 8 top-level items, 10 under one item or 40 in all, when an
    item is added or moved to another level.

  The counts include hidden items, so a published menu can never pass the
  limits. Only an add or a move is held to them
  (`private.website_menu_counts_ok` / `countsProblem`): a restore can leave
  more items than the limits (the extra ones hidden), and a rename, a link
  change or hiding never fails on counts. Showing a hidden item again is held
  to the limits over the shown items only (`private.website_menu_shown_ok` /
  `shownCountsProblem`). The editor explains a menu over the limits: "You
  have more items than a menu can show (8 along the top, 10 under one, 40 in
  all, hidden ones counted). Delete some hidden ones to add more." The
  refusals' words are the same on both sides (`MENU_WORDS`).

- **Allowed in the draft, left out of both answers.** An empty label, a
  top-level item with no link and no shown, finished child, a hidden item,
  and the children of a hidden or left-out parent. The editor marks these
  "Not finished: it won't show on your site or in the preview until it has …"
  or "Hidden", as sections are.
- **When the answer has a `menu`.** Only in a schema-2 answer (the workspace
  has pages: the menu's links point at them), only when `own_menu` is on AND
  at least one item survives, within the limits (the first in order kept).
  Website → Menu with no pages says the menu needs pages first and links to
  Website → Pages. Otherwise there is no `menu` key at all, which the
  contract reads as the automatic header. With a menu, `in_nav` and
  `nav_label` keep being sent as today; the site ignores them for the header.
- **"Arrange it myself".** `website_start_menu(tenant)` copies today's
  automatic header (§4.2) into items, once, only when there are no items yet:
  - home sections with a `nav_label`, in page order, linking to
    `/#<effective anchor>`;
  - then other pages with `in_nav`, linking to `/<slug>`.

  It then sets `own_menu` on. When items already exist it only switches the
  menu on, so earlier items come back.

- **"Go back to the automatic header"** sets `own_menu` off and keeps the items.
- **Restore.**
  - With `_draft` in the version: items and the switch come back exactly, by id.
  - Items in the current draft but not in the version are kept, hidden.
  - A version without menu data (any version published before this change)
    switches `own_menu` off and keeps every item, hidden.
  - Nothing is deleted.
- **Header options elsewhere.** While `own_menu` is on, the Pages list, the
  page settings and the section cards replace "Show in the header", "In the
  header" and "Words in the header" with one line: "Your header uses your own
  menu. Change it in Website → Menu." (with a link). "Show in the header" on
  "Add a page" now starts unticked.

## Database (`supabase/migrations/20270412000100_website_menu.sql`)

- **Table.** `website_menu_items` as above:
  - RLS;
  - the members' select policy;
  - the RESTRICTIVE tool policy (`private.tool_tenant_ids(array['website'])`);
  - `tool_write_guard('website')`;
  - the `website_draft_revision` trigger;
  - default grants revoked and select granted, like `website_sections`.
- **Column.** `website_text.own_menu`.
- **The SQL rule.** `private.website_menu_item_ok(p_parent_is_top boolean,
p_label text, p_link text) returns text`: null when fine, else the refusal's
  words. Its TS twin is `menuItemProblem` in `src/lib/website/menu.ts`.
  `private.website_menu_counts_ok(p_tenant uuid)` checks the limits after a
  change, under the site row's lock.
- **Checked functions.** Team with the tool:
  - `website_start_menu(p_tenant_id uuid) returns void`;
  - `website_set_own_menu(p_tenant_id uuid, p_on boolean) returns void`;
  - `website_save_menu_item(p_tenant_id uuid, p_id uuid, p_item jsonb) returns uuid`.
    A null id adds at the end of its level. `p_item` keys are `parent_id`,
    `label`, `link`, `hidden`, and only the keys given change. A move between
    levels goes through `parent_id`: to null it becomes top-level at the end,
    to an item it goes last under that item. It refuses to make an item with
    children into a child.
  - `website_delete_menu_item(p_tenant_id uuid, p_id uuid) returns void`.
    Its children go with it, but the editor asks first.
  - `website_order_menu(p_tenant_id uuid, p_parent_id uuid, p_ids uuid[]) returns void`.
    It must be exactly the items at that level.
- **Snapshot.** `private.website_snapshot` adds `menu`, as the decisions say:
  - items `{id, label, link, children: [...]}` for top-level items;
  - submenu items `{id, label, link}`.

  `private.website_draft_copy` adds `menu_items` (every row, hidden ones
  included) and `own_menu`. `website_restore` follows the decisions.
  `website_status` is unchanged.

- **Tests.**
  - `tests/db/website-menu.test.ts`: RLS and other workspaces, a member without
    the tool, every refusal, the counts, start-from-automatic, switch on and
    off keeping items, revision bumps, the snapshot shape and what's left out,
    restore both ways.
  - Cases appended to a new `tests/fixtures/website-menu-cases.json`, run
    through both twins by `tests/db/website-menu-twin.test.ts`, words
    included; and `tests/fixtures/website-menu-answer-cases.json` (stored rows
    and the switch, with the `menu` expected), run through
    `private.website_menu_json` (via the snapshot) and `publicMenu`.

## App

- **Rules.** `src/lib/website/menu.ts` (pure):
  - `MENU_LIMITS` and `menuItemProblem(parentIsTop, label, link)`;
  - `menuItemFinished` and `publicMenu(items)` (what the answer carries);
  - `automaticMenu(pages)` (the TS twin of `website_start_menu`'s copy);
  - `menuLinkTarget` (reusing `linkTarget`).

  Tested.

- **Answer and contract.**
  - `src/lib/website/content.ts` adds `menu` (empty labels become nothing, so
    nothing invalid gets through).
  - `contract.ts` gets a strict schema for it.
  - The fixture `tests/fixtures/site-content-schema2.json` gains a menu with
    one submenu and a null-link parent.
- **Actions.** `website/menu-actions.ts`: `startMenu`, `setOwnMenu`,
  `saveMenuItem`, `deleteMenuItem`, `orderMenu`.
- **Loader.** `loadMenu` in `data.ts`.
- **Screen.** `website/menu/page.tsx` with `menu-editor.tsx`, laid out like the
  page editor, with `<LivePreview>`.
- **Menu row.** Pages, Menu, Pieces, Site-wide, Class extras, History.

## The contract (§4.6)

An optional `menu` in the response (published and draft) replaces the automatic header of
§4.2. `null` or absent means the automatic header, as today.

```jsonc
"menu": [
  { "id": "uuid", "label": "Classes", "link": "/#classes", "children": [] },
  { "id": "uuid", "label": "About",   "link": null,        // a heading that only opens its submenu
    "children": [
      { "id": "uuid", "label": "Her story", "link": "/#about" },
      { "id": "uuid", "label": "Press",     "link": "/press" }
    ] },
  { "id": "uuid", "label": "Shop", "link": "https://…", "children": [] }
]
```

Rules (the suite refuses anything else on save, and the site's build fails on it):

- **Levels:** two only, top-level items and their submenu items. A submenu item has no `children`.
- **`label`:** 1–30 characters, plain text.
- **`id`:** the item's uuid, unique in the menu.
- **`link`:** the Button link rules (§4.1). It may be `null` only on a top-level item with at
  least one submenu item. Such an item opens its submenu and goes nowhere itself.
- **Limits:** at most 8 top-level items, 10 submenu items under one item and 40 items in all.
  An empty array is the same as `null`.
- **Order:** the array order, top to bottom and left to right.
- **Hidden or unfinished items** don't exist: the suite leaves them out of both answers, as
  with sections.
- **With a `menu`,** page `in_nav` and section `nav_label` no longer drive the header. They
  still give sections their default anchors.
