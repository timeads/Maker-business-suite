import { z } from "zod";
import { localDay, zonedTimeToUtc } from "../bookings/slots";

/**
 * A workspace's content plan: what it posts about, when, in what voice, and
 * the links on its link page. Data, like every setting: `configs`, module
 * "social".
 */
export const SOCIAL_MODULE = "social";
export const PLAN_KEY = "plan";
export const LINKS_KEY = "links";

const id = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const socialPlanSchema = z.object({
  version: z.literal(1),
  /** The kinds of post the business makes: process shots, new work, workshops… */
  topics: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(40),
        about: z.string().trim().max(300).default(""),
        /**
         * Who fills this topic's times in the monthly run: "claude" writes a
         * post from the topic, "projects" makes a carousel from a project's
         * photos that haven't been posted yet.
         */
        from: z.enum(["claude", "projects"]).default("claude"),
        /**
         * What Claude writes for it: "caption", the words for a post (with a
         * project's photos for a "projects" topic), or "slides", a designed
         * carousel in the brand's kit (over a project's photos for a
         * "projects" topic) with its caption. Always a draft for a person.
         */
        makes: z.enum(["caption", "slides"]).default("caption"),
        /**
         * The brand whose kit its slides are designed in ("Designed as"). Null:
         * the brand the post is for. Only the look: the words still follow the
         * post's own brand.
         */
        design_brand_id: z.string().uuid().nullable().default(null),
      }),
    )
    .max(12)
    .default([]),
  /** The times it likes to post each week, each with the topic that usually goes there. */
  slots: z
    .array(
      z.object({
        weekday: z.number().int().min(0).max(6),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        topic: id.nullable().default(null),
        /**
         * How the time is filled when it names no topic: "topic" (the named
         * topic, or anything), "claude" (the topics Claude writes, taking turns)
         * or "projects" (a carousel from any project's new photos).
         */
        fill: z.enum(["topic", "claude", "projects"]).default("topic"),
        /** The brand this time is for. Null: the main brand. */
        brand_id: z.string().uuid().nullable().default(null),
      }),
    )
    .max(21)
    .default([]),
  /** How the business sounds. Claude reads this before drafting anything. */
  style_notes: z.string().trim().max(3000).default(""),
  /**
   * Whether Claude's drafts open with a strong first line, from the kinds
   * in `hooks.ts` (only ever filled from facts the business gave).
   */
  hooks: z.boolean().default(true),
  /**
   * Whether drafts are told what is going on at the business: coming
   * classes, items back in stock, what people buy most (`business-facts.ts`).
   */
  business_facts: z.boolean().default(true),
  /**
   * Whether drafts are told which of the business's own recent posts people
   * engaged with most and least (`results.ts`, `resultsLearning`).
   */
  learn_from_results: z.boolean().default(true),
  /**
   * Whether the monthly run also drafts an Instagram Story beside each post
   * it drafts (`story.ts`: the post's cover or first photo, no model). Off by
   * default: each Story is one more draft to review.
   */
  stories_with_posts: z.boolean().default(false),
  /**
   * Each brand's monthly review day: the nth (1 to 4) weekday (0 is Sunday)
   * of the month. The month drafted runs from one review day to the day
   * before the next; it is written `lead_days` before the review day (0: on
   * the day). The run happens by itself only when `auto` is on, which only
   * an owner or admin can switch (saving this config is theirs alone).
   */
  review_days: z
    .array(
      z.object({
        brand_id: z.string().uuid().nullable().default(null),
        week: z.number().int().min(1).max(4).default(1),
        weekday: z.number().int().min(0).max(6).default(1),
        lead_days: z.number().int().min(0).max(21).default(0),
        auto: z.boolean().default(false),
      }),
    )
    .max(20)
    .default([])
    .refine(
      (days) => new Set(days.map((day) => day.brand_id ?? "main")).size === days.length,
      "One review day per brand.",
    ),
});
export type SocialPlan = z.infer<typeof socialPlanSchema>;
export type ReviewDay = SocialPlan["review_days"][number];
export const DEFAULT_PLAN: SocialPlan = socialPlanSchema.parse({ version: 1 });

export function parsePlan(body: unknown): SocialPlan {
  const parsed = socialPlanSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_PLAN;
}

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase());

/** How the page looks. Plain colors and a button shape: nothing that runs. */
export const linkDesignSchema = z.object({
  background: hexColor.default("#f3ecfa"),
  text: hexColor.default("#1f1a2e"),
  button: hexColor.default("#ffffff"),
  button_text: hexColor.default("#1f1a2e"),
  shape: z.enum(["pill", "rounded", "square"]).default("pill"),
  /** How the logo sits: whole (never cropped), or cut to a circle or a rounded square. */
  logo_shape: z.enum(["whole", "circle", "rounded"]).default("whole"),
});
export type LinkDesign = z.infer<typeof linkDesignSchema>;

export const linkPageSchema = z.object({
  version: z.literal(1),
  published: z.boolean().default(false),
  heading: z.string().trim().max(80).default(""),
  intro: z.string().trim().max(300).default(""),
  links: z
    .array(
      z.object({
        id,
        /** A plain link (a button), or a featured card with a picture and a line about it. */
        kind: z.enum(["link", "card"]).default("link"),
        label: z.string().trim().min(1).max(60),
        // Only ordinary web links: nothing that could run script when tapped.
        url: z
          .string()
          .trim()
          .max(500)
          .regex(/^https:\/\/[^\s<>"']+$/),
        /** Switched off: kept here, left off the page. */
        on: z.boolean().default(true),
        /** A card's line under its title. */
        description: z.string().trim().max(200).default(""),
        /** A card's picture: one of the workspace's own photos. */
        image_asset_id: z.string().uuid().nullable().default(null),
      }),
    )
    .max(30)
    .default([]),
  /**
   * The brand the page speaks for: its name heads the page, and its posts'
   * photos are the ones shown. Null: the workspace's main brand.
   */
  brand_id: z.string().uuid().nullable().default(null),
  /** Show the brand's logo above its name. */
  show_logo: z.boolean().default(true),
  /** Show the latest posted photos under the links. */
  show_posts: z.boolean().default(true),
  design: linkDesignSchema.default(() => linkDesignSchema.parse({})),
});
export type LinkPage = z.infer<typeof linkPageSchema>;
export const DEFAULT_LINKS: LinkPage = linkPageSchema.parse({ version: 1 });

export function parseLinkPage(body: unknown): LinkPage {
  const parsed = linkPageSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_LINKS;
}

export type PlannedPost = {
  status: string;
  scheduled_for: string | null;
  planned_for: string | null;
  topic: string | null;
};

export type OpenSlot = { day: string; time: string; topic: string | null; at: string };

/**
 * The plan's posting times over the coming days that nothing is lined up
 * for yet. A slot counts as taken when a post (scheduled, posted, or a draft
 * meant for then) sits on that day at that time, or on that day for the same
 * topic.
 */
export function openSlots(
  plan: SocialPlan,
  posts: PlannedPost[],
  now: Date,
  days: number,
  timeZone: string,
): OpenSlot[] {
  const taken = new Set<string>();
  for (const post of posts) {
    const at = post.scheduled_for ?? post.planned_for;
    if (!at || post.status === "failed") continue;
    const instant = new Date(at);
    const day = localDay(instant, timeZone);
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(instant);
    taken.add(`${day} ${time}`);
    if (post.topic) taken.add(`${day} #${post.topic}`);
  }
  const [y, m, d] = localDay(now, timeZone).split("-").map(Number);
  const open: OpenSlot[] = [];
  for (let offset = 0; offset < days; offset++) {
    const date = new Date(Date.UTC(y, m - 1, d + offset));
    const day = date.toISOString().slice(0, 10);
    for (const slot of plan.slots) {
      if (slot.weekday !== date.getUTCDay()) continue;
      const [hours, minutes] = slot.time.split(":").map(Number);
      const at = zonedTimeToUtc(day, hours * 60 + minutes, timeZone);
      if (!at || at.getTime() <= now.getTime()) continue;
      if (taken.has(`${day} ${slot.time}`)) continue;
      if (slot.topic && taken.has(`${day} #${slot.topic}`)) continue;
      open.push({ day, time: slot.time, topic: slot.topic, at: at.toISOString() });
    }
  }
  return open.sort((a, b) => a.at.localeCompare(b.at));
}

/** How a month went against the plan: posts per topic, and per channel. */
export function monthReview(
  plan: SocialPlan,
  posts: { status: string; topic: string | null; channels: string[] }[],
) {
  const published = posts.filter((post) => post.status === "published");
  const perWeek = new Map<string | null, number>();
  for (const slot of plan.slots) perWeek.set(slot.topic, (perWeek.get(slot.topic) ?? 0) + 1);
  const topics = plan.topics.map((topic) => ({
    id: topic.id,
    name: topic.name,
    posted: published.filter((post) => post.topic === topic.id).length,
    // About four and a third weeks in a month.
    planned: Math.round((perWeek.get(topic.id) ?? 0) * 4.33),
  }));
  const other = published.filter(
    (post) => !post.topic || !plan.topics.some((topic) => topic.id === post.topic),
  ).length;
  const channels = new Map<string, number>();
  for (const post of published) {
    for (const channel of post.channels) channels.set(channel, (channels.get(channel) ?? 0) + 1);
  }
  return {
    posted: published.length,
    failed: posts.filter((post) => post.status === "failed").length,
    topics,
    other,
    channels: [...channels].sort((a, b) => b[1] - a[1]),
  };
}

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
