# Reels from a project: a plan

Plan, 20 Dec 2026. Step 1 is built (see "Step 1 as built" just below) and
its render service runs on Railway (production); steps 2 to 4 are not built. It answers the "Making videos"
gap in docs/social-side-by-side.md ("a process reel made automatically from a
project's clips and photos … Needs a place to run the video rendering") using
the renderer in Blotato's ContentSkills (github.com/blotato/contentskills, MIT).

## Step 1 as built (20 Dec 2026)

A person presses **Make a reel** on a project (Social → Projects → the
project), picks the brand and 15 or 30 seconds, and a few minutes later the
reel is a **draft post** on that project, with a heads-up in Messages.
Nothing posts by itself.

- **The look is fixed, and there's no Claude yet.** The project's photos and
  clips in the order they were taken, finished photos last (artwork, hidden
  files and earlier reels left out), photos 2.5 seconds with a slow push in,
  clips 4 seconds from their middle, stretched toward the length asked for
  (photos at most 4 seconds, clips 6) and thinned evenly when there are too
  many, keeping the first and the finished piece (`lib/social/reel/template.ts`,
  pure). Over it, two ContentSkills lifestyle pieces only: `title-lockup`
  (the brand's name, the project's name, the first line of its note) on the
  first shot and `location-tag` (the brand, its site or else the project's
  name) for the last three seconds. Every word is the project's or the
  brand's own. The draft's caption is the project's name. No music: the
  sound track is silent, and people add a sound in the app they post from.
- **Allowance** (the owner's choice): every plan with Social; 10 reels a
  month on Starter, 30 on Growth, 100 on Studio (`reelsPerMonth`,
  `entitlements.limit("reels")`). A reel that failed doesn't count.
- **Database** (`20270331000100_social_reels.sql`): `reel_renders`
  (members of the workspace with the Social tool read; written only by
  functions). `request_reel_render` is service role: the server action
  checks the person and hands in the plan's allowance, and the function
  checks the person again (`private.tool_allowed`), that the project is
  open with two or more photos or clips, at most two reels waiting, and the
  month's count on the workspace's own calendar. `claim_reel_renders`
  hands each out once and writes one left working 30 minutes down as
  failed, never made again by itself. `file_social_reel_draft` puts the
  video on the project (`source_ref` `reel:<render>`, so it is never
  material for the next reel) with ONE draft post carrying it alone, never
  scheduled; `finish_reel_render` writes down how it went. Tests:
  `tests/db/social-reels.test.ts`.
- **Worker** (`lib/social/reel/worker.ts`): one reel at a time, made while
  the worker carries on. It signs a 30-minute link to each shot and one
  upload link (`<workspace>/<random>.mp4` in the `social` bucket), calls the
  render service, then reads the stored file back and checks it by its own
  bytes (`mp4.ts`: an MP4 by its boxes, 9:16, 5 to 90 seconds, 50 MB at
  most) before `register_social_asset` and the draft. Anything wrong: the
  upload is taken away and the problem written down in our words
  (`words.ts`); the person can press again. Nothing happens at all while
  `RENDER_URL` / `RENDER_TOKEN` aren't set, and the project page says reels
  aren't switched on yet.
- **Render service** (`render/`, plain Node, no dependencies): `POST
/render` with the bearer token, `GET /health`. It fetches the shots (https,
  only from `RENDER_STORAGE_HOST`, 60 MB each, no redirects), joins them
  with ffmpeg into one 1080×1920, 30 fps track (`plan.mjs`, pure and tested
  in `plan.test.mjs`), sets the ContentSkills project up itself (their
  `footage.mjs` stops when it finds no face, and a maker's reel often has
  none, so the face track is empty), approves the storyboard (the person's
  press is the approval), runs `make.mjs --qa-warn`, shrinks the result
  (CRF 23, 8 Mbps at most) and PUTs it to the upload link. It checks every
  request against a fixed list of pieces and words (`checkRequest`), takes
  one reel at a time (409 while busy), never logs a link, and cleans up
  after itself. Measured on our build machine: a 24-second reel of five
  shots took 110 seconds and came out at 17 MB.

### Deploying the render service

Done on 20 Dec 2026 in the `production` environment of the
`maker-business-suite` Railway project, as the owner asked: a `render`
service uploaded from `render/` (not linked to GitHub yet), no public
domain, `PORT=8080`. Its start log said Chrome runs with its own sandbox.
`RENDER_URL` and `RENDER_TOKEN` are set on `web` and `worker` without
redeploying them, so they take effect with the next deploy that carries
this code (and its migration). Staging has no render service. Once this
code is on `main`, the service can be linked to the repository (root
directory `render/`) so it rebuilds with the rest. How it was set up:

1. In the Railway project, a new service from this repository with root
   directory `render/` (it builds `render/Dockerfile`; `render/railway.json`
   sets the health check). 2 vCPU and 4 GB is plenty. No public domain:
   only the private network.
2. Its variables: `RENDER_TOKEN` (a long random string),
   `RENDER_STORAGE_HOST` (the Supabase project's host, as in
   `NEXT_PUBLIC_SUPABASE_URL`, without `https://`).
3. On the `worker` service: `RENDER_URL=http://<render service>.railway.internal:8080`
   and the same `RENDER_TOKEN`. On `web`: the same two, so the project page
   offers "Make a reel".
4. The start log says whether Chrome runs with its own sandbox (it did on
   Railway in the trial).

## Trial results (step 0, run on our build machine, 20 Dec 2026)

Two reels were made from a real project ("Johannah herr", three process
photos and two clips from the Content Hub), with ContentSkills at commit
`d940989`, its `lifestyle` look, no voice and no music. Run as a plain user
(not root) with Chrome's own sandbox ON, on a 4-core, 15 GB machine, then the
same again on Railway (below).

| What                                               | Time   | Peak memory | File             |
| -------------------------------------------------- | ------ | ----------- | ---------------- |
| Stills for review, 5 shots                         | 4 s    | 1.8 GB      | 5 small pictures |
| 16 s photo reel, full size, 4 cores                | 67 s   | 3.4 GB      | 22.6 MB          |
| The same, 2 cores                                  | 108 s  | 1.8 GB      | 22.6 MB          |
| 14 s reel of full-screen clips and photos, 4 cores | 71 s   | 2.6 GB      | 29 MB            |
| Their quality check on a finished reel             | 10 s   | 2.7 GB      |                  |
| Re-encoding the finished file (ours, one ffmpeg)   | 9-16 s | small       | 6 MB and 12.5 MB |

What we learned:

- **Photos work well.** The look's picture pieces (a title around a wide
  photo, an arch window, a stack of prints, a sign-off card) take our photos
  as they are. A piece must be the shot's `background` to fill the frame; a
  `visual` is always a 960 px square card in the middle.
- **Clips are the catch.** In a photo-and-words reel a clip can only be a
  small looping card (a 12-frames-a-second picture sheet). A clip full
  screen needs their "footage" mode, which takes ONE video and lays the
  look's titles over it. That worked well: our code joins the clips and
  photos into one track with ffmpeg first (seconds; photos get a slow push
  in), then the pipeline adds the titles. **So step 1 should be: we cut,
  ContentSkills decorates.** The order of shots, their lengths and the
  trimming stay ours, simple and testable; the pipeline only draws on top.
- **No-voice gaps.** Their `make` stops if the voice model isn't installed,
  even with nobody speaking, and a photo reel with no voice fails at the
  sound mix. A silent track per shot got round both without changing their
  code; step 1 would do the same (or always use footage mode, which had
  neither problem).
- **Their quality check is worth keeping.** It caught words sitting under
  Instagram's buttons and caption in both reels. Its face check, though,
  took a figure in the rug for a face; for rugs and other art it needs to
  be off or ignored.
- **Files need one more pass.** Their files run at 11 to 16 Mbps, so a 30 s
  reel would pass our 50 MB limit. One ordinary re-encode at the end brought
  both reels to a quarter of the size or less.
- **Setup needs the internet once.** It downloads theme art from GitHub and
  voice and speech models from Hugging Face. Built into an image, nothing is
  fetched while rendering. The pipeline with its tools was 1.7 GB here.
- **The sandbox.** Chrome refuses to start as root without `--no-sandbox`.
  As a plain user on a machine that allows "user namespaces" it ran with its
  sandbox on. **Railway allows it too** (below).

What a reel would really cost, from these numbers at the third-party rates
below: a 30 s reel on 4 cores is about 9 vCPU-minutes and 7 GB-minutes,
under one cent. Stills and a redo add less than that again. **50 reels a
month is well under a dollar of rendering**, so the running cost is the
service sitting idle, not the reels.

### On Railway (20 Dec 2026)

A throwaway project (`reel-render-trial`, one service, restarts off) built
an image like their render image: the same system packages, ContentSkills
cloned at the same commit with its theme art, their setup, a plain user.
It ran both reels once, wrote what it measured to its logs and stopped.
The image built in about three minutes.

- **Chrome's sandbox works on Railway.** The service ran as a plain user,
  under a seccomp filter that still allows user namespaces, and Chrome
  started with its own sandbox. Every render ran with `CHROME_SANDBOX=1`.
  No `docker run` flags were needed, so the open question in "Safety" is
  answered: Railway can run it.
- **The machine:** 8 shared vCPUs (AMD EPYC) and 8 GB, Railway's limits for
  this plan.

| What                               | Railway | Ours (4 cores) | Peak memory |
| ---------------------------------- | ------- | -------------- | ----------- |
| Stills, 5 shots (first start)      | 19 s    | 4 s            | 1.4 GB      |
| 16 s photo reel, 4 browsers        | 105 s   | 67 s           | 2.2 GB      |
| The same, 2 browsers               | 121 s   | 108 s          | 1.9 GB      |
| The same again, nothing changed    | 12 s    |                | 1.8 GB      |
| 14 s clip reel                     | 66 s    | 71 s           | 3.0 GB      |
| Re-encoding the two finished files | 6-11 s  | 9-16 s         |             |

The pictures came out the same as ours (the same file sizes to within a few
percent, and the frames match). Drawing frames is slower there per browser
and gains little past two browsers, so **2 vCPU and 4 GB is the right size**
for the service: about 2 minutes for a 16 s photo reel, so roughly 4 for a
30 s one. A re-make after a change reuses what was drawn (12 s here).

Cost, as an upper bound at the rates below (Railway bills what is used, not
what is allowed): a 30 s reel is at most about 2 cents, and 50 a month
about a dollar. The trial itself (one build, eight minutes of rendering on
8 vCPU) cost a few cents.

## What a person would see

1. On a project (Social → Projects → a rug, a workshop, a series), a new
   button: **Make a reel**. A short form offers: how long (15, 30 or 45
   seconds), the look (one of a few to start, later the brand's own), and
   whether to add words on screen.
2. Claude reads the project's photos and clips (in the order they were taken,
   as drafts do today) and writes a storyboard: which photos and clips go in,
   in what order, how long each stays up, and a short line of text on screen
   where it helps. The words follow the brand's voice, house style and the new
   opening-line guide (`hooks.ts`), and only use facts the project gave.
3. The person sees the storyboard as a strip of stills, one per shot, with the
   words under each. They can drop a shot, move one, change the words, or ask
   Claude to try again. Nothing has been rendered yet, so this is quick.
4. They press **Make the reel**. A few minutes later the finished video is in
   Assets, sitting on a **draft post** for that project with a caption, like
   "Draft from this project" makes today. A note in Messages says it's ready.
5. From there it is an ordinary draft: review, approval if the workspace uses
   it, scheduling. It goes to Instagram as a Reel, to Facebook, and to TikTok
   through the paths already built. Nothing is posted by itself.

## What we take from ContentSkills, and what we leave

Take:

- **The pipeline** (`pipeline/`: storyboard checks, `stills`, `make`, `qa`)
  and **the library** (themes, picture pieces, captions, transitions, the
  synthesized sound effects). It runs FFmpeg, a headless Chrome and some
  Python effects, and it is the same code their hosted service runs.
- **The storyboard format** (docs/REFERENCE.md in their repo): shots, each
  with a picture piece and its props, optional title, duration, effect and
  transition. Pieces can take pictures from the project's own `assets/`
  ("Pictures in pieces"), which is how our photos get in.
- **The quality checks** (`qa`): words outside the safe zone, text hard to
  read against the picture, black or frozen frames, loudness.

Leave:

- **Their web app, API, MCP server, live preview, accounts, Supabase project
  and Redis queue.** We already have accounts, storage, a queue pattern and a
  review screen. Running their whole service would mean a second set of
  accounts and a second database for every workspace.
- **Pieces or shaders written by a model** (`ALLOW_CUSTOM_CODE=false`). Only
  pieces from the library, from a list we keep, are ever used. This matters
  for safety (below).
- **The talking-head and "Claude app" effects**, which show other companies'
  products, and **kie.ai generated footage** (a paid outside service).
- **Blotato's posting and DM automations.** We post already.
- **Voice.** Their free local voice (Kokoro) works, but a process reel is
  pictures and words on screen. Narration can come later if it's wanted.
- **Music.** None ships with ContentSkills, and the old Content Hub's free
  music library is a separate question (see Decisions).

## How it would fit

```
 composer / project page          worker (existing)                render (new)
 ───────────────────────          ─────────────────                ────────────
 "Make a reel" ──► Claude writes ──► reel_renders row ──claim──► fetch photos from
 storyboard (structured output,      (queued)                     our bucket, send a
 no tools, P1… references)                                        bundle over Railway's
        │                                                         private network ──►  pipeline: stills
        ▼                                                                               │
 stills shown for review ◄────────── finish (stills) ◄──────────── PNGs back ◄──────────┘
        │
 "Make the reel" (a person) ──► queued again ──claim──► bundle ──► pipeline: make + qa
                                                                    │
 draft post with the video ◄── file_social_reel_draft ◄── check MP4 ◄┘
```

- **A third Railway service, `render`.** It is built from ContentSkills' own
  render image (their `packages/worker-render/Dockerfile`, pinned to one
  commit and kept in our repo as a vendored copy, so their changes reach us
  only when we choose). Our own small server in front of the pipeline takes
  one job at a time: a bundle of files plus a storyboard in, stills or an MP4
  out. **It holds no secrets and has no way into the database.** Our existing
  worker does everything that needs the service role: it reads the photos
  from our `social` bucket, sends them over Railway's private network, takes
  the result back, checks it and files it. If the render service were ever
  broken into, there would be nothing in it to steal.
- **The queue follows the once-only pattern** the rest of the app uses
  (claim, try once, write down what happened). A new table, `reel_renders`
  (tenant, project, brand, storyboard, stage: stills or video, status, the
  checked result), written only by checked functions:
  `request_reel_render` (a person, for their own workspace),
  `claim_reel_renders` / `finish_reel_render` (service role). A render never
  heard back from is marked failed, not retried by itself; "Try again" is a
  person's press. It gets RLS, the tool's RESTRICTIVE select policy and
  `tool_write_guard` like every Social table, and a cross-tenant test.
- **The storyboard is written by Claude, then built by code.** Claude never
  writes their storyboard JSON directly. It answers with structured output and
  no tools, choosing shots from our own short list: which photo (`P1`, `P2`…,
  never an id or address), how long, which of a few allowed layouts, and
  the words on screen. `tidyReel` (pure, tested) checks every reference,
  length and word against the project and the brand, as `tidySlides` does for
  slides, and code turns it into a storyboard of library pieces only. Their
  storyboard check (`problems`) runs before anything is rendered.
- **The finished file is checked like an upload.** Before it is kept, the
  worker reads the MP4's own first bytes, its size (50 MB at most, the Assets
  limit), its length and its shape (9:16), then stores it through the same
  path `finishUpload` uses, and files the draft with a new
  `file_social_reel_draft` (like `file_social_project_draft`: always a draft,
  waiting for review where approval is required).
- **Gated and counted.** A new entitlement key (`reels`) in
  `lib/entitlements.ts`, with a monthly number of renders per plan. Claude's
  storyboard counts against the AI allowance like any draft.
- **No model on the posting path.** The reel is an ordinary video asset on an
  ordinary draft; `send-guard.test.ts` stays as it is.

## The look

- **First:** three library themes that suit makers, chosen by the owner after
  seeing samples (`lifestyle`, `minimal`, `modern` and `collage` are the
  likely ones), with the brand's colours swapped in where the theme allows.
- **Later:** a theme per brand made from the brand kit in code (their `blank`
  theme plus `toDesignKit()`'s colours and the brand's own fonts from the
  `brand-fonts` bucket), kept with the kit like the email looks are.

## Safety

ContentSkills' guide says the render workers run code (pieces are JavaScript)
and open web pages, and lists three guards: Chrome's own sandbox (it needs a
custom seccomp profile passed to `docker run`), a filtering proxy for the
browser, and no route to private addresses. On our side:

- Only library pieces from our list, never anything a model or a person wrote
  (`ALLOW_CUSTOM_CODE=false`, `ALLOW_THEME_PYTHON` off).
- No secrets and no database access in the render service (above).
- **Confirmed in the trial:** Railway runs Chrome with its own sandbox (a
  plain user, user namespaces allowed, no `docker run` flags needed), so
  the render service keeps that guard there.

## What it would cost

**Hosting (Railway).** Standard services are billed by what they use, about
$20 per vCPU a month and $10 per GB of memory a month, by the second; these
are third-party summaries of Railway's rates, to be checked on
railway.com/pricing before deciding. The guesses below were written before
the trial; the measured cost is in "Trial results" above and is much lower:

|                                                          | Guess                          | Cost                  |
| -------------------------------------------------------- | ------------------------------ | --------------------- |
| One 30-second reel, 4 vCPU and 4 GB for up to 15 minutes | 60 vCPU-minutes, 60 GB-minutes | about $0.03 + $0.01   |
| Its stills and one redo                                  | about the same again           | about $0.04           |
| The service sitting idle all month                       | a little memory, almost no CPU | a few dollars         |
| **50 reels a month**                                     |                                | **roughly $5 to $10** |

**Storage.** A 30-second reel is usually 10 to 20 MB in the `social` bucket,
like any uploaded video.

**Claude.** One storyboard call with a few photos is in line with a slides
draft. It is counted against each workspace's AI allowance.

**Building it.** This is the real cost. In steps:

| Step                              | What                                                                                                                                                                                                                                                                  | Size   |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 0. Trial                          | Their image on Railway; render one fixed storyboard from a real project's photos; measure time, memory and image size; answer the sandbox question and whether clips (not just photos) work as shots. Nothing in the app changes.                                     | S      |
| 1. Render service and queue       | Our server in front of the pipeline, `reel_renders` and its functions, the worker's side, checks on the result, the entitlement, cross-tenant test. A fixed template ("a project's best photos in order, a title at the start, the brand at the end"), no Claude yet. | L      |
| 2. Claude's storyboard and review | The structured storyboard, `tidyReel`, the stills review in the project page, changing a shot, "Make the reel".                                                                                                                                                       | M      |
| 3. The brand's own look           | A theme per brand from the kit and its fonts.                                                                                                                                                                                                                         | M      |
| 4. Later, if wanted               | Reels in the monthly run; clips trimmed to their best moments; narration.                                                                                                                                                                                             | each M |

## What the owner decided for step 1, and what is still open

1. **Where it runs**: the trial shows Railway works, sandbox included, so a
   third Railway service (2 vCPU, 4 GB) is the suggestion. It is a new
   running service, so it's your say under the workflow rules.
2. **Which plans get reels, and how many a month.** Decided: every plan with
   Social; 10, 30 and 100 a month. Photos and clips both.
3. **The starting looks**, from samples the trial makes with your own photos.
4. **Music.** ContentSkills ships none. Options: no music (the safe default,
   people add a sound in the app they post from), or a small set of tracks we
   have the rights to.
5. **Whether to compare with the Content Hub's own renderer** (its `render/`
   service and `make_project_reel`) before choosing. It already makes process
   reels for you, so porting it could be shorter. I haven't seen its code.
