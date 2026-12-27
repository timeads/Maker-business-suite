# Website tool: classes sections by class type (contract §4.8)

A page can have several classes sections, and each can show every class or
only some kinds of class (say, printmaking apart from tufting), fed by the
class dates added in Bookings as usual. Built on §4.7
(docs/website-classes-work.md). Every v2 rule holds: writes only through
checked functions, SQL/TypeScript twins over shared cases, plain words.

## Decisions

- **Stored by id.** A classes section keeps `class_type_ids` in its fields,
  as a work section keeps `piece_ids`: null or absent is "All classes" (as
  before), a list is "Only these class types" (`[]` is none). At most 20, each
  once, each one of the workspace's class types (Bookings workshops). A type
  already in the section's list isn't looked for again when the list is
  handed back, so a type deleted since never stops another change.
- **Sent as slugs now.** The answer writes `class_types`: the slugs the types
  have when the content is asked for, published or draft. Both content
  functions carry `class_type_slugs` (every workshop of the workspace, id →
  slug, read each time), so a version published before a rename still comes
  out right. A type deleted since is left out; if none is left the section
  sends `[]` and the site shows its `empty_text`. "All classes" leaves the key
  out, so an answer without §4.8 sections is unchanged byte for byte.
- **Any number a page.** The "one a page" rule of §4.7 goes everywhere: save,
  show-again, copy (the copy gets `classes-2`, …) and publish. Each section
  has its own anchor, refused twice on a page as for every section.
- **The anchor from the heading.** A classes section added to a page that
  already has one starts as `classes-2` (the next free), and while the editor
  is open its link name follows its heading ("Printmaking" → `printmaking`)
  until the person sets the link name, or the header name, by hand. The first
  classes section on a page keeps `classes`, so `/#classes` links keep
  working.
- **What the editor offers.** "Which classes": "All classes" (the default) or
  "Only these class types", with a box per class type on the site's class
  list (active, not sold through the shop, as `public_class_feed`). A type
  picked earlier and since put away or linked to the shop stays ticked and
  can be unticked; a deleted one drops off the list as soon as it changes.
- **Warnings** (`src/lib/website/class-types.ts`, pure):
  - on a section: every type it named was deleted, or none is ticked (it
    then shows "When nothing is on");
  - on the page editor: a class type with coming dates that no shown classes
    section on any page shows. Nothing is said while a shown section shows
    every class, or when the site has no shown classes section at all (it
    then shows no classes by choice).
- **Unchanged.** `/classes` links (Button, menu) go to the `classes` page,
  else the first classes section. Class pages, `class_extras` and "Give
  classes their own page" are as they were.

## Database (`supabase/migrations/20270415000100_website_classes_by_type.sql`)

Replaced in place, changing only the §4.8 parts, grants as before:

- `private.website_section_keys` (classes keeps `class_type_ids`);
- `private.website_section_fields` (the list's rules);
- `public.website_save_section` (no one-a-page rule, on add or show-again);
- `public.website_duplicate_section` (a classes section can be copied);
- `public.website_publish` (no refusal of two classes sections on a page);
- `public.website_published_content` and `public.website_draft_content`
  (each adds `class_type_slugs`).

One new function, `private.website_class_type_slugs(tenant)`, revoked from
everyone. No table, column or client write path is added. It must run before
the app code that reads `class_type_slugs` is released: without it a chosen
list would come out as `[]`.

## App

- **Rules:** `sections.ts` (`class_type_ids`, `MAX_CLASS_TYPES`, the classes
  kind with no page limit and copyable), with new cases in
  `tests/fixtures/website-section-cases.json` run through both twins.
- **The answer:** `content.ts` (`class_types` from `class-types.ts`),
  `contract.ts` (`class_types`: up to 20 non-empty strings, no repeats, null
  or absent; no one-classes-section-a-page issue).
- **Editor:** `loadClassTypes` (`data.ts`), "Which classes" in
  `section-form.tsx`, the anchor and the warning in `page-editor.tsx`. The
  live preview reads the draft answer, so it follows as usual.
- **Tests:** `class-types.test.ts`, `content.test.ts`, `sections.test.ts`,
  `section-spots.test.ts`, `page-actions.test.ts`, and in `tests/db`
  `website-classes-work.test.ts`, `website-pages.test.ts` and the sections
  twin.
