import { createHash } from "node:crypto";
import type { BillEvent } from "./calendar";

/**
 * What a workspace's bills calendar on Google should show, worked out without
 * asking anyone (pure; tested in calendar-sync.test.ts). The same rules as
 * TuftStock's morning calendar step:
 *
 *  - one all-day event per supplier per pay day (`billEvents`);
 *  - a new bill makes an event, a changed amount or part payment rewrites it;
 *  - an event whose bills are no longer owed is taken off while its day is
 *    still to come, and once its day has passed it is retitled
 *    "✓ Paid · …" so the history stays on the calendar (then left alone).
 *
 * Each event's id comes from its supplier and pay day (only the letters
 * Google allows), so a second run, or one that lost its notes, can never
 * make a second copy. Only events we made are ever touched, by that id.
 */

export const BILL_MARK = "mbs_bill";
export const PAID_PREFIX = "✓ Paid · ";

export type KnownBillEvent = {
  event_key: string;
  event_id: string;
  pay_day: string;
  fingerprint: string;
  title: string;
  settled: boolean;
};

export type BillCalendarEvent = {
  id: string;
  summary: string;
  description: string;
  start: { date: string };
  end: { date: string };
  transparency: "transparent";
  extendedProperties: { private: Record<string, string> };
};

export type BillCalendarPlan = {
  write: {
    key: string;
    supplierId: string;
    payDay: string;
    event: BillCalendarEvent;
    fingerprint: string;
    title: string;
    known: boolean;
  }[];
  /** Past pay days no longer owed: retitled once, then left as history. */
  settle: { key: string; eventId: string; title: string }[];
  /** Coming pay days no longer owed: taken off. */
  remove: { key: string; eventId: string }[];
  unchanged: number;
};

/** Google's event id for a supplier's pay day: "b", the supplier's hex digits, the date. */
export function billEventId(supplierId: string, payDay: string): string {
  return `b${supplierId.toLowerCase().replace(/[^0-9a-f]/g, "")}${payDay.replace(/-/g, "")}`;
}

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** "✓ Paid · Karida due - $3,511.60" from whatever the event said last. */
export function paidTitle(title: string): string {
  return `${PAID_PREFIX}${title.replace(/^(✓ )?Paid · /, "").replace(/^PAST DUE · /, "")}`;
}

export function desiredBillEvent(
  bill: BillEvent,
  options: { supplierId: string; link?: string; appName: string },
): BillCalendarEvent {
  const title = bill.title.startsWith("Paid · ") ? `✓ ${bill.title}` : bill.title;
  const description = [
    bill.description,
    "",
    `Kept up to date by ${options.appName}; changes made here are written over.`,
    options.link ?? null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
  return {
    id: billEventId(options.supplierId, bill.date),
    summary: title.slice(0, 250),
    description: description.slice(0, 7000),
    start: { date: bill.date },
    end: { date: nextDay(bill.date) },
    transparency: "transparent",
    extendedProperties: { private: { [BILL_MARK]: bill.key } },
  };
}

export const fingerprintOf = (event: BillCalendarEvent) =>
  createHash("sha256").update(JSON.stringify(event)).digest("hex");

export function planBillsCalendar(
  bills: (BillEvent & { supplierId: string })[],
  known: KnownBillEvent[],
  options: { today: string; appName: string; link?: (supplierId: string) => string | undefined },
): BillCalendarPlan {
  const plan: BillCalendarPlan = { write: [], settle: [], remove: [], unchanged: 0 };
  const byKey = new Map(known.map((row) => [row.event_key, row]));
  const wanted = new Set<string>();
  for (const bill of bills) {
    wanted.add(bill.key);
    const event = desiredBillEvent(bill, {
      supplierId: bill.supplierId,
      link: options.link?.(bill.supplierId),
      appName: options.appName,
    });
    const fingerprint = fingerprintOf(event);
    const row = byKey.get(bill.key);
    if (row && !row.settled && row.fingerprint === fingerprint && row.event_id === event.id) {
      plan.unchanged += 1;
      continue;
    }
    plan.write.push({
      key: bill.key,
      supplierId: bill.supplierId,
      payDay: bill.date,
      event,
      fingerprint,
      title: event.summary,
      known: Boolean(row),
    });
  }
  for (const row of known) {
    if (wanted.has(row.event_key) || row.settled) continue;
    if (row.pay_day >= options.today) {
      plan.remove.push({ key: row.event_key, eventId: row.event_id });
    } else {
      plan.settle.push({ key: row.event_key, eventId: row.event_id, title: paidTitle(row.title) });
    }
  }
  return plan;
}
