# The studio (Social → Studio)

The video sources' pages (docs/social-autopilot.md), live under one roof: a
person plays, records, and sends a recording to Assets. It is there only for a
workspace that has switched on one of the apps in it (Settings → Social &
emails → Videos from apps).

- **Files.** `render/studio` holds the outer page, the bridge between it and
  the apps, the picture maker and the sound machines that take a picture. The
  visualizers are the render service's own pages in `render/sources`;
  `studio.json` says which name stands for which folder. The owner's private
  artifact "Unwell studio" is made from the same files.
- **Serving.** `/w/<workspace>/studio/…` (`studio-files.ts`, the route beside
  it) serves plain paths to a short list of kinds of file, pages only to
  someone who may open the studio, under `STUDIO_POLICY`: its own files and
  Google's fonts, nobody else's code, no requests to anywhere.
- **Sound machines on the Stage.** Picking Equations, Frequencies, Critically
  unwell or the Loom in the Stage's Sound panel brings that page's own controls
  into the panel (`render/sources/unwell-archive/desk.js`). The page stays open
  behind it and does all the work: `PLANS` lists which of its parts come over,
  and each control here only works the one there. Each page's `self.kept`
  hands over its settings as a few words, kept with a saved scene
  (`sound.tune`). `desk.test.mjs` fails if a page renames a part.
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
- **Kept in the browser.** Takes, saved scenes and pictures made here stay in
  that browser. They are not shared with the artifact's.

`apps/mp4-muxer.js` (MIT) and `loom/lame.min.js` (lamejs, LGPL-3.0) are other
people's, unchanged, with their licences beside them.
