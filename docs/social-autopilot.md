# Social autopilot: videos that make, check and post themselves

Plan, 24 Dec 2026. Steps 1 to 5 are built, "Automatic" included (29 Dec
2026, with the owner's yes to the change of rule 6 below). It was asked for by the owner, for
three audio apps (Unwell equations, Unwell frequencies, Mega binaural loom)
that share **one brand** with one TikTok and one Instagram account. It
is built as part of Social, for any workspace, with nothing about those apps
in the suite's own code paths.

A person can still make and post a video by hand at any time. The autopilot is
a second way in, off until an owner switches it on.

## What is already here

| Needed                                     | State                                                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| A separate brand with its own accounts     | Built. Settings → Brand kit, then Settings → Social accounts                                                                       |
| Posting to Instagram and TikTok, no Zernio | Built, through our own apps ([tiktok-linkedin.md](tiktok-linkedin.md)). Needs the live keys, and TikTok's review for public videos |
| Sending once, and never guessing           | Built (`begin_social_target`, `pending`, `unsure`)                                                                                 |
| Drafts, review, calendar                   | Built                                                                                                                              |
| A render service                           | Built for project reels (`render/`). Photos and clips only, and the sound track is silent                                          |
| Learning from results                      | Built (step 5), beside Results. TikTok's numbers wait for its permission                                                           |
| Videos made from an app, with its sound    | Built for all three apps (steps 1 and 3)                                                                                           |
| Checks on a finished video                 | All three, shown to a person (steps 1 and 2)                                                                                       |
| Videos made and checked by themselves      | Built on "Ask me first" (step 4): each waits in Review                                                                             |
| Posting with nobody pressing               | Built ("Post it by itself"), on the terms below                                                                                    |

## The rule this changes

CLAUDE.md rule 6 says AI drafts never send themselves, with one exception.
This would be the second, and needs the owner's yes before "Automatic" is built
("Ask me first" doesn't change the rule):

> Social's autopilot may schedule a post nobody pressed, for a brand and series
> an owner switched to Automatic, only when every check passed on exactly that
> file and those words, inside the weekly limit, after the waiting time.

What stays true:

- No model is on the posting path; `send-guard.test.ts` keeps passing. The
  models write and review earlier, and their answers are stored as data. Code
  in the database decides.
- Only an owner can switch it on. The assistant may not propose it.
- The approval trigger learns one more kind of approval, "autopilot", accepted
  only from the one function that re-checks everything above.

## How a post is made

1. **Recipe.** Which series, preset, seed, moment, length and kind of opening.
   Kept with the post, so the video can be made again and the learner knows
   what was tried.
2. **Video.** The render service opens the app's page in its own Chrome, steps
   it frame by frame, takes its sound, and makes a 1080x1920 MP4.
3. **Words.** A caption for each network, through `writeDraft`, with the
   brand's voice, style notes and `openingGuide()`.
4. **Checks.** Below.
5. **Out.** "Ask me first": it waits in Review. "Automatic": it is scheduled,
   shown on the calendar as going by itself, and can be stopped for at least
   12 hours before it goes.

### Video sources

Each app is a **video source**: a reviewed folder in `render/sources/<name>`
that answers three calls (`start(recipe)`, `frame(n)`, `sound()`) and lists its
own choices (presets, scenes, lengths). A workspace switches sources on in a
config. Code is never uploaded or fetched while rendering, which keeps the
safety rule in [reels-plan.md](reels-plan.md).

- **Unwell frequencies**, **Unwell equations** and **Mega binaural loom** are
  all there, and later **Unwell blooms** and **Unwell archive**, which were made here. What was changed in each page is in `render/sources/README.md`.
- The loom's name, description and captions make no claims about sleep, focus,
  anxiety or health.

## The checks

Three, each separate. All must pass. One that breaks or times out is a fail.

| Check                | What it looks for                                                                                                                                                                           | How                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Technical**        | Plays to the end; right size, length and weight; not silent, clipped or far too quiet; no long black or frozen stretch; picture and sound the same length; no flashing beyond the safe rate | Measured in the render service with ffmpeg. No model                                                             |
| **Reviewer**         | An empty or broken picture; cut-off or unreadable words; a menu, cursor or error on screen; a caption that doesn't match the video; spelling; health claims; the wrong app or link          | A model call apart from the writer's, shown frames, sound measurements and the words, never the writer's reasons |
| **Repeat and rules** | Too like a recent video, caption or opening; right brand and accounts; each network's own rules; inside the weekly limit                                                                    | Code, against what has gone out                                                                                  |

- The reviewer cannot listen. What it knows of the sound is what was measured,
  so odd-sounding but valid audio can pass. That is one reason a series starts
  on "Ask me first".
- A fail goes back with its reason, for two more tries at most. Then it waits
  for a person with the reason shown. It is never posted.
- The pass belongs to a fingerprint of the file and the words. Change either
  and it is checked again.
- After posting, the worker asks the network whether it is really there. Two
  failures in a row, or an account that needs connecting again, pause the
  autopilot and tell the owners.
- When a person turns down something the checks passed, the reason is kept and
  shown to the reviewer as an example from then on.

## Learning what works

Extends Results; it doesn't replace it.

- **More facts per post:** source, preset, scene, length, opening and posting
  time, straight from the recipe.
- **More results:** TikTok views, likes, comments and shares. This needs one
  more TikTok permission (`video.list`), asked for in the same review.
- **A fair comparison:** each post against that account's own usual, on that
  network, at the same age (2 days, then 7). Views, saves and shares count for
  more than likes.
- **Choosing the next recipe:** about 7 in 10 follow what has done well and 3
  in 10 try something new, so it doesn't settle too early. Code picks; a model
  only explains.
- **No early conclusions:** nothing before eight posts with results, or from
  fewer than three of a kind.
- **A weekly note** in plain words: what did well, what didn't, what it will
  try next. An owner can pin or ban a preset.
- It can change recipes, openings and times. It can never change the checks,
  the limits or which accounts are used.

## TikTok

Instagram can go automatic first. TikTok has two hurdles that are TikTok's
decision, not ours:

- Until TikTok has reviewed our app, every video goes up as "Only you".
- TikTok expects a person to choose who can see each post and to agree to it.
  An autopilot does that once, in settings, for all posts. TikTok may not
  accept that, and its guidelines are unfriendly to tools used only for one's
  own accounts. **Confirm on TikTok's own pages before step 4**; they couldn't
  be opened while this was written.

Until both are settled, the autopilot prepares and checks each TikTok video,
and a person presses once to send it. If TikTok refuses the app, the finished
video and caption are handed over to post from the phone.

## Order

1. **Unwell frequencies as a video source**, with sound, and "Make a video" by
   hand: it arrives as a draft. Technical check included. **Built**, below.
2. **Reviewer and repeat check**, shown on every made video. **Built**, below.
3. **The other two apps.** **Built**, below.
4. **Autopilot**: first "Ask me first" (**built**, below), then "Automatic" for
   a series, on Instagram. A suggested start is three posts a week.
5. **TikTok results and the learner.** **Built**, below. It waits for posts to
   learn from.

Each step has its own migration, cross-tenant tests and pull request.

## Step 1, as built

- A source is `render/sources/<id>`: the app's page and `source.json`, the one
  list of its choices, read by the render service and by the suite
  (`src/lib/social/reel/sources.ts`).
- Which sources a workspace uses is the config `social` / `video_sources`
  (Settings → Social & emails → Videos from apps; owners and admins; none by
  default). With one on, Social's menu has **Videos**.
- "Make a video" asks `request_video_render`: a `reel_renders` row with the
  source and its recipe (preset, scene, seed). It shares the reels' monthly
  allowance and waiting line.
- The worker asks the service's `POST /film`. It films the page with the
  network switched off, evens out the sound to about -14 LUFS, measures the
  finished file and uploads it only if nothing is wrong (`render/check.mjs`):
  shape, length and size, picture and sound in step, black or frozen
  pictures, silence, too quiet, clipping, flashing (more than three flashes in
  any second, or red ones), and any error on the page. A measurement that
  can't be made is a fail.
- What was measured is kept (`reel_renders.checks`), and
  `file_social_video_draft` refuses a video without a clean one. It files ONE
  draft; nothing is scheduled or posted, and nothing is retried by itself.
- A video can take longer to make than Node's `fetch` waits for a first word (5
  minutes), so after a minute the service sends its headers and then a space
  every minute. From then on `ok` in the answer says how it went, not the
  status.
- The service joins and measures a second of test video when it starts, and
  doesn't start if it can't: the image's ffmpeg is older than a laptop's.
- The flashing check follows the WCAG measure on a small copy of each frame.
  It is a careful screen, not a certified photosensitivity test.

To go live: apply `20270406000100_social_video_sources.sql`, then deploy the
render service again (it is uploaded by hand, see
[reels-plan.md](reels-plan.md)), then the web and worker. An older render
service answers "not found", which becomes a failed video, never a draft.

## Step 2, as built

The checks point things out on Social → Videos and on the post itself. In this
step they advise: a person can still schedule a post they flagged. Refusing to
post, trying again by itself and the weekly limit belong to step 4.

- **A look is queued with the draft.** Filing a video from a source puts one
  row in `social_video_reviews`, by a trigger, in the same step.
- **Stills come from the very file that would be posted.** The worker asks the
  render service's `POST /look` for eight, the first and last picture
  included, through a short-lived link. It shares the service's one-at-a-time
  lock; when that is busy the look goes back in line.
- **The reviewer** (`src/lib/social/reel/reviewer.ts`) sees the stills, what
  the app normally looks like (`looks` in `source.json`), the measured sound,
  the words for every place, the brand's name and site, and the last ten
  things people said it missed. It isn't told anything about why the video or
  words were chosen.
- **Code decides** (`settle`): it must have described every still and found
  nothing. A refusal, an answer cut short, no allowance left, a timeout or an
  error is "Couldn't be checked", never a pass. Nothing is retried by itself.
- **A look belongs to a fingerprint** of the post's files and words, taken when
  it is claimed. Change either and the page says "Changed since its check" and
  offers "Check again" (ten a day for one post, since each uses AI allowance).
  The same file and words can't be asked about twice for a better answer.
- **"It missed something"** keeps a person's words on a look that passed. They
  can only make the reviewer look harder; they never excuse anything.
- **Repeats and rules** (`src/lib/social/reel/repeat.ts`) is plain code, worked
  out when the page is read, against the brand's posts that went out or are
  scheduled: the same sound and scene within 14 days, nearly the same caption
  or the same opening line within 60, the wrong brand, no place picked, no
  caption of its own, and each network's own limits (`checkPlace`).

What it can't do: hear the sound, see what happens between two stills, or
promise it catches everything. How well it judges should be watched on real
videos before step 4 leans on it.

To go live: apply `20270407000100_social_video_reviews.sql`, then deploy the
render service from this code, then the web and worker. An older render service
answers "not found", which becomes "Couldn't be checked".

## Step 3, as built

- Two more folders in `render/sources`, and a line each in
  `src/lib/social/reel/sources.ts`. Nothing else in the suite changed: no
  migration, and no names in its code paths.
- **Unwell equations:** eight equations, each by itself, mutating, or in a
  meltdown that runs through the others.
- **Mega binaural loom:** eight pieces, each steady, slowing down, or changing
  patterns. "Headphones on" is in the picture, because the effect needs them.
- The page is now also told how long the video is (`seconds`), so a change can
  be fitted to it.

To go live: deploy the render service from this code **first**, then the web
and worker, then switch the apps on under Settings → Social & emails → Videos
from apps. An older render service refuses a source it doesn't have, which
becomes a failed video, never a draft.

## Step 4, as built ("Ask me first")

Nothing here posts, schedules or approves. "Automatic" isn't built, and rule 6
is unchanged.

- **The setting** is the config `social` / `autopilot`: for each brand, on or
  off, the weekdays, the time, the apps to take turns with and the length. One
  video a day at most, so the days ticked are the weekly limit. The suggested
  start is Monday, Wednesday and Friday, switched off. Only an owner can save
  it, and it can't be proposed by the assistant: triggers on `configs` and
  `config_proposals` hold both, and it isn't in the assistant's list.
- **A run** (`social_autopilot_runs`) is made once per brand and day, two days
  ahead, for a brand with an account in use. The worker
  (`src/lib/social/reel/autopilot-worker.ts`) is handed one step at a time and
  shares the video maker's one-at-a-time line.
- **What to film** is picked by code (`pickRecipe`): the app longest without a
  video, then a sound and scene it hasn't had for 17 days.
- **The words** (`src/lib/social/reel/video-writer.ts`) are written after the
  film, from stills of the finished file, with the brand's voice, style notes,
  lessons, recent captions and `openingGuide()`: one caption for Instagram and
  Facebook and one for TikTok. It doesn't go through `writeDraft`, whose prompt
  is about photos and leaves gaps for the owner to fill in. The check is asked
  for once the words are on, not when the video is filed.
- **After the checks** code decides (`nextMove`): nothing found is ready;
  something about the words is written again on the same video; anything else
  is filmed again, and the draft it replaces is taken away; a look that broke is
  asked for once more. Three tries in all. What only a person can put right
  (the wrong brand, no place to post) stops at once.
- **Ready** means the draft waits in Review, pencilled in for its time, even
  where approval isn't required. `finish_social_autopilot_run` checks for
  itself that the last look passed on exactly this file and these words.
- **Anything else** stays a plain draft, not in Review, so "Approve all" can't
  take it along. The reasons are on Social → Videos and the team is told once.
- **A draft a person touched is theirs.** If its words, files, time or review
  changed since the autopilot left it, the run ends as "Taken over".
- **Two in a row that needed a person** pause that brand until an owner saves
  the setting again. Running out of an allowance skips a day and doesn't pause.
- **Turning one down teaches it.** "Send back" with a note on a video whose
  check passed keeps the note on that check, like "It missed something". The
  reviewer and the writer are both shown the last ten.

## "Automatic", as built ("Post it by itself")

The owner said yes to the change of rule 6 on 29 Dec 2026
(`20270420000100_social_autopilot_automatic.sql`).

- **The setting**: the brand's `mode` ("ask" or "automatic"), an owner's
  alone like the rest, with TikTok's choices for these posts (`tiktok_privacy`,
  "Only you" until TikTok audits the app; `tiktok_brand`, its "Your brand"
  mark; comments, duets and stitches off).
- **Scheduling**: `finish_social_autopilot_run` schedules a pass for its time
  with `approved_via = 'autopilot'` and nobody's name, at least 12 hours
  ahead. The approval trigger takes that kind of approval only when an
  autopilot run made the post, the brand is on Automatic and the latest look
  passed on exactly these words and files, whoever writes the row.
- **What holds it in Review instead**, with the reason on the run and in the
  team's message: less than 12 hours to go, an account that needs connecting
  again, the last two posts it scheduled both failed (until an owner saves
  the setting again), or a network rule the post doesn't meet.
- **Stopping it**: "Stop it" on the post (`stop_social_autopilot_post`,
  anyone who can approve), changing its words or files, or switching the
  brand back to "Ask me first" all put it back in Review. The calendar
  marks it "Going by itself".
- **Not built**: asking the network afterwards whether a post is really
  there (a failed send already counts toward the pause).

To go live: apply `20270408000100_social_autopilot.sql`, then deploy the web and
worker. The render service doesn't change. Then an owner switches it on.

## Step 5, as built

It changes what is filmed and how it opens. It can't change the checks, the
limits, the days, the time, the length or the accounts. No model decides any of
it or writes the note; there is nothing to bill.

- **Results at the same age.** `social_post_stats` keeps each post's figures as
  first read after two days (`day2`) and after seven (`day7`), and a post is
  read as it passes each mark.
- **Against the account's own usual** (`timesByPost` in
  `src/lib/social/reel/learn.ts`): the median of every feed post on that
  account at that age, once there are four. Views, saves and shares weigh 3,
  comments 2, likes 1. Small counts are damped, and no figure counts for more
  than five times the usual.
- **What a video was made from** is read off its `reel_renders` row and its
  run: app, sound, scene, length and the kind of opening asked for. An opening
  a person rewrote isn't counted.
- **Nothing before eight videos** with results, or from fewer than three of a
  kind, and a few of a kind count for less than many (`leanings`).
- **The next one** (`pickRecipe`): 7 in 10 take the most promising sound and
  scene that is fresh, never the same app three times running; the rest take
  turns as before. An owner can have a sound used often (about every other
  video while one is fresh) or never, and can switch learning off.
- **The opening** (`pickOpening`): 7 in 10 use the best kind while one beats the
  usual. The words are now asked for with the kind recorded when filming
  started; step 4 could record one kind and ask for the next.
- **The captions** also see how the brand's posts did (`resultsLearning`),
  while the content plan's "learn from results" is on.
- **Shown** on Social → Videos under "What works", and as a note to the team
  each Monday from 9 (`social_learning_notes`, one per brand and week). It names
  the day and the length too, for the owner to act on: changing the time by
  itself was in the plan and was left out, since those are the owner's settings.
- **TikTok's numbers** (`src/lib/social/tiktok-stats.ts`): views, likes,
  comments and shares of public videos. TikTok gives no saves. It needs the
  `video.list` permission, asked for only where `TIKTOK_VIDEO_STATS=true`, and
  each account connected again afterwards.

What it can't do: prove a cause. With three posts a week it sees small numbers,
and a good week for the account can flatter whatever went out in it.

To go live: apply `20270409000100_social_learner.sql`, then deploy the web and
worker. The render service doesn't change. TikTok's part waits for its keys and
the permission.

## For the owner

- Make the TikTok and Instagram accounts. Instagram must be a **professional**
  account linked to a Facebook Page, because the suite connects it that way.
- Choose the brand's name.
- Say whether the live site has its Meta and TikTok keys, and where TikTok's
  review stands. It has the longest wait.
- Say yes or no to the change to rule 6 above.
