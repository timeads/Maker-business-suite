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

## unwell-frequencies

The owner's artifact "Unwell frequencies", as published on 24 Dec 2026. Changed:

- IBM Plex Mono comes from a file here (SIL Open Font License, beside it), not
  from Google.
- When filmed: the preset can be chosen, the code sits above the apps' own
  buttons and always fits across, and the first scene has colours of its own
  instead of the cream it opens with.
