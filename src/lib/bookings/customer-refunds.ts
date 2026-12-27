import { z } from "zod";
import { formatMoney } from "../dashboard/format";
import type { RefundOutcome } from "./refunds";

/**
 * "Customers who cancel get their money back automatically if they cancel at
 * least N hours before the start" (config "bookings" / "customer_refunds",
 * Settings → Bookings). On, 24 hours, by default. Off, a customer's own
 * cancel frees the place and nothing more, as before.
 *
 * Only a booking paid online through Stripe on our booking page is ever
 * refunded by itself (`paid_online`); Eventbrite, the shop, the door or a
 * place added by hand has nothing for us to refund. Pure, so the window and
 * the words are tested alone; the refund itself is `refundBooking`.
 */
export const CUSTOMER_REFUNDS_KEY = "customer_refunds";

/** Thirty days, the most the setting takes. */
export const MAX_REFUND_HOURS = 30 * 24;

export const customerRefundsSchema = z.object({
  version: z.literal(1),
  on: z.boolean().default(true),
  /** How many hours before the start a customer must cancel to be refunded. */
  hours: z.number().int().min(0).max(MAX_REFUND_HOURS).default(24),
});
export type CustomerRefunds = z.infer<typeof customerRefundsSchema>;

export const DEFAULT_CUSTOMER_REFUNDS: CustomerRefunds = customerRefundsSchema.parse({
  version: 1,
});

export function parseCustomerRefunds(body: unknown): CustomerRefunds {
  const parsed = customerRefundsSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_CUSTOMER_REFUNDS;
}

/** What a person typed in the hours box, as whole hours; null if unusable. */
export function refundHoursFromBox(value: string): number | null {
  const text = value.trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  const hours = Number.parseInt(text, 10);
  return hours <= MAX_REFUND_HOURS ? hours : null;
}

/** The setting in a sentence, for the saved message and those who can't change it. */
export function customerRefundsWords(settings: CustomerRefunds): string {
  if (!settings.on) {
    return "Customers who cancel from their booking link aren't refunded automatically; you refund them yourself.";
  }
  return settings.hours > 0
    ? `Customers who cancel from their booking link at least ${hoursWords(settings.hours)} before the start get their money back to their card automatically.`
    : "Customers who cancel from their booking link before the start get their money back to their card automatically.";
}

/** What we stored about a booking's payment, read with the service role. */
export type PaymentFacts = {
  paid_online: boolean;
  amount_cents: number;
  currency: string;
  refunded_cents: number | null;
};

export type RefundChoice =
  /** Nothing for us to refund, or the setting is off: today's behaviour. */
  | { kind: "none" }
  /** Inside the policy: cancelling refunds this in full. */
  | { kind: "auto"; cents: number; amount: string }
  /** Paid online, but too close to the start for a refund by itself. */
  | { kind: "too_late"; hours: number; amount: string };

/**
 * Whether a customer's cancel, now, refunds them by itself. "At least N
 * hours before the start" counts exactly N hours as in time.
 */
export function customerRefundChoice(
  facts: PaymentFacts,
  startsAt: string,
  settings: CustomerRefunds,
  now: Date = new Date(),
): RefundChoice {
  if (!settings.on) return { kind: "none" };
  if (!facts.paid_online || !(facts.amount_cents > 0) || facts.refunded_cents !== null) {
    return { kind: "none" };
  }
  const amount = formatMoney(facts.amount_cents / 100, facts.currency);
  const ahead = Date.parse(startsAt) - now.getTime();
  if (Number.isFinite(ahead) && ahead > 0 && ahead >= settings.hours * 3_600_000) {
    return { kind: "auto", cents: facts.amount_cents, amount };
  }
  return { kind: "too_late", hours: settings.hours, amount };
}

/** "24 hours", "1 hour". */
export function hoursWords(hours: number): string {
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/** What the booking page says about a refund, before they cancel. */
export function beforeCancelWords(
  choice: RefundChoice,
  workspaceName: string,
  kind: "workshop" | "appointment",
): string | null {
  if (choice.kind === "auto") return `You'll get your ${choice.amount} back to your card.`;
  if (choice.kind === "too_late") {
    const what = kind === "appointment" ? "appointment" : "class";
    return `It's less than ${hoursWords(choice.hours)} before the ${what}, so this isn't refunded automatically. Get in touch with ${workspaceName} about a refund.`;
  }
  return null;
}

/** What the customer's cancel came to, for the note on the booking page. */
export type CustomerCancelResult =
  "cancelled" | "refunded" | "refund_failed" | "too_late" | "missing";

/** The note's words after cancelling, from what is stored (never from the address alone). */
export function afterCancelWords(
  note: string,
  stored: { refunded_cents: number | null; currency: string },
  workspaceName: string,
): { kind: "success" | "error"; text: string } | null {
  if (note !== "cancelled" && note !== "refunded" && note !== "refund_failed") return null;
  if (stored.refunded_cents && stored.refunded_cents > 0) {
    const amount = formatMoney(stored.refunded_cents / 100, stored.currency);
    return {
      kind: "success",
      text: `Canceled. We've refunded ${amount} to your card; it can take 5–10 days to show.`,
    };
  }
  if (note === "refund_failed") {
    return {
      kind: "error",
      text: `Canceled. Your refund didn't go through automatically; ${workspaceName} has been told and will sort it out.`,
    };
  }
  return { kind: "success", text: "Your booking has been canceled." };
}

/** The one line in the owner's notice about the refund. */
export function ownerRefundLine(outcome: RefundOutcome): string | null {
  switch (outcome.result) {
    case "refunded":
    case "already":
      return `Refunded ${outcome.amount} automatically.`;
    case "refused":
      return `Their refund of ${outcome.amount} didn't go through automatically (${outcome.reason}), so it needs doing by hand: press “Refund ${outcome.amount}” on the booking, or refund them from your Stripe account.`;
    case "unsure":
      return `We couldn't tell whether their refund of ${outcome.amount} went through (${outcome.reason}), so it needs checking by hand: press “Refund ${outcome.amount}” on the booking; it won't refund twice.`;
    case "not_refundable":
      return null;
  }
}
