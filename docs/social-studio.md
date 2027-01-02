# The studio (Social → Studio)

The video sources' pages (docs/social-autopilot.md), live under one roof: a
person plays, records, and sends a recording to Assets. It is there only for a
workspace that has switched on one of the apps in it (Settings → Social &
emails → Videos from apps).

- **Files.** The studio has a repository of its own, `timeads/unwell-studio`, and
  is changed there. `render/studio` is a copy: `node render/studio-sync.mjs
<that repository>` brings the current one over and writes which version it is
  in `studio.json`. Nothing in `render/studio` is edited here, or the next copy
  undoes it. Left out: the studio's own sign-in (`account/`) and its phone app
  icon. A file the render service has too, byte for byte (mostly the museums'
  pictures), isn't kept twice: `studio.json` says which folder of
  `render/sources` it is served from.
- **The render service keeps its own pages.** `render/sources` is what the
  autopilot films, and the copy never writes to it, so a new studio can't change
  a video that is already promised. Its engines and sounds are the ones from
  29 Dec 2026; text on a picture, the built blocks and the club tracks are in
  the studio only until a source is made from them.
- **Serving.** `/w/<workspace>/studio/…` (`studio-files.ts`, the route beside
  it) serves plain paths to a short list of kinds of file, pages only to
  someone who may open the studio, under `STUDIO_POLICY`: its own files and
  Google's fonts, nobody else's code, no requests to anywhere.
- **Sound machines on the Stage.** Picking Equations, Frequencies, Critically
  unwell or the Loom in the Stage's Sound panel brings that page's own controls
  into the panel (`archive/desk.js`). The page stays open
  behind it and does all the work: `PLANS` lists which of its parts come over,
  and each control here only works the one there. Each page's `self.kept`
  hands over its settings as a few words, kept with a saved scene
  (`sound.tune`). `desk.test.mjs` fails if a page renames a part.
- **Blocks, Flash, Shaders and Type** are visualizers of the studio's own: they
  are not video sources, so the autopilot never films them. Blocks, Flash and
  Shaders can also be the Stage's picture.
- **Text** (the Stage's Picture panel, "Add text"; `type/`) goes on top of
  whatever picture is up. Like the effects below it is plain data on the stage, a
  scene and a film's clip (`tx`, its moves `t`). Its typefaces are one packed file,
  `type/fonts.json`, the only data file the studio's addresses serve.
- **Redraw, Feedback and Glitch** (the Stage's Picture panel; `redraw.js`,
  `feedback.js`, `glitch.js`) sit over whatever picture is up. Each is plain
  data on the stage, a scene and a film's clip (`dx`, `fx`, `gx`), rebuilt field
  by field by its own `fix`, and its changes are written into a take as moves
  (`d`, `f`, `x`). `wires.js` is the panel for all three, where a sound is joined
  to the knob it moves. The usual order is redraw, feedback, glitch; `where`
  changes it. They hold no clock and no random numbers but their own, so a film
  comes out the same every time, and what they draw goes through `Steady`.
- **Colors.** Every engine writes its own sets down. A set a person makes on the
  Stage is a name that carries its colors (`own:<kind>:<hexes>`, `dyes.js`), so
  it works in every engine and inside a saved scene; it is never listed among an
  engine's own, so nothing picks it by chance. Kept sets live in the browser.
- **Sending.** The page around the studio puts `studioHost` on its window
  before the studio opens. "Send to Assets" hands it the film, which goes
  through `startUpload` / `finishUpload` like any other file, tagged
  `recording`. It is a person's press, and nothing is posted.
- **Size.** Assets takes videos up to 50 MB, so the clock on a recording says
  how big it is so far (`film.js`). The figure is what the recorder has handed
  over, carried on at the same pace; it shows after a few seconds, turns amber
  near the limit and red past it.
- **Films** (the Stage's Film panel). A recording is also written down as it
  is played (`Takes.notes`), so it can be opened and changed afterwards; a film
  can be put together from scenes the same way. A film is plain data
  (`take.js`, pure, `render/take.test.mjs`): clips with how the stage was set
  and every move made, the sound, words, logo and end card. `show.js` draws it,
  for looking at and for keeping alike; `track.js` is its sound (written again
  from its seed, or read back from what was taped); `make.js` makes the MP4
  frame by frame in the person's own browser, so it is exactly as long as it
  says and never waits on the render service. Flashing is held down by the same
  `Steady` as everything else. `reel.js` is the panel. A browser that can't
  make H.264 with AAC says so and doesn't offer the draft.
- **Ask Claude for a clip.** Sound → Ask Claude takes a description and
  `studioHost.compose` (`composeStudioClips`, `clip-writer.ts`) has Claude write
  three tracks, or one that is playing changed. Each is a recipe: words and
  numbers, never code, with no melody or break from an existing recording. The
  answer is checked here and read again by the studio (`archive/recipe.js`),
  which plays only the sounds it has; `clip-writer.test.ts` holds the two lists
  equal. It counts toward the AI allowance. Clips a person keeps are in the
  `kept` document of their scenes, and a scene or film carries its own recipe.
- **Your recording, then your changes.** A take keeps the recording itself
  (`clip.seen`: which one and where in it, the file in this browser's own store
  beside the sound), so "Change this take" opens and plays exactly what was
  recorded. Changing the picture sets `seen.off` and draws the clip from its
  moves instead; "Use my recording" or Undo brings it back. On another device,
  where the file isn't, it is drawn from its moves.
- **Going through a film.** Dragging along the clips or by the red line (or the
  arrow keys) holds that moment on the stage (`show.still`).
- **The logo** is dragged on the picture itself; where it was let go is kept as
  a share of the picture (`logo.place` "free", `x`, `y`), so it holds in every
  shape.
- **Straight to a draft.** "Send to Social as a draft" uploads the film like
  any other file and files ONE draft (`draftStudioFilm`,
  `file_social_studio_draft`) with the caption typed there and no day on it.
  The cover is a moment of the video (`social_assets.cover_ms`), sent as
  `thumb_offset` for a Reel and `video_cover_timestamp_ms` for TikTok; a Page's
  own video has no such setting.
- **Brand.** The apps can be for some of the workspace's brands only (`brands`
  in the config `social` / `video_sources`; none named is every brand), which
  the database holds for videos, the autopilot and studio drafts alike. The
  page hands the studio that brand's (`videoBrand`) name, colors
  (`studioColors`) and logo; the person presses "Use …" to take them.
- **Kept with the person.** Scenes, folders, favorites, color sets, films and
  pictures are kept in the browser and in `social_studio_kept`: each person's
  own, read by nobody else, written only by `keep_social_studio_doc`. Finished
  takes, and the sound taped from a sound machine or a file, stay in the browser
  they were made in. Nothing is shared with the artifact's.
- **My designs.** A person's own SVG files, photos and videos, in folders, for
  every engine that takes pictures (`designs/store.js`, `studioHost.designs`).
  They are each person's own: what they are called and where they are is the
  `designs` list of `social_studio_kept` (up to 5,000, never dropped to make
  room), and the files are in the private bucket `studio-designs`, under the
  workspace and the person. Only `/w/<workspace>/social/studio/designs/…` reads
  or writes them (`studio-designs.ts`, `design-keeper.ts`): it takes SVG, JPEG,
  PNG and WebP by their first bytes, up to 12 MB, and hands one back as a plain
  download, so an SVG can never open as a page of ours. A removed design's files
  leave storage after ten minutes (`private.studio_design_removals`, the
  worker), unless it came back. "Save a copy of all" makes one file that "Add
  files" reads in any other studio. This repository is public: a person's
  designs are never put in it.

`apps/mp4-muxer.js` (MIT) and `loom/lame.min.js` (lamejs, LGPL-3.0) are other
people's, unchanged, with their licences beside them.

- **The person's Unwell account.** Unwell is also a site of its own, and My
  designs there is kept with the person's account on it. "Use my Unwell account"
  in My designs signs in to it with a code from an email, and from then on the
  list is that account's: the same here, there and on their phone. The sign-in
  is on the page around the studio (`unwell-account.ts`, handed over as
  `studioHost.account`), kept in this browser under the workspace and the
  person; our server never sees it, and the studio still talks to nobody. It
  never makes an account. What they kept here before is offered to the account
  by a button, never sent by itself, and is untouched if they disconnect.
  Scenes and films stay in `social_studio_kept`.
