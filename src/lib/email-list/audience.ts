import { z } from "zod";

/**
 * Who a campaign goes to (the database checks it again and works out the
 * people: `private.email_audience`).
 *   all      everyone subscribed
 *   booked   subscribed people who have booked before
 *   session  the people booked on one class date: ONLY for news about that
 *            class; goes even to people who unsubscribed from marketing
 *   tag      subscribed people with a tag
 */
export const audienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("booked") }),
  z.object({ kind: z.literal("session"), session_id: z.string().uuid() }),
  z.object({ kind: z.literal("tag"), tag: z.string().trim().min(1).max(40) }),
]);
export type Audience = z.infer<typeof audienceSchema>;

export const isClassNews = (audience: Audience) => audience.kind === "session";

/** What the database's sending check answers, in words for the setup checklist. */
export const SENDING_PROBLEMS: Record<string, string> = {
  no_sender: "Add the address your emails come from.",
  domain_unverified: "Verify your sending domain (add the DNS records, then press Check again).",
  no_address: "Add your postal mailing address. The law asks for one in every marketing email.",
};

export const SUBSCRIBER_STATUSES = [
  "pending",
  "subscribed",
  "unsubscribed",
  "bounced",
  "complained",
] as const;
export type SubscriberStatus = (typeof SUBSCRIBER_STATUSES)[number];

export const STATUS_WORDS: Record<SubscriberStatus, string> = {
  pending: "Waiting to confirm",
  subscribed: "Subscribed",
  unsubscribed: "Unsubscribed",
  bounced: "Bounced",
  complained: "Marked as spam",
};

/** The line shown wherever someone books, when "Add people who book to my list" is on. */
export const BOOKING_LIST_NOTICE = "We'll also send you occasional news. Unsubscribe any time.";
