# Reels from a project: a plan

Draft plan, 20 Dec 2026. Nothing here is built. It answers the "Making videos"
gap in docs/social-side-by-side.md ("a process reel made automatically from a
project's clips and photos … Needs a place to run the video rendering") using
the renderer in Blotato's ContentSkills (github.com/blotato/contentskills, MIT).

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
- **To confirm in the trial:** whether Railway lets us run Chrome with its
  sandbox. As far as I know Railway doesn't take `docker run` flags such as
  `--security-opt`, which the sandbox needs.
  If it can't be done there, the trial says so and we either accept running
  only our own fixed pieces without that sandbox, or run the render service
  somewhere that allows it (a small VM elsewhere). That is a decision for the
  owner, not something to work around quietly.

## What it would cost

**Hosting (Railway).** Standard services are billed by what they use, about
$20 per vCPU a month and $10 per GB of memory a month, by the second; these
are third-party summaries of Railway's rates, to be checked on
railway.com/pricing before deciding. Render times aren't measured yet, so
these are guesses the trial replaces with real numbers:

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

## What the owner decides before step 1

1. **Where it runs**: Railway, if the trial shows Chrome can be sandboxed
   there, or a small VM elsewhere if not. Either is a new running service, so
   it's your say under the workflow rules.
2. **Which plans get reels, and how many a month.**
3. **The starting looks**, from samples the trial makes with your own photos.
4. **Music.** ContentSkills ships none. Options: no music (the safe default,
   people add a sound in the app they post from), or a small set of tracks we
   have the rights to.
5. **Whether to compare with the Content Hub's own renderer** (its `render/`
   service and `make_project_reel`) before choosing. It already makes process
   reels for you, so porting it could be shorter. I haven't seen its code.
