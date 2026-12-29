import { clearWinner, scorePos, type PoLineLite } from "./tracking-items";
import { refMatches, writtenOrderRefs } from "./tracking-email";

/**
 * Which of a supplier's purchase orders an emailed invoice is for. Pure.
 *
 * Only a plain answer counts, never a guess between two: the one order our
 * app emailed in this same conversation, else the one order whose reference
 * the email's subject, words or file names carry. A cancelled order is never
 * billed. Nothing is decided by a model.
 */

export type SupplierOrder = {
  id: string;
  reference: string;
  status: string;
  /** Gmail conversations our app emailed this order in. */
  threads: readonly string[];
};

export function orderForMessage(
  message: { subject: string; text: string; fileNames: readonly string[]; threadId: string | null },
  orders: readonly SupplierOrder[],
): { id: string; reference: string } | null {
  const live = orders.filter((o) => o.status !== "cancelled" && o.reference);
  const pick = (found: SupplierOrder[]) =>
    found.length === 1 ? { id: found[0]!.id, reference: found[0]!.reference } : null;

  if (message.threadId) {
    const inThread = live.filter((o) => o.threads.includes(message.threadId!));
    if (inThread.length > 0) return pick(inThread);
  }
  const written = [
    ...writtenOrderRefs(message.subject),
    ...writtenOrderRefs(message.text),
    ...message.fileNames.flatMap((name) => writtenOrderRefs(name)),
  ];
  if (written.length === 0) return null;
  return pick(live.filter((o) => written.some((w) => refMatches(w, o.reference))));
}

/** One of the supplier's orders, with what's on it and the parcels recorded for it. */
export type OrderWithLines = SupplierOrder & {
  lines: PoLineLite[];
  /** Tracking numbers of its parcels, spaces taken out, in capitals. */
  tracking: readonly string[];
};

export type InvoiceOrder = { id: string; reference: string; by: "tracking" | "items" | "email" };

const flatTracking = (t: string) => t.replace(/[\s-]/g, "").toUpperCase();

/**
 * Which order one invoice bills, from the invoice itself first. Pure, never a
 * guess between two:
 * 1. a tracking number printed on it is a parcel of exactly one order;
 * 2. else its items clearly fit one order (`scorePos` / `clearWinner`, the rule
 *    a supplier's shipping email is placed by);
 * 3. else, only when the email carries this one invoice, the order the email
 *    itself plainly names (`orderForMessage`). With several invoices in one
 *    email, the email's order is never handed to all of them.
 */
export function orderForInvoice(
  doc: { tracking?: readonly string[]; items?: readonly { text: string; qty: number | null }[] },
  orders: readonly OrderWithLines[],
  fromEmail: { id: string; reference: string } | null,
  invoicesInEmail: number,
): InvoiceOrder | null {
  const live = orders.filter((o) => o.status !== "cancelled" && o.status !== "draft");
  const tracking = (doc.tracking ?? []).map(flatTracking);
  if (tracking.length > 0) {
    const carrying = live.filter((o) => o.tracking.some((t) => tracking.includes(flatTracking(t))));
    if (carrying.length === 1) {
      return { id: carrying[0]!.id, reference: carrying[0]!.reference, by: "tracking" };
    }
  }
  const items = (doc.items ?? []).filter((i) => i.text.trim());
  if (items.length > 0) {
    // Scored against every recent order, drafts and cancelled ones too, so an
    // invoice for an order that can't take it isn't pinned on a weaker one.
    const withLines = orders.filter((o) => o.lines.length > 0);
    const winner = clearWinner(
      items,
      scorePos(
        items,
        withLines.map((o) => ({ id: o.id, lines: o.lines })),
      ),
    );
    const order = winner ? live.find((o) => o.id === winner.poId) : undefined;
    if (order) return { id: order.id, reference: order.reference, by: "items" };
  }
  return fromEmail && invoicesInEmail === 1 ? { ...fromEmail, by: "email" } : null;
}
