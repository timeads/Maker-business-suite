import { describe, expect, it } from "vitest";
import { checkBookPayments, looseName, nearlySame } from "./book-payments-check";

const row = (payee: string, date: string, amount = 100) => ({
  external_id: `${payee}-${date}`,
  kind: "Purchase",
  date,
  payee,
  amount,
  memo: "",
});

describe("checking payments from the books against suppliers", () => {
  it("loosens names the way people write companies", () => {
    expect(looseName("Hill Mill, Inc.")).toBe("hill mill");
    expect(nearlySame("Hill Mill Inc", "Hill Mill")).toBe(true);
    expect(nearlySame("HILLMILL LLC", "Hill Mill")).toBe(true);
    expect(nearlySame("Hillside Dairy", "Hill Mill")).toBe(false);
    expect(nearlySame("Co", "Co")).toBe(false);
  });

  it("says what matched, what was too early, and what was almost a supplier's name", () => {
    const checks = checkBookPayments(
      [
        row("Hill Mill", "2026-10-01"),
        row("hill mill ", "2026-11-20"),
        row("Hill Mill Inc.", "2026-11-25"),
        row("Hill Mill Inc.", "2026-11-28"),
        row("Corner Shop", "2026-11-28"),
      ],
      [
        { name: "Hill Mill", booksName: null, accountFrom: "2026-11-01" },
        { name: "Dye Works", booksName: "Dye Works Ltd", accountFrom: null },
      ],
    );
    expect(checks[0]).toEqual({
      supplier: "Hill Mill",
      matched: 2,
      beforeAccount: 1,
      latestMatched: "2026-11-20",
      accountFrom: "2026-11-01",
      nearMisses: [{ payee: "Hill Mill Inc.", payments: 2, latest: "2026-11-28" }],
    });
    expect(checks[1]).toMatchObject({ supplier: "Dye Works", matched: 0, nearMisses: [] });
  });

  it("matches the books' name first", () => {
    const [check] = checkBookPayments(
      [row("Hill Mill Inc.", "2026-11-25")],
      [{ name: "Hill Mill", booksName: "Hill Mill Inc.", accountFrom: "2026-11-01" }],
    );
    expect(check).toMatchObject({ matched: 1, beforeAccount: 0, nearMisses: [] });
  });
});
