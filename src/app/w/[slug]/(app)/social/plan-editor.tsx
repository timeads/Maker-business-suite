"use client";

import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { comingReviewDay, monthEnd } from "@/lib/social/month";
import type { SocialPlan } from "@/lib/social/plan";
import { savePlanWhole } from "./month-actions";

const WEEKS = ["first", "second", "third", "fourth"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Topic = SocialPlan["topics"][number];
type Slot = SocialPlan["slots"][number];
type BrandChoice = { id: string; name: string; main: boolean };

const slugify = (name: string, taken: Set<string>) => {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 34) || "topic";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
};

const dayWords = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** What a posting day's choice is, as one value for its select. */
const fillValue = (slot: Slot) =>
  slot.fill === "claude"
    ? "claude"
    : slot.fill === "projects"
      ? "projects"
      : slot.topic
        ? `t:${slot.topic}`
        : "any";

/**
 * The content plan as the Content Hub laid it out: the monthly schedule, the
 * topics, and the posting days with one time. Every change saves by itself
 * (the whole plan through `savePlanWhole`, checked on the server); the
 * month's day-by-day list beside it is drawn by the server from what's saved.
 */
export function PlanEditor({
  slug,
  initial,
  brand,
  brands,
  projectCounts,
  today,
  zone,
  canEdit,
}: {
  slug: string;
  initial: SocialPlan;
  /** The brand whose review day and posting days are shown. */
  brand: BrandChoice;
  /** Every live brand, for "Designed as". */
  brands: BrandChoice[];
  /** How many projects each "from projects" topic has. */
  projectCounts: Record<string, number>;
  /** Today on the workspace's clock, YYYY-MM-DD. */
  today: string;
  /** "ET", "PT"…: the workspace's clock, for the time. */
  zone: string;
  canEdit: boolean;
}) {
  const [plan, setPlan] = useState(initial);
  const [status, setStatus] = useState<"saved" | "saving" | "waiting" | { error: string }>("saved");
  const [, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(plan);
  const [newName, setNewName] = useState("");
  const [newFrom, setNewFrom] = useState<"projects" | "claude">("projects");

  const save = () => {
    setStatus("saving");
    const body = latest.current;
    startTransition(async () => {
      const result = await savePlanWhole(slug, body);
      if (latest.current !== body) return; // a later change will save again
      setStatus(result.error ? { error: result.error } : "saved");
    });
  };

  const change = (next: SocialPlan, quick = false) => {
    latest.current = next;
    setPlan(next);
    setStatus("waiting");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, quick ? 50 : 700);
  };

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // This brand's review day: its own, or for the main brand the one that names no brand.
  const brandKey = brand.main ? null : brand.id;
  const ownsDay = (day: SocialPlan["review_days"][number]) =>
    day.brand_id === brand.id || (brand.main && day.brand_id === null);
  const review = plan.review_days.find(ownsDay) ?? null;
  const setReview = (patch: Partial<SocialPlan["review_days"][number]>) => {
    const base = review ?? { brand_id: brandKey, week: 1, weekday: 1, lead_days: 10, auto: false };
    const next = { ...base, ...patch, brand_id: brandKey };
    change(
      { ...plan, review_days: [...plan.review_days.filter((d) => !ownsDay(d)), next] },
      patch.auto !== undefined,
    );
  };

  const mine = (slot: Slot) => slot.brand_id === brand.id || (brand.main && slot.brand_id === null);
  const mySlots = plan.slots.filter(mine);
  const time = mySlots[0]?.time ?? "10:00";
  const setSlots = (slots: Slot[], quick = false) =>
    change({ ...plan, slots: [...plan.slots.filter((s) => !mine(s)), ...slots] }, quick);

  const toggleDay = (weekday: number) => {
    const on = mySlots.some((slot) => slot.weekday === weekday);
    setSlots(
      on
        ? mySlots.filter((slot) => slot.weekday !== weekday)
        : [
            ...mySlots,
            { weekday, time, topic: null, fill: "claude" as const, brand_id: brandKey },
          ].sort((a, b) => a.weekday - b.weekday),
      true,
    );
  };
  const setDayFill = (weekday: number, value: string) =>
    setSlots(
      mySlots.map((slot) =>
        slot.weekday !== weekday
          ? slot
          : value === "claude" || value === "projects"
            ? { ...slot, fill: value, topic: null }
            : { ...slot, fill: "topic", topic: value.startsWith("t:") ? value.slice(2) : null },
      ),
      true,
    );
  const setTime = (value: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return;
    setSlots(mySlots.map((slot) => ({ ...slot, time: value })));
  };

  const setTopic = (id: string, patch: Partial<Topic>) =>
    change({
      ...plan,
      topics: plan.topics.map((topic) => (topic.id === id ? { ...topic, ...patch } : topic)),
    });
  const removeTopic = (id: string) =>
    change(
      {
        ...plan,
        topics: plan.topics.filter((topic) => topic.id !== id),
        slots: plan.slots.map((slot) =>
          slot.topic === id ? { ...slot, topic: null, fill: "topic" as const } : slot,
        ),
      },
      true,
    );
  const addTopic = () => {
    const name = newName.trim().slice(0, 40);
    if (!name || plan.topics.length >= 12) return;
    const id = slugify(name, new Set(plan.topics.map((topic) => topic.id)));
    change(
      {
        ...plan,
        topics: [
          ...plan.topics,
          {
            id,
            name,
            about: "",
            from: newFrom,
            makes: "caption",
            design_brand_id: null,
          },
        ],
      },
      true,
    );
    setNewName("");
  };

  // The coming month, worked out as the plan stands now.
  const day = review ?? { week: 1, weekday: 1, lead_days: 10, auto: false };
  const start = comingReviewDay(today, day);
  const end = monthEnd(start, day);
  const writeOn = new Date(`${start}T00:00:00Z`);
  writeOn.setUTCDate(writeOn.getUTCDate() - day.lead_days);
  const writeDay = writeOn.toISOString().slice(0, 10);

  const disabled = !canEdit;

  return (
    <div className="flex flex-col gap-6">
      <div className="text-meta flex justify-end" aria-live="polite">
        {!canEdit ? (
          <span className="text-muted-foreground">Only an owner or admin can change the plan.</span>
        ) : typeof status === "object" ? (
          <span className="text-brick">{status.error}</span>
        ) : (
          <span className="text-muted-foreground">{status === "saved" ? "Saved" : "Saving…"}</span>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle as="h3">Monthly schedule</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            I review on the
            <Select
              aria-label="Which week"
              className="w-28"
              value={day.week}
              disabled={disabled}
              onChange={(event) => setReview({ week: Number(event.target.value) })}
            >
              {WEEKS.map((week, index) => (
                <option key={week} value={index + 1}>
                  {week}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Day of the week"
              className="w-36"
              value={day.weekday}
              disabled={disabled}
              onChange={(event) => setReview({ weekday: Number(event.target.value) })}
            >
              {DAYS.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </Select>
            of each month.
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            Write the month&apos;s drafts
            <Input
              type="number"
              aria-label="Days before"
              min={0}
              max={21}
              className="w-20"
              value={day.lead_days}
              disabled={disabled}
              onChange={(event) => {
                const lead = Math.max(0, Math.min(21, Number(event.target.value) || 0));
                setReview({ lead_days: lead });
              }}
            />
            days before.
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={day.auto}
              disabled={disabled}
              onChange={(event) => setReview({ auto: event.target.checked })}
            />
            Draft the month by itself, ready for me to review
          </label>
          <div className="bg-sunken flex flex-col gap-1.5 rounded-lg p-3 text-sm">
            {review ? (
              <p>
                <span className="font-semibold">Next review day:</span>{" "}
                {dayWords(start, { weekday: "long", month: "long", day: "numeric" })}, for{" "}
                {dayWords(start, { month: "long" })} (
                {dayWords(start, { weekday: "short", month: "short", day: "numeric" })} to{" "}
                {dayWords(end, { weekday: "short", month: "short", day: "numeric" })}).
              </p>
            ) : (
              <p>
                <span className="font-semibold">No review day yet.</span> Pick one above to plan
                your month.
              </p>
            )}
            <p>
              <span className="font-semibold">Drafts:</span>{" "}
              {review && day.auto
                ? `written by themselves on ${dayWords(writeDay, { weekday: "long", month: "long", day: "numeric" })}, a post for each open posting day.`
                : "nothing is drafted by itself. Press “Draft the month now” when you're ready, or tick the box above."}
            </p>
            <p>
              <span className="font-semibold">Project posts</span> are carousels from your
              projects&apos; photos that haven&apos;t been posted.{" "}
              <span className="font-semibold">Claude topics</span> are written by Claude from each
              topic&apos;s note. Every one waits in Review; nothing goes out until someone approves
              it.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h3">Topics</CardTitle>
          <CardDescription>
            What posts are about. Project topics are filled from the photos in your projects; pick
            one when you add a project. Claude topics are written by Claude from the sources in
            their note.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {plan.topics.length > 0 && (
            <ul className="border-border divide-border flex flex-col divide-y rounded-lg border">
              {plan.topics.map((topic) => (
                <li key={topic.id} className="flex flex-col gap-2 p-2.5">
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Topic name"
                      value={topic.name}
                      maxLength={40}
                      disabled={disabled}
                      onChange={(event) => setTopic(topic.id, { name: event.target.value })}
                      className="min-w-0 flex-1"
                    />
                    <Badge tone={topic.from === "projects" ? "closed" : "open"}>
                      {topic.from === "projects"
                        ? `Project photos · ${projectCounts[topic.id] ?? 0} ${(projectCounts[topic.id] ?? 0) === 1 ? "project" : "projects"}`
                        : "Written by Claude"}
                    </Badge>
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${topic.name}`}
                        onClick={() => removeTopic(topic.id)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                  {topic.from === "claude" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        aria-label={`What ${topic.name} draws on`}
                        placeholder="What it's about, and where Claude should draw it from"
                        value={topic.about}
                        maxLength={300}
                        disabled={disabled}
                        onChange={(event) => setTopic(topic.id, { about: event.target.value })}
                        className="min-w-48 flex-1"
                      />
                      <span className="text-meta text-muted-foreground">Designed as</span>
                      <Select
                        aria-label={`How ${topic.name} is designed`}
                        className="w-52"
                        disabled={disabled}
                        value={
                          topic.makes === "slides" ? (topic.design_brand_id ?? "own") : "words"
                        }
                        onChange={(event) => {
                          const value = event.target.value;
                          setTopic(
                            topic.id,
                            value === "words"
                              ? { makes: "caption", design_brand_id: null }
                              : {
                                  makes: "slides",
                                  design_brand_id: value === "own" ? null : value,
                                },
                          );
                        }}
                      >
                        <option value="words">Words only, no slides</option>
                        <option value="own">Slides in the post&apos;s brand</option>
                        {brands.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {choice.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEdit && plan.topics.length < 12 && (
            <form
              className="flex flex-col gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                addTopic();
              }}
            >
              <Label htmlFor="new-topic">New topic</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="new-topic"
                  placeholder="Inspiration"
                  value={newName}
                  maxLength={40}
                  onChange={(event) => setNewName(event.target.value)}
                  className="min-w-48 flex-1"
                />
                <Select
                  aria-label="Filled from"
                  className="w-52"
                  value={newFrom}
                  onChange={(event) => setNewFrom(event.target.value as "projects" | "claude")}
                >
                  <option value="projects">From project photos</option>
                  <option value="claude">Written by Claude</option>
                </Select>
                <Button type="submit" variant="outline" disabled={!newName.trim()}>
                  Add
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h3">Posting days</CardTitle>
          <CardDescription>
            The days posts go out, and which topic each day carries.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Posting days">
            {SHORT.map((name, weekday) => {
              const on = mySlots.some((slot) => slot.weekday === weekday);
              return (
                <Button
                  key={name}
                  type="button"
                  size="sm"
                  variant={on ? "dark" : "outline"}
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => toggleDay(weekday)}
                >
                  {name}
                </Button>
              );
            })}
          </div>
          {mySlots.length > 0 && (
            <ul className="border-border divide-border flex flex-col divide-y rounded-lg border">
              {[...new Set(mySlots.map((slot) => slot.weekday))].map((weekday) => {
                const slot = mySlots.find((s) => s.weekday === weekday)!;
                return (
                  <li key={weekday} className="flex items-center gap-3 px-3 py-2">
                    <span className="flex-1 text-sm">{DAYS[weekday]}</span>
                    <Select
                      aria-label={`What goes out on ${DAYS[weekday]}`}
                      className="w-60"
                      value={fillValue(slot)}
                      disabled={disabled}
                      onChange={(event) => setDayFill(weekday, event.target.value)}
                    >
                      <option value="claude">Claude topics, in turn</option>
                      <option value="projects">Any project photos</option>
                      <option value="any">Anything</option>
                      {plan.topics.map((topic) => (
                        <option key={topic.id} value={`t:${topic.id}`}>
                          {topic.name}
                        </option>
                      ))}
                    </Select>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="post-time">Time ({zone})</Label>
            <Input
              id="post-time"
              type="time"
              className="w-36"
              value={time}
              disabled={disabled || mySlots.length === 0}
              onChange={(event) => setTime(event.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h3">House style</CardTitle>
          <CardDescription>
            How you sound. Claude reads this before every draft, with each brand&apos;s own style
            notes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            aria-label="House style"
            rows={4}
            maxLength={3000}
            value={plan.style_notes}
            disabled={disabled}
            onChange={(event) => change({ ...plan, style_notes: event.target.value })}
          />
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={plan.hooks}
              disabled={disabled}
              onChange={(event) => change({ ...plan, hooks: event.target.checked })}
            />
            <span>
              Open each draft with a strong first line
              <span className="text-muted-foreground block text-xs">
                Claude picks a kind of opening that makes people stop scrolling (a before and after,
                a question, a tip from the workbench…) and changes it up across the month. It only
                uses facts you gave it, and your house style still comes first.
              </span>
            </span>
          </label>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={plan.business_facts}
              disabled={disabled}
              onChange={(event) => change({ ...plan, business_facts: event.target.checked })}
            />
            <span>
              Tell Claude what&apos;s going on in the business
              <span className="text-muted-foreground block text-xs">
                Drafts know your coming classes with places left, what&apos;s back in stock and what
                people are buying most, and may mention one where it fits. Never prices, place
                counts or stock levels; a full class is never mentioned. Only for your main
                brand&apos;s posts.
              </span>
            </span>
          </label>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={plan.learn_from_results}
              disabled={disabled}
              onChange={(event) => change({ ...plan, learn_from_results: event.target.checked })}
            />
            <span>
              Learn from how your posts did
              <span className="text-muted-foreground block text-xs">
                Once a few posts have results, Claude sees which ones people liked, commented on,
                shared and saved most and least over the last three months, and leans toward what
                worked. It never copies an old caption or mentions the numbers.
              </span>
            </span>
          </label>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={plan.stories_with_posts}
              disabled={disabled}
              onChange={(event) => change({ ...plan, stories_with_posts: event.target.checked })}
            />
            <span>
              Make a Story for each post the monthly run drafts
              <span className="text-muted-foreground block text-xs">
                Each post also gets an Instagram Story draft, a few hours after it: its cover laid
                out tall, or its first photo with its opening line. You review and approve Stories
                like any other post.
              </span>
            </span>
          </label>
        </CardContent>
      </Card>
    </div>
  );
}
