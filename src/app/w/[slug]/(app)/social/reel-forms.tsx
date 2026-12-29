"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { SubmitButton } from "@/components/ui/submit-button";
import type { VideoSource } from "@/lib/social/reel/sources";
import type { BrandAutopilot } from "@/lib/social/reel/autopilot";
import { PRIVACY_LABELS, TIKTOK_PRIVACY } from "@/lib/social/tiktok-options";
import { saveAutopilot, saveVideoSources } from "./actions";
import { checkVideoAgain, makeReel, makeVideo, noteMissed, type ReelState } from "./reel-actions";

/** "Make a reel": a short video from the project's photos and clips, filed as a draft. */
export function MakeReelForm({
  slug,
  projectId,
  brands,
  ready,
  left,
}: {
  slug: string;
  projectId: string;
  /** With more than one brand, the person picks which one the reel is for. */
  brands: { id: string; name: string; main: boolean }[];
  /** The project has at least two photos or clips a reel can use. */
  ready: boolean;
  /** Reels left this month on the plan. */
  left: number;
}) {
  const [state, action] = useActionState<ReelState, FormData>(
    makeReel.bind(null, slug, projectId),
    {},
  );
  const can = ready && left > 0;
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4">
        {brands.length > 1 && (
          <div className="flex flex-col gap-1.5 sm:w-64">
            <Label htmlFor="reel-brand">For</Label>
            <Select
              id="reel-brand"
              name="brand_id"
              defaultValue={brands.find((b) => b.main)?.id ?? brands[0].id}
            >
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="flex flex-col gap-1.5 sm:w-40">
          <Label htmlFor="reel-length">Length</Label>
          <Select id="reel-length" name="length" defaultValue="15">
            <option value="15">15 seconds</option>
            <option value="30">30 seconds</option>
          </Select>
        </div>
      </div>
      <div>
        <SubmitButton variant="outline" disabled={!can} pendingText="Starting…">
          Make a reel
        </SubmitButton>
      </div>
      <p className="text-muted-foreground text-xs">
        {!ready
          ? "Add at least two photos or clips to this project, then you can make a reel from them."
          : left <= 0
            ? "You've made all the reels your plan includes this month."
            : "Your photos and clips in the order they were taken, the finished photos last, with the project's name at the start and your brand at the end. It arrives as a draft for you to look at; nothing is posted until you schedule it."}
      </p>
      <FormMessage>{state.error}</FormMessage>
      {state.message && <p className="text-sm">{state.message}</p>}
    </form>
  );
}

/** "Make a video": one of the workspace's apps, filmed with its own sound, filed as a draft. */
export function MakeVideoForm({
  slug,
  sources,
  brands,
  left,
}: {
  slug: string;
  sources: VideoSource[];
  brands: { id: string; name: string; main: boolean }[];
  /** Reels and videos left this month on the plan. */
  left: number;
}) {
  const [state, action] = useActionState<ReelState, FormData>(makeVideo.bind(null, slug), {});
  const [sourceId, setSourceId] = useState(sources[0].id);
  const source = sources.find((s) => s.id === sourceId) ?? sources[0];
  const pick = (name: string, label: string, options: { id: string | number; name: string }[]) => (
    <div className="flex flex-col gap-1.5 sm:w-52">
      <Label htmlFor={`video-${name}`}>{label}</Label>
      <Select id={`video-${name}`} name={name} key={source.id}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
    </div>
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1.5 sm:w-52">
          <Label htmlFor="video-source">App</Label>
          <Select
            id="video-source"
            name="source"
            value={source.id}
            onChange={(e) => setSourceId(e.target.value)}
          >
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        {pick("preset", "Sound", source.presets)}
        {pick("scene", "Scene", source.scenes)}
        {pick(
          "length",
          "Length",
          source.lengths.map((n) => ({ id: n, name: `${n} seconds` })),
        )}
        {brands.length > 1 && (
          <div className="flex flex-col gap-1.5 sm:w-52">
            <Label htmlFor="video-brand">For</Label>
            <Select
              id="video-brand"
              name="brand_id"
              defaultValue={brands.find((b) => b.main)?.id ?? brands[0].id}
            >
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
      <div>
        <SubmitButton disabled={left <= 0} pendingText="Starting…">
          Make a video
        </SubmitButton>
      </div>
      <p className="text-muted-foreground text-xs">
        {left <= 0
          ? "You've made all the reels and videos your plan includes this month."
          : "Every one comes out different, even with the same choices. It's checked for silence, blank or frozen pictures and unsafe flashing, then arrives as a draft that Claude looks over too (a little of your AI allowance each time); nothing is posted until you schedule it."}
      </p>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </form>
  );
}

/** "Check again": one more look, for a video or words that changed, or a look that broke. */
export function CheckAgainForm({
  slug,
  postId,
  first,
}: {
  slug: string;
  postId: string;
  first: boolean;
}) {
  const [state, action] = useActionState<ReelState, FormData>(
    checkVideoAgain.bind(null, slug, postId),
    {},
  );
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <SubmitButton variant="outline" size="sm" pendingText="Asking…">
        {first ? "Check it" : "Check again"}
      </SubmitButton>
      <FormMessage>{state.error}</FormMessage>
    </form>
  );
}

/** "It missed something": kept, and shown to the reviewer from then on. */
export function MissedForm({
  slug,
  postId,
  reviewId,
}: {
  slug: string;
  postId: string;
  reviewId: string;
}) {
  const [state, action] = useActionState<ReelState, FormData>(
    noteMissed.bind(null, slug, postId, reviewId),
    {},
  );
  return (
    <details>
      <summary className="text-link w-fit cursor-pointer">It missed something</summary>
      <form action={action} className="mt-2 flex flex-col items-start gap-2">
        <Label htmlFor="missed">What did it miss?</Label>
        <Textarea id="missed" name="missed" rows={2} maxLength={500} required />
        <p className="text-muted-foreground text-xs">
          Claude is shown this on every video it checks from now on.
        </p>
        <SubmitButton variant="outline" size="sm" pendingText="Saving…">
          Save
        </SubmitButton>
        <FormMessage>{state.error}</FormMessage>
      </form>
    </details>
  );
}

/** Settings → Social & emails → Videos from apps. */
export function VideoSourcesForm({
  slug,
  sources,
  on,
  brands,
}: {
  slug: string;
  sources: { id: string; name: string; about: string }[];
  on: string[];
  /** The workspace's live brands, and whether these apps are for them. */
  brands: { id: string; name: string; on: boolean }[];
}) {
  const [state, action] = useActionState(saveVideoSources.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-5">
      {sources.map((source) => (
        <label key={source.id} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="sources"
            value={source.id}
            defaultChecked={on.includes(source.id)}
            className="mt-1"
          />
          <span>
            <span className="font-semibold">{source.name}</span>
            <span className="text-muted-foreground block text-xs">{source.about}</span>
          </span>
        </label>
      ))}
      {brands.length > 1 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">Which brands are these for?</legend>
          <input type="hidden" name="brands_asked" value="1" />
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {brands.map((brand) => (
              <label key={brand.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="brands" value={brand.id} defaultChecked={brand.on} />
                {brand.name}
              </label>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            Videos, Claude&apos;s own videos and what you make in the Studio are only for the brands
            you tick.
          </p>
        </fieldset>
      )}
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      <SaveButton pendingText="Saving…" className="w-fit">
        Save
      </SaveButton>
    </form>
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Settings → Social & emails → Videos from apps: one brand's autopilot. Owners only. */
export function AutopilotForm({
  slug,
  brand,
  sources,
  value,
  tiktokOpen = false,
}: {
  slug: string;
  brand: { id: string; name: string };
  /** TikTok has approved the app, so posts others can see can go out. */
  tiktokOpen?: boolean;
  /** The apps switched on for this workspace. */
  sources: { id: string; name: string; presets: { id: string; name: string }[] }[];
  value: BrandAutopilot;
}) {
  const [state, action] = useActionState(saveAutopilot.bind(null, slug, brand.id), {});
  // Never set up yet: every app is offered ticked.
  const fresh = value.sources.length === 0;
  const id = (name: string) => `autopilot-${brand.id}-${name}`;
  return (
    <form
      action={action}
      className="flex flex-col gap-5"
      aria-label={`Autopilot for ${brand.name}`}
    >
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="on" defaultChecked={value.on} className="mt-1" />
        <span>
          <span className="font-semibold">Let Claude make videos for {brand.name}</span>
          <span className="text-muted-foreground block text-xs">
            It films, writes and checks one video for each day you tick.
          </span>
        </span>
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">When a video passes its checks</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="mode"
            value="ask"
            defaultChecked={value.mode !== "automatic"}
            className="mt-1"
          />
          <span>
            <span className="font-semibold">Ask me first</span>
            <span className="text-muted-foreground block text-xs">
              It waits in Review for your OK. Nothing goes out unless a person approves it.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="mode"
            value="automatic"
            defaultChecked={value.mode === "automatic"}
            className="mt-1"
          />
          <span>
            <span className="font-semibold">Post it by itself</span>
            <span className="text-muted-foreground block text-xs">
              It&apos;s scheduled for its time at least 12 hours ahead, and shows on the calendar as
              going by itself. Press &ldquo;Stop it&rdquo; on the post any time before then to put
              it back in Review. It waits for you instead if an account needs connecting again, if
              its last two didn&apos;t go out, or if anyone changes its words. Switch back to
              &ldquo;Ask me first&rdquo; and anything it scheduled goes back to Review.
            </span>
          </span>
        </label>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">On TikTok</legend>
        <div className="flex flex-col gap-1.5 sm:w-72">
          <Label htmlFor={id("tiktok_privacy")}>Who can see the videos it posts itself</Label>
          <Select
            id={id("tiktok_privacy")}
            name="tiktok_privacy"
            defaultValue={tiktokOpen ? value.tiktok_privacy : "SELF_ONLY"}
            disabled={!tiktokOpen}
          >
            {TIKTOK_PRIVACY.map((level) => (
              <option key={level} value={level}>
                {PRIVACY_LABELS[level]}
              </option>
            ))}
          </Select>
          {!tiktokOpen && (
            <p className="text-muted-foreground text-xs">
              &ldquo;Only you&rdquo; until TikTok approves the app. Then come back and choose.
            </p>
          )}
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="tiktok_brand"
            defaultChecked={value.tiktok_brand}
            className="mt-1"
          />
          <span>
            <span className="font-semibold">Mark them as promoting your own brand</span>
            <span className="text-muted-foreground block text-xs">
              TikTok&apos;s &ldquo;Your brand&rdquo; label, for videos that show off your own apps.
            </span>
          </span>
        </label>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">Days</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {DAYS.map((day, n) => (
            <label key={day} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="days"
                value={n}
                defaultChecked={value.days.includes(n)}
              />
              {day}
            </label>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">
          One video for each day you tick, started two days before.
        </p>
      </fieldset>
      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1.5 sm:w-40">
          <Label htmlFor={id("time")}>Time to post</Label>
          <Input id={id("time")} name="time" type="time" defaultValue={value.time} required />
        </div>
        <div className="flex flex-col gap-1.5 sm:w-40">
          <Label htmlFor={id("length")}>Length</Label>
          <Select id={id("length")} name="length" defaultValue={String(value.length)}>
            <option value="15">15 seconds</option>
            <option value="30">30 seconds</option>
          </Select>
        </div>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">Apps to take turns with</legend>
        {sources.map((source) => (
          <label key={source.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="sources"
              value={source.id}
              defaultChecked={fresh || value.sources.includes(source.id)}
            />
            {source.name}
          </label>
        ))}
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="learn" defaultChecked={value.learn} className="mt-1" />
        <span>
          <span className="font-semibold">Learn from how videos do</span>
          <span className="text-muted-foreground block text-xs">
            Once 8 videos have results, about 7 in 10 lean toward what did well and the rest try
            something else.
          </span>
        </span>
      </label>
      <details>
        <summary className="text-link w-fit cursor-pointer text-sm">Choose sounds yourself</summary>
        <div className="mt-3 grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {sources.map((source) => (
            <fieldset key={source.id} className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold">{source.name}</legend>
              {source.presets.map((preset) => {
                const key = `${source.id}/${preset.id}`;
                return (
                  <div key={key} className="flex items-center justify-between gap-3">
                    <Label htmlFor={id(key)} className="font-normal">
                      {preset.name}
                    </Label>
                    <Select
                      id={id(key)}
                      name={`sound:${key}`}
                      className="w-36"
                      defaultValue={
                        value.often.includes(key)
                          ? "often"
                          : value.never.includes(key)
                            ? "never"
                            : ""
                      }
                    >
                      <option value="">In turn</option>
                      <option value="often">Often</option>
                      <option value="never">Never</option>
                    </Select>
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
      </details>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      <SaveButton pendingText="Saving…" className="w-fit">
        Save
      </SaveButton>
    </form>
  );
}
