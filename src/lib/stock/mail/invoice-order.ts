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
