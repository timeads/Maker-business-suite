import { describe, expect, it } from "vitest";
import { memoryStore } from "../testing";
import type { Fetch, SyncContext } from "../types";
import { createQuickBooksAdapter } from "./quickbooks";
import {
  carriesWord,
  depositAnswerSize,
  depositsQuery,
  parseDepositPayouts,
} from "./quickbooks-deposits";

describe("depositsQuery", () => {
  it("pages from a plain day", () => {
    expect(depositsQuery("2026-01-01", 0)).toBe(
      "select * from Deposit where TxnDate >= '2026-01-01' orderby TxnDate startposition 1 maxresults 500",
    );
    expect(depositsQuery("2026-01-01", 2)).toContain("startposition 1001");
    expect(() => depositsQuery("2026-01-01' or 1=1", 0)).toThrow();
  });
});

describe("carriesWord", () => {
  it("finds the word on its own, any capitals", () => {
    expect(carriesWord("SUPERFLUOUS Shopify payout", "Superfluous")).toBe(true);
    expect(carriesWord("Payout - superfluous.", "superfluous")).toBe(true);
    expect(carriesWord("superfluously", "superfluous")).toBe(false);
    expect(carriesWord("anything", "  ")).toBe(false);
  });
});

describe("parseDepositPayouts", () => {
  const answer = {
    QueryResponse: {
      Deposit: [
        {
          Id: "101",
          TxnDate: "2026-09-02",
          TotalAmt: 970.5,
          PrivateNote: "Superfluous Shopify",
          Line: [{ Amount: 1000 }, { Amount: -29.5 }],
        },
        {
          Id: "102",
          TxnDate: "2026-09-09",
          TotalAmt: 500,
          Line: [{ Amount: 300, Description: "superfluous payout" }],
        },
        { Id: "103", TxnDate: "2026-09-10", TotalAmt: 80, PrivateNote: "Main shop" },
        { Id: "104", TxnDate: "2026-09-11", TotalAmt: 0, PrivateNote: "Superfluous" },
      ],
    },
  };

  it("keeps the word's deposits, with fees from minus lines that add up", () => {
    expect(parseDepositPayouts(answer, "superfluous")).toEqual([
      {
        external_id: "101",
        day: "2026-09-02",
        charges_cents: 100000,
        fees_cents: -2950,
        total_cents: 97050,
      },
      // Lines don't add up to the deposit: the total, no fees.
      {
        external_id: "102",
        day: "2026-09-09",
        charges_cents: 50000,
        fees_cents: 0,
        total_cents: 50000,
      },
    ]);
  });

  it("reads an empty or odd answer as nothing", () => {
    expect(parseDepositPayouts({}, "superfluous")).toEqual([]);
    expect(parseDepositPayouts({ QueryResponse: { Deposit: "x" } }, "superfluous")).toEqual([]);
    expect(depositAnswerSize(answer)).toBe(4);
    expect(depositAnswerSize({ QueryResponse: null })).toBe(0);
  });
});

describe("the QuickBooks sync and another shop's payouts", () => {
  const report = { Header: {}, Columns: { Column: [] }, Rows: { Row: [] } };
  const run = async (word: string | null, depositsFail = false) => {
    const { store, state } = memoryStore();
    state.bookExpensesWanted = true;
    state.payoutDepositWord = word;
    const urls: string[] = [];
    const impl = (async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input).replace(/\+/g, " "));
      urls.push(url);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.includes("/companyinfo/"))
        return json({ CompanyInfo: { CompanyName: "Alice Rugs" } });
      if (url.includes("/reports/")) return json(report);
      if (url.includes("from Deposit")) {
        if (depositsFail) return json({ Fault: {} }, 500);
        return json({
          QueryResponse: {
            Deposit: [
              { Id: "7", TxnDate: "2026-11-03", TotalAmt: 40, PrivateNote: "Second shop" },
              { Id: "8", TxnDate: "2026-11-04", TotalAmt: 90, PrivateNote: "Main" },
            ],
          },
        });
      }
      if (url.includes("/query?")) return json({ QueryResponse: {} });
      return new Response("no route", { status: 599 });
    }) as Fetch;
    const result = await createQuickBooksAdapter(impl).sync({
      externalAccountId: "4620816365",
      token: { access_token: "at" },
      store,
    } as unknown as SyncContext);
    return { state, urls, result };
  };

  it("doesn't ask for deposits without a word", async () => {
    const { state, urls } = await run(null);
    expect(urls.some((url) => url.includes("from Deposit"))).toBe(false);
    expect(state.payoutDeposits).toEqual([]);
  });

  it("hands over the word's deposits", async () => {
    const { state, urls } = await run("second");
    expect(urls.filter((url) => url.includes("from Deposit"))).toHaveLength(1);
    expect(state.payoutDeposits).toEqual([
      {
        external_id: "7",
        day: "2026-11-03",
        charges_cents: 4000,
        fees_cents: 0,
        total_cents: 4000,
      },
    ]);
  });

  it("still finishes the sync when deposits can't be read", async () => {
    const { state, result } = await run("second", true);
    expect(state.payoutDeposits).toEqual([]);
    expect(result.cursor).toBeDefined();
  });
});
