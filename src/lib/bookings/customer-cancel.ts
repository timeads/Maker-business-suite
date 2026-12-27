import {
  customerRefundChoice,
  type CustomerCancelResult,
  type CustomerRefunds,
  type PaymentFacts,
  type RefundChoice,
} from "./customer-refunds";
import type { BookingDetails } from "./emails";
import type { RefundOutcome } from "./refunds";

/**
 * A customer cancels from their own booking link. The token is the only
 * authority: the booking, its amount and its payment are all read from what
 * we stored for that token, never from the request.
 *
 * The cancel always comes first and stands whatever Stripe answers. Then,
 * when the booking was confirmed and paid online, nothing is refunded yet,
 * the workspace's setting is on and the start is at least its hours away,
 * the payment is refunded in full with `refundBooking` (same idempotency key
 * as the owner's button, so a double submit is one refund). Pure: the
 * database, Stripe and email come in as deps.
 */
export type CustomerCancelDeps = {
  details(token: string): Promise<BookingDetails | null>;
  payment(tenantId: string, bookingId: string): Promise<PaymentFacts | null>;
  settings(tenantId: string): Promise<CustomerRefunds>;
  /** Waitlist entries to tell, or why it didn't cancel. */
  cancel(
    token: string,
  ): Promise<
    | { ok: true; waitlist: { customer_name: string; customer_email: string }[] }
    | { ok: false; why: "missing" | "too_late" }
  >;
  tellWaitlist(
    entries: { customer_name: string; customer_email: string }[],
    details: BookingDetails,
  ): Promise<void>;
  /** `refundBooking(tenantId, bookingId, liveRefundDeps())`. */
  refund(tenantId: string, bookingId: string): Promise<RefundOutcome>;
  /** The customer's cancellation email, with the refund line when one went through. */
  emailCustomer(details: BookingDetails, refundedCents: number | null): Promise<void>;
  /** The owners' notice, with one line about the refund. */
  tellOwners(details: BookingDetails, outcome: RefundOutcome): Promise<void>;
  now(): Date;
  log?(what: string, err: unknown): void;
};

export async function customerCancel(
  token: string,
  deps: CustomerCancelDeps,
): Promise<CustomerCancelResult> {
  const details = await deps.details(token);
  if (!details) return "missing";

  // Decided before cancelling, on the clock now. Only a booking this press
  // is cancelling can be refunded here: a second press on a booking already
  // canceled refunds nothing more.
  let choice: RefundChoice = { kind: "none" };
  if (details.status === "confirmed" && !details.session_cancelled) {
    const payment = await deps.payment(details.tenant_id, details.booking_id);
    if (payment) {
      choice = customerRefundChoice(
        payment,
        details.starts_at,
        await deps.settings(details.tenant_id),
        deps.now(),
      );
    }
  }

  const cancelled = await deps.cancel(token);
  if (!cancelled.ok) return cancelled.why;
  await deps.tellWaitlist(cancelled.waitlist, details);
  if (choice.kind !== "auto") return "cancelled";

  let outcome: RefundOutcome;
  try {
    outcome = await deps.refund(details.tenant_id, details.booking_id);
  } catch (err) {
    // Nothing we heard back: the cancel stands, and the owner's button asks
    // again with the same key.
    deps.log?.("Customer refund failed", err);
    outcome = {
      result: "unsure",
      reason: "something went wrong on our side",
      amount: choice.amount,
    };
  }
  if (outcome.result === "not_refundable") return "cancelled";
  const refunded =
    outcome.result === "refunded" || outcome.result === "already" ? outcome.cents : null;

  // The emails never change what happened.
  try {
    await deps.emailCustomer(details, refunded);
  } catch (err) {
    deps.log?.("Customer cancellation email failed", err);
  }
  try {
    await deps.tellOwners(details, outcome);
  } catch (err) {
    deps.log?.("Owner cancellation notice failed", err);
  }
  return refunded !== null ? "refunded" : "refund_failed";
}
