import { describe, expect, it } from "vitest";
import { moneyCents, payoutRevenueCents, payoutsByMonth, readPayoutsFile } from "./payouts";

const HEAD =
  "Payout Date,Status,Charges,Refunds,Adjustments,Marketplace Sales Tax,Advances,Reserved Funds,Fees,Retried Amount,Total,Currency,Bank Reference";

describe("moneyCents", () => {
  it("reads amounts to the cent without floating point", () => {
    expect(moneyCents("1157.70")).toBe(115770);
    expect(moneyCents("-250.00")).toBe(-25000);
    expect(moneyCents("$1,234.5")).toBe(123450);
    expect(moneyCents("0.07")).toBe(7);
    expect(moneyCents("")).toBe(0);
    expect(moneyCents("abc")).toBeNull();
    expect(moneyCents("1.234")).toBeNull();
  });
});

describe("readPayoutsFile", () => {
  it("reads paid payouts, oldest first, with refunds and fees", () => {
    const file = readPayoutsFile(
      [
        HEAD,
        "2026-08-18,paid,1200.00,0.00,0.00,0.00,0.00,0.00,42.30,0.00,1157.70,USD,043305139377642",
        "2025-03-03,paid,0.00,-250.00,0.00,0.00,0.00,0.00,0.00,0.00,-250.00,USD,999",
        "2026-04-21,paid,1408.82,0.00,0.00,0.00,0.00,0.00,49.61,0.00,1359.21,USD,",
        "2026-09-01,in_transit,10.00,0.00,0.00,0.00,0.00,0.00,1.00,0.00,9.00,USD,1",
      ].join("\n"),
    );
    expect(file).toEqual({
      ok: true,
      skipped: 1,
      problems: [],
      rows: [
        {
          day: "2025-03-03",
          charges_cents: 0,
          refunds_cents: -25000,
          fees_cents: 0,
          total_cents: -25000,
          reference: "999",
        },
        {
          day: "2026-04-21",
          charges_cents: 140882,
          refunds_cents: 0,
          fees_cents: 4961,
          total_cents: 135921,
          reference: null,
        },
        {
          day: "2026-08-18",
          charges_cents: 120000,
          refunds_cents: 0,
          fees_cents: 4230,
          total_cents: 115770,
          reference: "043305139377642",
        },
      ],
    });
  });

  it("says which lines it couldn't read and refuses a file of another kind", () => {
    const file = readPayoutsFile(`${HEAD}\n2026-13-40,paid,1,0,0,0,0,0,0,0,1,USD,\n`);
    expect(file.ok && file.problems).toEqual([
      "Line 2 has a date or amount we can't read, so it's left out.",
    ]);
    const other = readPayoutsFile("Name,Amount\nx,1\n");
    expect(other.ok).toBe(false);
  });

  it("counts charges plus refunds, before fees, by month and line", () => {
    expect(payoutRevenueCents({ charges_cents: 120000, refunds_cents: -5000 })).toBe(115000);
    const months = payoutsByMonth([
      { payout_day: "2025-12-08", line_id: "rugs", charges_cents: 18987, refunds_cents: 0 },
      { payout_day: "2025-12-23", line_id: "rugs", charges_cents: 53148, refunds_cents: 0 },
      { payout_day: "2025-03-03", line_id: "rugs", charges_cents: 0, refunds_cents: -25000 },
    ]);
    expect(months.get("2025-12-01")?.get("rugs")).toBe(72135);
    expect(months.get("2025-03-01")?.get("rugs")).toBe(-25000);
  });
});
