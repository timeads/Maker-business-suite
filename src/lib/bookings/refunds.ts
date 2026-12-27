import { formatMoney } from "../dashboard/format";

/**
 * Refunds for bookings paid online through Stripe (direct charges on the
 * business's own connected account). Pure: Stripe and the database come in
 * as `RefundDeps`, so the rules here are tested without either.
 *
 * Only a booking with a Stripe payment and an amount can be refunded here.
 * Eventbrite, the shop, a payment at the door, a free place or one added by
 * hand has nothing for us to refund, and shows no tick box.
 */

/** What the cancel screen needs to know about a booking's payment. */
export type RefundFacts = {
  paid_online: boolean;
  amount_cents: number;
  currency: string;
  refunded_cents: number | null;
  starts_at: string;
};

/**
 * A cancellation window: inside this many hours before the start, the
 * refund tick starts unticked. No workspace setting supplies one yet (the
 * website's cancellation policy is free words, not a number), so the
 * suite passes `null` and the box is always ticked.
 */
export type CancellationWindow = { hours: number } | null;

export type RefundOffer = {
  cents: number;
  /** "$25.00" */
  amount: string;
  /** Whether the tick box starts ticked. */
  ticked: boolean;
  /** One line saying why it starts unticked; empty when ticked. */
  why: string;
};

/** The refund the cancel screen offers, or null when there's nothing to refund. */
export function refundOffer(
  facts: RefundFacts,
  window: CancellationWindow = null,
  now: Date = new Date(),
): RefundOffer | null {
  if (!facts.paid_online || !(facts.amount_cents > 0) || facts.refunded_cents !== null) return null;
  const amount = formatMoney(facts.amount_cents / 100, facts.currency);
  const inside =
    window !== null &&
    window.hours > 0 &&
    Date.parse(facts.starts_at) - now.getTime() < window.hours * 3_600_000;
  return {
    cents: facts.amount_cents,
    amount,
    ticked: !inside,
    why: inside
      ? `It's less than ${window.hours === 1 ? "1 hour" : `${window.hours} hours`} before the start, inside your cancellation window, so this starts unticked.`
      : "",
  };
}

/** "Refunded $25.00", for the roster and lists. */
export function refundedWords(cents: number | null, currency: string): string | null {
  return cents && cents > 0 ? `Refunded ${formatMoney(cents / 100, currency)}` : null;
}

/**
 * Stripe's idempotency key for a refund of this booking. A double press
 * (or a press while the first is still on its way) asks with the same key,
 * so Stripe makes one refund. A try after Stripe said no is a new ask: the
 * count of refusals moves on, so Stripe doesn't hand back its earlier "no".
 */
export function refundKey(bookingId: string, tries: number): string {
  return `booking-refund-${bookingId}-${tries}`;
}

/** What we stored about a booking, read with the service role. */
export type RefundRow = {
  status: string;
  stripe_payment_intent_id: string | null;
  amount_cents: number;
  currency: string;
  refunded_cents: number | null;
  refund_tries: number;
};

export type RefundDeps = {
  load(tenantId: string, bookingId: string): Promise<RefundRow | null>;
  /** The Stripe account the workspace takes booking payments into. */
  account(tenantId: string): Promise<string | null>;
  createRefund(input: {
    account: string;
    paymentIntent: string;
    cents: number;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }): Promise<{ id: string; status: string | null; amount: number }>;
  /** True the first time only. */
  record(tenantId: string, bookingId: string, refundId: string, cents: number): Promise<boolean>;
  noteProblem(tenantId: string, bookingId: string, words: string): Promise<void>;
};

export type RefundOutcome =
  | { result: "refunded"; cents: number; amount: string }
  | { result: "already"; cents: number; amount: string }
  /** Stripe said no: written down, nothing refunded. */
  | { result: "refused"; reason: string; amount: string }
  /** We don't know what happened (no answer, or the first press is still going). Nothing written down. */
  | { result: "unsure"; reason: string; amount: string }
  | { result: "not_refundable" };

type StripeLikeError = {
  type?: string;
  code?: string;
  message?: string;
  statusCode?: number;
};

/**
 * Stripe's refusal in everyday words, and whether we know it was a refusal
 * at all. A lost connection or an answer we never got may still have made
 * the refund, so it's `unsure`: nothing is counted, and the next press asks
 * with the same key (Stripe then answers with what it did the first time).
 */
export function refundProblem(err: unknown): { unsure: boolean; reason: string } {
  const e = (err && typeof err === "object" ? err : {}) as StripeLikeError;
  const code = e.code ?? "";
  const message = (e.message ?? "").toLowerCase();
  if (e.type === "StripeIdempotencyError" || code === "idempotency_key_in_use") {
    return { unsure: true, reason: "the first press is still on its way to Stripe" };
  }
  if (
    e.type === "StripeConnectionError" ||
    e.type === "StripeAPIError" ||
    e.type === "StripeRateLimitError" ||
    (e.statusCode !== undefined && e.statusCode >= 500)
  ) {
    return { unsure: true, reason: "we couldn't get an answer from Stripe" };
  }
  if (code === "charge_already_refunded" || message.includes("already been refunded")) {
    return { unsure: false, reason: "it was already refunded in Stripe" };
  }
  if (code === "charge_disputed" || message.includes("disputed")) {
    return { unsure: false, reason: "they've disputed the payment with their bank" };
  }
  if (
    code === "payment_intent_unexpected_state" ||
    message.includes("not been captured") ||
    message.includes("does not have a successful charge")
  ) {
    return { unsure: false, reason: "the payment hasn't been taken from their card yet" };
  }
  if (code === "balance_insufficient" || code === "insufficient_funds") {
    return { unsure: false, reason: "there isn't enough in your Stripe balance to cover it" };
  }
  if (code === "resource_missing") {
    return { unsure: false, reason: "Stripe can't find this payment on your connected account" };
  }
  if (
    e.type === "StripePermissionError" ||
    e.type === "StripeAuthenticationError" ||
    code === "account_invalid" ||
    code === "platform_account_required"
  ) {
    return {
      unsure: false,
      reason: "your Stripe account isn't letting us make refunds (try reconnecting it)",
    };
  }
  return { unsure: false, reason: "Stripe didn't accept it" };
}

/**
 * Refunds a cancelled booking in full on the business's connected account,
 * once. The caller has already checked the person may do it.
 */
export async function refundBooking(
  tenantId: string,
  bookingId: string,
  deps: RefundDeps,
): Promise<RefundOutcome> {
  const row = await deps.load(tenantId, bookingId);
  if (!row || !row.stripe_payment_intent_id || !(row.amount_cents > 0)) {
    return { result: "not_refundable" };
  }
  const amount = formatMoney(row.amount_cents / 100, row.currency);
  if (row.refunded_cents !== null) {
    return {
      result: "already",
      cents: row.refunded_cents,
      amount: formatMoney(row.refunded_cents / 100, row.currency),
    };
  }
  // Only a cancelled booking is refunded here: the cancel comes first, always.
  if (row.status !== "cancelled") return { result: "not_refundable" };

  const account = await deps.account(tenantId);
  if (!account) {
    const reason = "your Stripe account isn't connected to the suite any more";
    await deps.noteProblem(tenantId, bookingId, reason);
    return { result: "refused", reason, amount };
  }

  let refund: { id: string; status: string | null; amount: number };
  try {
    refund = await deps.createRefund({
      account,
      paymentIntent: row.stripe_payment_intent_id,
      cents: row.amount_cents,
      idempotencyKey: refundKey(bookingId, row.refund_tries),
      metadata: { tenant_id: tenantId, booking_id: bookingId },
    });
  } catch (err) {
    const problem = refundProblem(err);
    if (problem.unsure) return { result: "unsure", reason: problem.reason, amount };
    await deps.noteProblem(tenantId, bookingId, problem.reason);
    return { result: "refused", reason: problem.reason, amount };
  }

  if (refund.status === "failed" || refund.status === "canceled") {
    const reason = "Stripe couldn't send it back to their card";
    await deps.noteProblem(tenantId, bookingId, reason);
    return { result: "refused", reason, amount };
  }
  const cents = refund.amount > 0 ? refund.amount : row.amount_cents;
  await deps.record(tenantId, bookingId, refund.id, cents);
  return { result: "refunded", cents, amount: formatMoney(cents / 100, row.currency) };
}

/** What the person sees after a refund was asked for. */
export function refundMessage(outcome: RefundOutcome): { ok: boolean; words: string } {
  switch (outcome.result) {
    case "refunded":
    case "already":
      return { ok: true, words: `${outcome.amount} has been refunded to their card.` };
    case "refused":
      return {
        ok: false,
        words: `The refund of ${outcome.amount} didn't go through: ${outcome.reason}. Refund them from your Stripe account, or press “Refund ${outcome.amount}” on this booking to try again.`,
      };
    case "unsure":
      return {
        ok: false,
        words: `We're not sure the refund of ${outcome.amount} went through: ${outcome.reason}. Press “Refund ${outcome.amount}” on this booking again in a minute; it won't refund twice.`,
      };
    case "not_refundable":
      return { ok: false, words: "There's no card payment on this booking for us to refund." };
  }
}
