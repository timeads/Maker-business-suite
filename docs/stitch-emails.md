# Emails designed by Google Stitch

Google Stitch draws polished web pages from a few words. A workspace can
connect its own Stitch account and have it design marketing emails in the
brand's colors, type and voice. We then turn Stitch's page into an email that
works in inboxes, keeping its look, and the person changes the words, links,
colors and pictures before copying the HTML into their email tool, as with
every other email here. Nothing is sent by us.

## Connecting

Provider `stitch` (`lib/connections/providers/stitch.ts`). In Stitch
(stitch.withgoogle.com): profile picture → Stitch settings → API Keys, make a
key, and paste it on Connections. We check it with one read of the account's
projects and keep it in Vault as the connection's token. Everything later
reads it through `getStitchAccess()` (`lib/stitch/access.ts`). Each
connection gets its own account id (`stitch-<uuid>`), because a key says
nothing about whose it is.

## Asking

Emails → "Design it with Google Stitch" (shown once Stitch is connected).
`request_stitch_design` files the ask (anyone with the Social tool, at most
three waiting and thirty a day per workspace). The prompt Stitch gets is the
person's words plus the brand kit (`lib/stitch/prompt.ts`): name, about,
look, voice, colors, typefaces (with the nearest Google Font to use), words
to avoid, the site. It asks for one 600px-wide centered email column.

## The style it's drawn in

Stitch draws with a "design system" (colors, typefaces, corners and notes),
and follows one far more closely than colors and typefaces written into a
prompt. Each brand has one style (`stitch_styles`, one row per brand):

- **Picked from the Stitch account.** An owner or admin presses "Choose a
  Stitch style" on the Stitch card; `listStitchStyles` reads the account's
  styles (the ones made for the whole account, then each of the 30 most
  recent projects', a few at a time, leaving out our own project) and
  `choose_stitch_style` keeps the pick (`picked_asset`, `picked_project`, a
  label). When Stitch won't list projects for the key ("Precondition check
  failed"), the person pastes the project's link instead
  (`listStitchStylesIn`, `stitchProjectFromLink`: only the id is used,
  nothing pasted is fetched). Stitch also refuses to let another app draw
  in some of a business's projects, so the worker never does: it reads the
  picked style (`readStyleRaw`), keeps only the theme's known, checked
  fields (`copiedStyle`) and makes a copy in OUR project, written down like
  the kit's style (`note_stitch_kit_style`, fingerprint `picked-…`), made
  again only when the style changes. If the style can't be read or copied,
  the brand kit's style is used.
- **Made from the brand kit** (nothing picked). `kitStyle`
  (`lib/stitch/style.ts`, pure) turns the kit into a theme: the main color
  (with `FIDELITY`, so Stitch keeps it), the next two as secondary and
  tertiary, the heading and body typefaces as the nearest of Stitch's own
  (`stitchFont`: the same family where Stitch has it, "Roboto" is Roboto
  Flex, else Newsreader for a serif and DM Sans for a sans), and notes with
  the real typeface names, every named color, look, voice and words to
  avoid. The worker makes it once in our project (`create_design_system`,
  then `update_design_system` as Stitch asks; both asked once) and writes
  it down (`note_stitch_kit_style`, with a fingerprint of the theme); it is
  made again only when the kit changes.

With a style, the prompt leaves colors and typefaces out, as Stitch asks. If
Stitch won't make the kit's style, or refuses a style outright (a clear 400,
so nothing was drawn), the design is drawn once without it, with the colors
and typefaces in words. A lost answer is still never asked again.

## Bringing in a design made on Stitch's site

Where the API won't draw for an account, or a person simply prefers Stitch's
own editor, they can export the screen's code there and bring it in from
Social → Emails ("Made it on Stitch's site?"). No key or connection is
needed. The file is read in the browser (`lib/stitch/export-file.ts`, no
library): one HTML file, or the zip Stitch downloads, whose central directory
is read by hand and each `.html` entry unpacked with the browser's own
`DecompressionStream`; pictures and other files in the zip are left behind
(the page points at Stitch's picture addresses). Pictures carried INSIDE
the page as data addresses (Stitch's export often does this, a megabyte or
more each) can't show in an email and our model takes only https pictures,
so the browser lifts each PNG or JPEG out (`embeddedPictures`: once each,
known by its own first bytes, at most 30), sends it through the ordinary
Assets upload (`startUpload` / `finishUpload`, which checks what arrived and
hands back its public address) and puts that address in its place
(`swapPictures`). They land in Assets named after the page. At most 20 MB a
file and ten pages; a page must be under 800,000 characters once its
pictures are out (`pageTooBig`). Only the pages' text is sent, through
`importStitchDesigns`, to `import_stitch_design` (members with Social; a page
must have `<html>` or `<body>`; the brand must be the workspace's; the same
30-a-day limit as asks), which files a `stitch_designs` row that is already
`ready`. From there it is exactly a drawn design: "Look at it" serves it only
through the sandboxed frame route, the walker measures it and
`keep_stitch_email` keeps it.

## The worker

`drainStitchDesigns` (`lib/stitch/worker.ts`) claims asks
(`claim_stitch_designs`) and runs each detached, at most two at a time,
because Stitch takes minutes. For each:

1. A Stitch project for the workspace (made once, `note_stitch_project`; the
   next design reuses it).
2. The screens already there are noted, then `generate_screen_from_text` is
   called ONCE. It is never retried by itself: it costs the account's daily
   allowance and Stitch may finish even when the answer is lost. After an
   unclear answer the worker looks for a new screen every 30 seconds, ten
   times.
3. If Stitch answers with a question instead of a page, that question is the
   design's problem, shown to the person.
4. The page's HTML (`download_file`, at most 800k characters) is kept as
   TEXT in `stitch_designs.html` through `finish_stitch_design`.

A design left working for forty minutes is marked failed and not tried
again. All Stitch HTTP goes through `lib/stitch/client.ts` (plain fetch to
`https://stitch.googleapis.com/mcp`, JSON-RPC `tools/call`, the key in
`X-Goog-Api-Key`; reads retried, writes never).

Stitch's colors, fonts and sizes for Tailwind sit in an inline script,
written `tailwind.config = {…}` by the API and
`globalThis.tailwind.config = {…}` (after a comment) by the export. The frame
never runs that script: `tailwindConfigIn` reads the settings object as plain
data (`readLiteral`: objects, arrays, strings, numbers, true, false, null;
anything else refuses the lot) and writes it back as JSON in a script of our
own. Every other script is taken out.

## Turning the page into an email

Stitch's page is never sent, and never shown on our own pages. It is served
only by `/api/emails/stitch/[id]/frame` (read as the member) into a frame
with its own sandbox and policy (`lib/stitch/frame.ts`): no cookies or
storage, no requests but Tailwind's CDN, Google's fonts and https pictures,
and only scripts with that response's nonce. Every script but Tailwind and
its settings, every event handler, `javascript:` link, form and frame is
taken out, and our walker (`lib/stitch/walker.ts`) is added.

The walker measures the drawn page in the person's browser: every visible
element's box, colors, type, padding and borders, every line of words. It
posts that tree to the page, where `convertMeasuredPage`
(`lib/stitch/convert.ts`, pure, tested against a measured fixture) finds the
email column, scales it to 600, and cuts it into rows and columns by their
positions. The result is our own model (`lib/design/fixed-email.ts`): boxes,
styled runs of words, pictures and links, checked by Zod on every save.
`renderFixedEmail` turns it into table HTML with inline styles, every word
escaped, links and pictures only on https, and a rule at 620px that stacks
wide rows on phones.

What doesn't come across: Stitch's icons (an icon font inboxes can't show)
and pictures drawn in CSS. The page says how many were left out. Stitch's
photos are its own stand-ins: swap them for yours. Gmail ignores the
picture crop, so a photo shows whole.

## Keeping and editing

"Keep this email" (`keep_stitch_email`, once per design; a second press
finds the first) makes an email with `emails.fixed` set and `doc` empty.
Opening it shows `FixedEditor`: click anything in the preview to change its
words, link (with the unsubscribe options), button or text color, size,
picture (from Assets or an https address) or background, or take it out.
Saves go through `save_fixed_email`; copies keep the model.

## Opening it in the full editor

"Open in the full editor" on a kept Stitch email (`openInFullEditor`, saved
changes only) makes a NEW builder email from it and opens it; the Stitch email
stays as it is. `docFromFixed` (`src/lib/stitch/to-builder.ts`, pure, no
model) rebuilds the kept model from the builder's own blocks on a new email of
the brand (its logo, typefaces and footer details): a band with its own color,
picture or border becomes a section, plain bands run together; things side
by side become a row of up to three columns at the design's own widths
(`RowStyles.widths`, empty space between two given to the one before it, at
the ends left empty on the side it was), lined up as they were (`valign`) with
the same gap between them; a plain row inside one (a logo beside a name) takes
its places in it while that leaves three or fewer; words and buttons get a
little extra room, since the safe typefaces run wider; a row of short links a
line of links on the side it sat. A card (its own color, or a border all
round) becomes a row drawn as a card (color, border, corners, room inside, and
the space above it as the row's margin, so no spacer); a small colored box
beside words (a date tile) a column with its own color box (`ColumnStyles`),
kept side by side on a phone. Words become headings (by size) or paragraphs,
rounded colored words a pill, a link box a button (filled, or outlined with
`outline`, its fill the color behind it), pictures images as wide as they
were. Colors, sizes, alignment and the space between things are kept on the
blocks; the email's own type, link and button settings come from the design's
most-used words, biggest headline and first filled button. What the builder
can't hold gives way: a web typeface becomes the nearest safe one (`fontOf`),
one-sided borders and color on part of a line are dropped, and a card that
holds things side by side further in keeps its color on its blocks instead.
From there it is an ordinary builder email,
so "Save as a template" and "Save as a look for Write with Claude" work on it.

## Tests

`src/lib/stitch/client.test.ts` (client, connection, frame),
`src/lib/stitch/convert.test.ts` (converter, model, HTML),
`src/lib/stitch/to-builder.test.ts` (into the builder's blocks),
`src/lib/design/email-doc-rows.test.ts` (rows with a look of their own) and
`tests/db/stitch-designs.test.ts` (workspaces, limits, the worker's side,
keeping and saving, per-person tools).
