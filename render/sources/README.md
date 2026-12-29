# Video sources

One folder per app that makes its own pictures and sound
(docs/social-autopilot.md). Each has:

- `index.html`: the app's own page, kept as its maker wrote it but for the
  changes listed below. It loads nothing from the internet: Chrome is started
  with every address switched off.
- `source.json`: what it offers (presets, scenes, lengths) and what each choice
  tells the page. The suite's form and the render service both read this.

The page answers `filmStart()`, `filmFrame(quality)` and `filmSound()` (see
`render/film.mjs`). The same seed and choices always make the same video.

To add one: a folder here, and one line in `src/lib/social/reel/sources.ts`.
Film every preset with every scene and look at them before it is merged: the
technical check measures, it doesn't see.

## unwell-frequencies

The owner's artifact "Unwell frequencies", as published on 24 Dec 2026. Changed:

- IBM Plex Mono comes from a file here (SIL Open Font License, beside it), not
  from Google.
- When filmed: the preset can be chosen, the code sits above the apps' own
  buttons and always fits across, and the first scene has colours of its own
  instead of the cream it opens with.

## unwell-equations

The owner's artifact "Unwell equations", as published on 24 Dec 2026. Changed:

- Shrikhand and Familjen Grotesk come from files here (SIL Open Font License,
  beside them), not from Google. θ, → and small numbers come from Liberation
  Sans, which the render service has.
- Saving clips from the page is left out: it fetches a library.
- Left out of videos, because each could leave a nearly plain screen, which the
  technical check can't tell from a picture: two kinds of mold that die
  ("bubbles" and "spots that divide"), and the mirror on equations with one
  small subject. Ghost laundry also hurries past the shapes that are only a few dots.
- When filmed: everything random follows the seed; the clock is the frame being
  drawn; the sound is made by an `OfflineAudioContext` once the last frame is
  drawn; and the name, equation and reading are drawn on the picture, clear of
  the networks' own buttons. Pokes, mutations and the meltdown are the page's
  own, pressed on a timetable (`poke`, `mutate`, `melt`, in seconds).
- The picture repeats exactly. The sound can differ by rounding (one step in
  65,536, in a few samples).

## mega-binaural-loom

The owner's artifact "Mega binaural loom", as published on 24 Dec 2026, with its
`dsp.js` untouched. `lame.min.js` (saving MP3s) is left out. Changed:

- Familjen Grotesk comes from files here, not from Google.
- When filmed: the page runs its own sound engine a frame at a time, and the
  piece's name, both ears and the beat are drawn on the picture. The seed sets
  the key, the engine's noise, and how the pattern starts. A piece lasts 10 to
  45 minutes, so a short video would hardly move: "Slows down" and "Changing
  patterns" fit a change into the length of the video.
- The sound wave is eased before it reaches the picture. Drawn raw, noise made
  the Voice pattern flash 7 times a second; the limit is 3.
- Its name, description and choices make no claims about health.

## unwell-blooms

Made here, not taken from an artifact: a particle engine that draws sound as
flowers and wave figures, in three files.

- `engine.js` draws. It knows nothing about where the sound comes from:
  `hear(left, right, sampleRate, seconds)` takes the newest 4,096 stereo samples
  and `draw()` makes the picture, so any page with an analyser can use it. A new
  flower is one line of numbers in `SHAPES`, a new set of colours one line in
  `PALETTES`. It reads no clock and no random numbers but its seed.
- `score.js` is the music its films have: plain arithmetic, so the same seed
  gives the same sound everywhere. The live page plays the sounds every picture
  page shares (`sound.js`, below).
- `index.html` is both the live page and the film. Inside the owner's artifact
  "Unwell studio" it is the "Blooms" tab: it loads the studio's `bridge.js`,
  listens to the other machines there and records into its takes. On its own it
  plays the shared sounds or a sound file.
- The words on the picture are only what the engine measured: florets open and
  the loudest pitches. "Shatters on hits" can only burst again once the last
  burst has settled, which keeps it within the flashing limit.

## unwell-archive

Made here: a picture engine that cuts up public domain museum pictures and moves
them to sound, and a sound engine of thumps, clicks, tape and static.

- `archive.js` draws, with the same `hear` and `draw` as the blooms' engine.
  Everything on the picture is one flat piece (`put`). A look is one entry in
  `LOOKS`, a part of the collage one entry in `PARTS`.
- `signals.js` is the sound: plain arithmetic, a step at a time, so the same
  seed gives the same sound in a film and live. A kind of sound is one entry in
  `STYLES`, an effect one entry in `FX`.
- `pictures/` and `pictures.js` are the library: 313 pictures from Smithsonian
  Open Access, each marked CC0 there, most with the background taken away. The
  words on the picture are only what the museum's record says. Left out on
  purpose: sacred objects, and portraits of real people. `Archive.of` deals up to
  36 of them at a time, a different hand for every seed, so "Shuffle" brings in
  pictures not seen yet; only those are downloaded. To add one: its file, its line with the record's own words, and
  `kind` `cut` (transparent background), `pattern` or `whole`.
- `index.html` is the live page and the film; `signals.html` plays the sound
  engine as an instrument and is never filmed. `player.js` and `look.css` are
  what the two pages share. Inside the owner's artifact "Unwell studio" they are
  the "Archive" and "Signals" tabs. A person can add their own pictures on the
  live page: they stay in that browser and are never fetched from an address.
- Nothing changes the whole picture more often than about every second and a
  half, which keeps it within the flashing limit.
- The render service has no graphics card, and hundreds of pieces lie on top of
  each other, so `draw` goes over them twice: solid parts from the front, so
  what they hide is never worked out, then soft edges from the back. Cut-outs
  are drawn as 8 × 8 squares with the empty ones left out, and `inner` in
  `source.json` draws the pictures at 80% before the last pass. Time a full-size
  30-second Collage after changing any of it: a film has 15 minutes.
- Nine looks. Threads fills a grid of cells with single rows of a picture pulled
  into fine lines, under another picture's outline (`threads` in the shader);
  Layers lays panes over one another, each with one fault (`pane`), and its
  small print is the museum's own. Print and Bits draw with grains made once at the start (`grains`:
  worms, flowing lines, dots); Fault breaks windows of a picture along rows that
  slip (`torn` in the shader); Negative turns pieces of a picture round, a bar
  or two at a time, because flicking the whole picture would be a strobe. What a look sets is in its `next`, so each one is
  a set of rules over whatever pictures it is given, never one fixed scene.
- `sound.js` is the sound side of every picture page: one list of what to listen
  to (the kinds in `signals.js`, the studio's other sound apps, a file), and one
  panel of effects and knobs. What a person picks is kept in the browser and
  follows them from page to page. Add a kind of sound to `STYLES` and all of
  them have it.
- `ear.js` (what a picture hears), `sound.js`, `signals.js`, `player.js` and
  `look.css` are also used by `unwell-systems`, and all but the ear by
  `unwell-blooms`; both load them from this folder.

## unwell-words

Made here: one word holds still while everything round it changes on the beat.

- `engine.js` draws on an ordinary 2D sheet. `CARDS` is the list of what can go
  round the word: which mixes it is in, which ground it stands on, what it picks
  when dealt, how it is drawn. A new card is one entry there.
- The word is a person's own (24 characters, one line, `Words.tidy`) on the
  live page and the stage; a film picks one from `RANDOM` by its seed.
- It cuts up to about five times a second, so what is shown goes through
  `steady.js`, which lets less of a change through when they add up to flashing.
- The pictures are the archive's own library, borrowed with `Archive.at`.

## unwell-scenes

Made here: old film of a real place, with one thing in it the wrong size.

- `clips/` and `clips.js` are the film: 66 short loops cut from public domain
  films found through Public Footage (publicfootagearchive.com), each with its
  own record and rights in the list. Most are US government work; fifteen are
  public domain in the US because they were made or published before 1931, and may
  still be covered elsewhere. Left out on purpose: people anyone could
  recognize, titles and logos, and weapons. Nothing is fetched while it runs.
- One file is one loop: 48 pictures of 576 × 432, twelve a second, the end
  melting into the start. Land and sea have a second small file, solid from the
  skyline down, which is what lets a thing stand behind the hills. To add one:
  its file or files and its line, and look at the outline over the picture first.
- `engine.js` draws on an ordinary 2D sheet. `WORLDS` is the list of ways to put
  a scene together: which mixes it is in, what it needs (things, a second loop),
  what it picks when dealt, how it is drawn. A new kind of scene is one entry
  there; a new small person is one entry in `FIGURES`. People are always drawn,
  never lifted from the film.
- The film's greys become a palette's three colors as it is drawn. A loop is
  kept as brightness only, a quarter of what the browser would hold, and a hand
  is six loops live and ten or eleven in a film.
- A scene lasts a few seconds and never less than about one, however it is
  asked, which keeps it far from the flashing limit.
- The things are the archive's own pictures, borrowed with `Archive.at`.

## unwell-systems

Made here: geometric patterns that follow rules, with no pictures.

- `engine.js` holds three systems. Glow sets a shape, a layout and a motion
  against each other and passes colors through them. Trace draws figures from
  equations with threads, dots or hoops, and turns one into another. Two sides
  is a board of cells under a rule (`RULES`) with pieces moving over it: low
  sounds push for one side, high sounds for the other, and the percent on the
  picture is counted from the board.
- `SYSTEMS` is the one list of choices and knobs. The page builds its controls
  from it, Shuffle picks from it, and a preset in `source.json` sets any of it by
  name (a knob is a number from 0 to 1). A new shape, figure or rule is its name
  there and one line in the shader (or in `RULES`) in the same place.
- When filmed, one choice changes at a time, on a hit, never sooner than a
  system's `every` seconds, which keeps it within the flashing limit.
