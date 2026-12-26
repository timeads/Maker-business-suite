import type { BadgeTone } from "@/components/ui/badge";
import type { SetupSteps } from "@/components/email-list/setup-checklist";
import { domainVerified, type TestSettings } from "@/lib/email-list/test-send";
import { whenWords } from "@/lib/email-list/schedule-time";

export type { SetupSteps };

/** The settings columns the campaign screens read (no secrets live there). */
export const SETTINGS_COLUMNS =
  "sender_name, sender_email, reply_to, mailing_address, domain, dkim_verified, return_path_verified";

/**
 * Where setup has got to. The database's answer (`email_sending_problem`)
 * decides whether sending is ready; the settings row fills in the rest.
 */
export function setupSteps(settings: TestSettings | null, problem: string | null): SetupSteps {
  if (problem === null) return { sender: true, domain: true, address: true };
  return {
    sender: Boolean(settings?.sender_email) && problem !== "no_sender",
    domain: domainVerified(settings) && problem !== "domain_unverified" && problem !== "no_sender",
    address: Boolean(settings?.mailing_address.trim()) && problem !== "no_address",
  };
}

export type CampaignStatus = "draft" | "scheduled" | "sending" | "sent" | "canceled";

export function statusBadge(
  status: string,
  scheduledAt: string | null,
  zone: string,
  now: Date = new Date(),
): { tone: BadgeTone; words: string } {
  switch (status) {
    case "scheduled":
      return {
        tone: "open",
        words: scheduledAt ? `Scheduled for ${whenWords(scheduledAt, zone, now)}` : "Scheduled",
      };
    case "sending":
      return { tone: "waiting", words: "Sending" };
    case "sent":
      return { tone: "good", words: "Sent" };
    case "canceled":
      return { tone: "closed", words: "Canceled" };
    default:
      return { tone: "closed", words: "Draft" };
  }
}

/** Who a campaign went to, in words. `dates` names the class dates by id. */
export function audienceWords(audience: unknown, dates: Map<string, string> = new Map()): string {
  const a = (audience ?? {}) as { kind?: string; tag?: string; session_id?: string };
  switch (a.kind) {
    case "all":
      return "Everyone subscribed";
    case "booked":
      return "Subscribed people who've booked before";
    case "tag":
      return `Subscribed people tagged “${a.tag ?? ""}”`;
    case "session": {
      const date = a.session_id ? dates.get(a.session_id) : undefined;
      return date ? `Class news: people booked on ${date}` : "Class news: one class date";
    }
    default:
      return "Unknown";
  }
}

export type Figures = {
  total: number;
  waiting: number;
  sent: number;
  failed: number;
  unsure: number;
  skipped: number;
  delivered: number;
  bounced: number;
  complained: number;
  unsubscribed: number;
  opened: number;
  clicked: number;
};

export function readFigures(raw: unknown): Figures {
  const r = (raw ?? {}) as Record<string, unknown>;
  const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : Number(r[k] ?? 0) || 0);
  return {
    total: n("total"),
    waiting: n("waiting"),
    sent: n("sent"),
    failed: n("failed"),
    unsure: n("unsure"),
    skipped: n("skipped"),
    delivered: n("delivered"),
    bounced: n("bounced"),
    complained: n("complained"),
    unsubscribed: n("unsubscribed"),
    opened: n("opened"),
    clicked: n("clicked"),
  };
}

/** "214 people" / "1 person". */
export const people = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
