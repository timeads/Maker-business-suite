import { describe, expect, it } from "vitest";
import { computeAging } from "./aging";
import { computeVendorBalance, type LedgerEntryInput, type LedgerType } from "./balance";
import { accountHistory } from "./history";
import { matchedPayments } from "./matching";
import { Money } from "./money";

// Made-up suppliers and amounts, shaped like a real account.
const TODAY = new Date("2026-12-21T00:00:00Z");

function entry(
  id: string,
  type: LedgerType,
  date: string,
  amount: string,
  more: Partial<LedgerEntryInput> = {},
): LedgerEntryInput {
  return {
    id,
    type,
    entryDate: new Date(`${date}T00:00:00Z`),
    amount: new Money(type === "STATEMENT" ? 0 : amount),
    statedBalance: type === "STATEMENT" ? new Money(amount) : null,
    reference: type === "INVOICE" ? id.toUpperCase() : null,
    description: null,
    source: "MANUAL",
    needsReview: false,
    supersededById: null,
    ...more,
  };
}

function story(entries: LedgerEntryInput[]) {
  const balance = computeVendorBalance(entries, TODAY, { ownPaymentsAreOurs: true });
  const aging = computeAging(entries, balance.estimatedBalance, TODAY, 30);
  return { balance, aging, history: accountHistory(entries, aging, TODAY) };
}

const ACCOUNT = [
  entry("s", "STATEMENT", "2026-10-30", "500.00"),
  entry("old", "PAYMENT", "2026-11-16", "500.00"),
  entry("a", "INVOICE", "2026-11-10", "84.70"),
  entry("b", "INVOICE", "2026-11-10", "93.05"),
  entry("c", "INVOICE", "2026-11-24", "595.50"),
  entry("d", "INVOICE", "2026-11-24", "351.10"),
  entry("e", "INVOICE", "2026-11-24", "40.60"),
  // Exactly a + b + c + e.
  entry("p1", "PAYMENT", "2026-12-01", "813.85"),
  entry("f", "INVOICE", "2026-12-07", "1124.90"),
  // Exactly f, though d is older and still open.
  entry("p2", "PAYMENT", "2026-12-11", "1124.90"),
  entry("g", "INVOICE", "2026-12-21", "598.60"),
];

describe("a payment that plainly paid particular bills", () => {
  it("pays the one bill of its amount, else the one set of bills that adds up to it", () => {
    const m = matchedPayments(ACCOUNT, TODAY);
    expect(m.get("p2")).toEqual(["f"]);
    expect([...(m.get("p1") ?? [])].sort()).toEqual(["a", "b", "c", "e"]);
    // A payment of the statement's balance fits no bill: oldest first, as before.
    expect(m.has("old")).toBe(false);
  });

  it("leaves the bill nobody paid open, with its own due date", () => {
    const { balance, aging, history } = story(ACCOUNT);
    expect(balance.estimatedBalance).toBe("949.70");
    expect(aging.bills.map((b) => [b.id, b.open, b.dueDate])).toEqual([
      ["d", "351.10", "2026-12-24"],
      ["g", "598.60", "2027-01-20"],
    ]);
    expect(aging.unattributed).toBe("0.00");
    const f = history.invoices.find((i) => i.id === "f")!;
    expect(f).toMatchObject({
      state: "cleared",
      clearedBy: [{ entryId: "p2", amount: "1124.90" }],
    });
    const c = history.invoices.find((i) => i.id === "c")!;
    expect(c.clearedBy).toEqual([expect.objectContaining({ entryId: "p1", amount: "595.50" })]);
    const d = history.invoices.find((i) => i.id === "d")!;
    expect(d).toMatchObject({ state: "open", open: "351.10", clearedBy: [] });
    expect(history.payments.find((p) => p.id === "p2")).toMatchObject({ rest: "0.00" });
  });

  it("never guesses between two bills, or two sets, that fit equally well", () => {
    const twoBills = [
      entry("a", "INVOICE", "2026-12-01", "100.00"),
      entry("b", "INVOICE", "2026-12-02", "100.00"),
      entry("p", "PAYMENT", "2026-12-10", "100.00"),
    ];
    expect(matchedPayments(twoBills, TODAY).size).toBe(0);
    const twoSets = [
      entry("a", "INVOICE", "2026-12-01", "30.00"),
      entry("b", "INVOICE", "2026-12-02", "70.00"),
      entry("c", "INVOICE", "2026-12-03", "40.00"),
      entry("d", "INVOICE", "2026-12-04", "60.00"),
      entry("p", "PAYMENT", "2026-12-10", "100.00"),
    ];
    expect(matchedPayments(twoSets, TODAY).size).toBe(0);
    // Then it is oldest first, as it always was.
    const { aging } = story(twoBills);
    expect(aging.bills.map((b) => b.id)).toEqual(["b"]);
  });

  it("only matches since the latest statement, to bills dated on or before the payment", () => {
    const entries = [
      entry("a", "INVOICE", "2026-10-01", "100.00"),
      entry("p", "PAYMENT", "2026-10-05", "100.00"),
      entry("s", "STATEMENT", "2026-10-20", "150.00"),
      entry("q", "PAYMENT", "2026-11-01", "75.00"),
      entry("b", "INVOICE", "2026-11-03", "75.00"),
    ];
    expect(matchedPayments(entries, TODAY).size).toBe(0);
  });

  it("takes each bill once, earliest payment first", () => {
    const entries = [
      entry("a", "INVOICE", "2026-12-01", "100.00"),
      entry("b", "INVOICE", "2026-12-01", "50.00"),
      entry("p", "PAYMENT", "2026-12-05", "100.00"),
      entry("q", "PAYMENT", "2026-12-06", "100.00"),
    ];
    const m = matchedPayments(entries, TODAY);
    expect(m.get("p")).toEqual(["a"]);
    expect(m.has("q")).toBe(false);
  });

  it("counts a payment seen from the bank and reported by the supplier once", () => {
    const entries = [
      entry("a", "INVOICE", "2026-12-01", "100.00"),
      entry("bank", "PAYMENT", "2026-12-05", "100.00", { source: "BANK_NOTICE_EMAIL" }),
      entry("told", "PAYMENT", "2026-12-06", "100.00", { source: "SUPPLIER_STATEMENT_EMAIL" }),
    ];
    const m = matchedPayments(entries, TODAY);
    expect([...m.keys()]).toEqual(["told"]);
  });
});
