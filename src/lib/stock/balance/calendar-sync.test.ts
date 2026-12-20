import { describe, expect, it } from "vitest";
import type { BillEvent } from "./calendar";
import {
  billEventId,
  desiredBillEvent,
  fingerprintOf,
  paidTitle,
  planBillsCalendar,
  type KnownBillEvent,
} from "./calendar-sync";

const SUP = "6f1c2d3e-4a5b-4c6d-8e7f-90a1b2c3d4e5";

function bill(
  date: string,
  title = "Mill due - $100.00",
  description = "INV-1 · $100.00",
): BillEvent & {
  supplierId: string;
} {
  return {
    key: `${SUP}:${date}`,
    date,
    vendor: "Mill",
    amount: "100.00",
    overdue: false,
    title,
    description,
    supplierId: SUP,
  };
}

const opts = { today: "2027-01-10", appName: "The app" };

function known(b: ReturnType<typeof bill>, extra: Partial<KnownBillEvent> = {}): KnownBillEvent {
  const event = desiredBillEvent(b, { supplierId: SUP, appName: opts.appName });
  return {
    event_key: b.key,
    event_id: event.id,
    pay_day: b.date,
    fingerprint: fingerprintOf(event),
    title: event.summary,
    settled: false,
    ...extra,
  };
}

describe("bills on the calendar", () => {
  it("gives every supplier's pay day one id Google accepts, the same every time", () => {
    const id = billEventId(SUP, "2027-01-15");
    expect(id).toMatch(/^[a-v0-9]{5,255}$/);
    expect(id).toBe(billEventId(SUP.toUpperCase(), "2027-01-15"));
    expect(id).not.toBe(billEventId(SUP, "2027-01-16"));
  });

  it("writes an all-day event on the pay day, marked as ours, saying it is kept up to date", () => {
    const event = desiredBillEvent(bill("2027-01-15"), {
      supplierId: SUP,
      appName: "The app",
      link: "https://app.test/s",
    });
    expect(event.start).toEqual({ date: "2027-01-15" });
    expect(event.end).toEqual({ date: "2027-01-16" });
    expect(event.summary).toBe("Mill due - $100.00");
    expect(event.description).toContain("Kept up to date by The app");
    expect(event.description.endsWith("https://app.test/s")).toBe(true);
    expect(event.extendedProperties.private.mbs_bill).toBe(`${SUP}:2027-01-15`);
  });

  it("ticks a pay day whose bills are all marked paid", () => {
    const event = desiredBillEvent(bill("2027-01-15", "Paid · Mill due - $100.00"), {
      supplierId: SUP,
      appName: "x",
    });
    expect(event.summary).toBe("✓ Paid · Mill due - $100.00");
  });

  it("makes new events, leaves unchanged ones alone and rewrites changed ones", () => {
    const same = bill("2027-01-15");
    const changedBefore = bill("2027-01-22");
    const changedNow = bill("2027-01-22", "Mill due - $60.00");
    const fresh = bill("2027-01-29");
    const plan = planBillsCalendar(
      [same, changedNow, fresh],
      [known(same), known(changedBefore)],
      opts,
    );
    expect(plan.unchanged).toBe(1);
    expect(plan.write.map((w) => [w.payDay, w.known])).toEqual([
      ["2027-01-22", true],
      ["2027-01-29", false],
    ]);
    expect(plan.remove).toEqual([]);
    expect(plan.settle).toEqual([]);
  });

  it("takes off a coming pay day no longer owed, and marks a past one paid, once", () => {
    const coming = bill("2027-01-10");
    const past = bill("2027-01-08", "PAST DUE · Mill due - $100.00");
    const history = bill("2027-01-01");
    const plan = planBillsCalendar(
      [],
      [known(coming), known(past), known(history, { settled: true, title: "✓ Paid · x" })],
      opts,
    );
    expect(plan.remove.map((r) => r.key)).toEqual([coming.key]);
    expect(plan.settle).toEqual([
      {
        key: past.key,
        eventId: billEventId(SUP, "2027-01-08"),
        title: "✓ Paid · Mill due - $100.00",
      },
    ]);
  });

  it("writes a settled pay day again when a bill for it comes back", () => {
    const b = bill("2027-01-01");
    const plan = planBillsCalendar([b], [known(b, { settled: true })], opts);
    expect(plan.write).toHaveLength(1);
    expect(plan.unchanged).toBe(0);
  });

  it("never stacks the paid mark", () => {
    expect(paidTitle("✓ Paid · Mill due - $5.00")).toBe("✓ Paid · Mill due - $5.00");
    expect(paidTitle("Paid · Mill due - $5.00")).toBe("✓ Paid · Mill due - $5.00");
    expect(paidTitle("PAST DUE · Mill due - $5.00")).toBe("✓ Paid · Mill due - $5.00");
  });
});
