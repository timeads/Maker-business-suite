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
