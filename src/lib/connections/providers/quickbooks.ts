import {
  MAX_LIABILITIES,
  bookLiabilities,
  parseChartAccounts,
  type ChartAccount,
} from "../../dashboard/debt/books";
import { ProviderHttpError, requestJson, requiredEnv } from "../http";
import {
  ConnectError,
  ReconnectRequiredError,
  type ConnectedAccount,
  type Fetch,
  type ProviderAdapter,
  type BookPaymentRow,
  type SnapshotRow,
  type SyncStore,
  type TokenSet,
} from "../types";
import {
  EXPENSE_ENTITIES,
  EXPENSE_PAGE,
  EXPENSE_PAGES,
  EXPENSE_CHART_QUERY,
  expenseAnswerSize,
  expensesQuery,
  expensesSince,
  parseExpenseAccountIds,
  parseExpenses,
  type ExpensesResponse,
} from "./quickbooks-expenses";
import {
  PAYMENT_ENTITIES,
  PAYMENT_PAGE,
  PAYMENT_PAGES,
  answerSize,
  parsePayments,
  paymentsQuery,
  type PaymentsResponse,
} from "./quickbooks-payments";
import {
  DEPOSIT_PAGE,
  DEPOSIT_PAGES,
  depositAnswerSize,
  depositsQuery,
  parseDepositPayouts,
  type DepositPayoutRow,
} from "./quickbooks-deposits";
import {
  INVOICE_PAGE,
  INVOICE_PAGES,
  ITEM_PAGE,
  ITEM_PAGES,
  answerCount,
  invoicesQuery,
  itemsQuery,
  parseInvoices,
  parseItems,
  type ItemAccount,
  type QueryAnswer,
} from "./quickbooks-invoices";
import {
  parseAgedReceivables,
  parseBalanceSheet,
  parseLiabilityAccounts,
  parseCashFlow,
  parseProfitAndLoss,
  type QuickBooksReport,
} from "./quickbooks-reports";

const SCOPE = "com.intuit.quickbooks.accounting";
const AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
const TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";

/**
 * How far back the monthly reports go: from the first of January this many
 * years before this one, as the earlier finance dashboard reads its history
 * (enough for a year on year and the comparisons cash health makes). Each
 * report is still one call, summarised by month.
 */
export const REPORT_HISTORY_YEARS = 3;

/** The first day the monthly reports are read from. */
export function reportsSince(today: Date): string {
  return `${today.getUTCFullYear() - REPORT_HISTORY_YEARS}-01-01`;
}

const apiBase = () =>
  process.env.QUICKBOOKS_ENVIRONMENT === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  x_refresh_token_expires_in?: number;
};

function toTokenSet(response: TokenResponse, now: number): TokenSet {
  return {
    access_token: response.access_token,
    // Intuit rotates refresh tokens: always keep the newest one.
    refresh_token: response.refresh_token,
    expires_at: now + response.expires_in * 1000,
    ...(response.x_refresh_token_expires_in
      ? { refresh_expires_at: now + response.x_refresh_token_expires_in * 1000 }
      : {}),
  };
}

export function createQuickBooksAdapter(fetchImpl: Fetch = fetch): ProviderAdapter {
  const basicAuth = () =>
    "Basic " +
    Buffer.from(
      `${requiredEnv("QUICKBOOKS_CLIENT_ID")}:${requiredEnv("QUICKBOOKS_CLIENT_SECRET")}`,
    ).toString("base64");

  const tokenRequest = (body: Record<string, string>) =>
    requestJson<TokenResponse>(fetchImpl, "QuickBooks", TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: basicAuth(),
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(body).toString(),
    });

  type CompanyInfo = { CompanyInfo: { CompanyName: string; Country?: string } };
  async function companyInfo(realmId: string, token: TokenSet) {
    try {
      return await requestJson<CompanyInfo>(
        fetchImpl,
        "QuickBooks",
        `${apiBase()}/v3/company/${encodeURIComponent(realmId)}/companyinfo/${encodeURIComponent(realmId)}?minorversion=75`,
        { headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" } },
      );
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) {
        throw new ReconnectRequiredError("QuickBooks no longer accepts this company's access");
      }
      throw err;
    }
  }

  async function report(
    realmId: string,
    token: TokenSet,
    name: string,
    params: Record<string, string>,
  ): Promise<QuickBooksReport> {
    const query = new URLSearchParams({ ...params, minorversion: "75" });
    try {
      return await requestJson<QuickBooksReport>(
        fetchImpl,
        "QuickBooks",
        `${apiBase()}/v3/company/${encodeURIComponent(realmId)}/reports/${name}?${query}`,
        { headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" } },
      );
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) {
        throw new ReconnectRequiredError("QuickBooks no longer accepts this company's access");
      }
      throw err;
    }
  }

  /**
   * The chart of accounts' liability accounts, for which of the balance
   * sheet's liabilities are debts: each account's id, name, type and detail
   * type (the balance sheet report doesn't say). Only reads, with the
   * accounting permission already granted. Null when it couldn't be read
   * whole (the books said no, or there were more than one answer holds), so
   * nothing is taken as gone from the books on a partial read.
   */
  async function liabilityChart(realmId: string, token: TokenSet): Promise<ChartAccount[] | null> {
    const query = new URLSearchParams({
      query: `select * from Account where Classification = 'Liability' startposition 1 maxresults ${MAX_LIABILITIES}`,
      minorversion: "75",
    });
    try {
      const answer = await requestJson<unknown>(
        fetchImpl,
        "QuickBooks",
        `${apiBase()}/v3/company/${encodeURIComponent(realmId)}/query?${query}`,
        { headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" } },
      );
      const listed = (answer as { QueryResponse?: { Account?: unknown[] } } | null)?.QueryResponse
        ?.Account;
      if (Array.isArray(listed) && listed.length >= MAX_LIABILITIES) return null;
      return parseChartAccounts(answer);
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) {
        throw new ReconnectRequiredError("QuickBooks no longer accepts this company's access");
      }
      console.warn(
        `QuickBooks chart of accounts not read for ${realmId}:`,
        err instanceof Error ? err.message : err,
      );
      return null;
    }
  }

  /**
   * Payments made out to suppliers over the last 400 days, for Stock's
   * Balances tab. Only reads. Returns the rows and how many calls it took.
   */
  async function supplierPayments(realmId: string, token: TokenSet, since: string) {
    const rows: BookPaymentRow[] = [];
    let calls = 0;
    for (const entity of PAYMENT_ENTITIES) {
      for (let page = 0; page < PAYMENT_PAGES; page++) {
        const query = new URLSearchParams({
          query: paymentsQuery(entity, since, page),
          minorversion: "75",
        });
        calls += 1;
        const answer = await requestJson<PaymentsResponse>(
          fetchImpl,
          "QuickBooks",
          `${apiBase()}/v3/company/${encodeURIComponent(realmId)}/query?${query}`,
          {
            headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" },
          },
        );
        rows.push(...parsePayments(entity, answer));
        if (answerSize(entity, answer) < PAYMENT_PAGE) break;
      }
    }
    return { rows, calls };
  }

  /**
   * Expenses since the first of January last year, for Money, kind by kind
   * and a page at a time. Only reads. Each kind is filed as it arrives; a
   * kind read to its last page is "complete", so whatever of it the books no
   * longer hold can be marked gone. Trouble with one kind leaves the others
   * standing and that kind's stored rows untouched.
   */
  async function expenses(realmId: string, token: TokenSet, since: string, store: SyncStore) {
    const run = crypto.randomUUID();
    const complete: string[] = [];
    // The chart's expense accounts, so a journal entry's credit to one (a
    // cost taken back off) counts. Trouble here only leaves credits out.
    let calls = 1;
    let spending: Set<string> | null = null;
    try {
      spending = parseExpenseAccountIds(await ask(realmId, token, EXPENSE_CHART_QUERY));
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) {
        throw new ReconnectRequiredError("QuickBooks no longer accepts this company's access");
      }
      console.warn(
        `QuickBooks expense accounts not read for ${realmId}:`,
        err instanceof Error ? err.message : err,
      );
    }
    for (const entity of EXPENSE_ENTITIES) {
      try {
        let finished = false;
        for (let page = 0; page < EXPENSE_PAGES; page++) {
          const query = new URLSearchParams({
            query: expensesQuery(entity, since, page),
            minorversion: "75",
          });
          calls += 1;
          const answer = await requestJson<ExpensesResponse>(
            fetchImpl,
            "QuickBooks",
            `${apiBase()}/v3/company/${encodeURIComponent(realmId)}/query?${query}`,
            {
              headers: {
                Authorization: `Bearer ${token.access_token}`,
                Accept: "application/json",
              },
            },
          );
          const rows = parseExpenses(entity, answer, spending);
          if (rows.length > 0) await store.fileBookExpenses(run, rows);
          if (expenseAnswerSize(entity, answer) < EXPENSE_PAGE) {
            finished = true;
            break;
          }
        }
        if (finished) complete.push(entity);
      } catch (err) {
        console.warn(
          `QuickBooks ${entity} not read for ${realmId}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }
    if (complete.length > 0) await store.closeBookExpenses(run, since, complete);
    return { calls };
  }

  /** One read-only question in QuickBooks' query language. */
  const ask = (realmId: string, token: TokenSet, query: string) =>
    requestJson<QueryAnswer>(
      fetchImpl,
      "QuickBooks",
      `${apiBase()}/v3/company/${encodeURIComponent(realmId)}/query?${new URLSearchParams({
        query,
        minorversion: "75",
      })}`,
      { headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" } },
    );

  /**
   * Invoices since a day, for Money, a page at a time, with the item list
   * for each sales line's income account. Only reads. Filed as they arrive;
   * read to the last page, whatever the books no longer hold is marked gone.
   * Trouble with the item list only leaves accounts unnamed.
   */
  async function invoices(realmId: string, token: TokenSet, since: string, store: SyncStore) {
    let calls = 0;
    const items = new Map<string, ItemAccount>();
    try {
      for (let page = 0; page < ITEM_PAGES; page++) {
        calls += 1;
        const answer = await ask(realmId, token, itemsQuery(page));
        for (const [id, account] of parseItems(answer)) items.set(id, account);
        if (answerCount("Item", answer) < ITEM_PAGE) break;
      }
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) throw err;
      console.warn(
        `QuickBooks items not read for ${realmId}:`,
        err instanceof Error ? err.message : err,
      );
    }
    const run = crypto.randomUUID();
    let finished = false;
    for (let page = 0; page < INVOICE_PAGES; page++) {
      calls += 1;
      const answer = await ask(realmId, token, invoicesQuery(since, page));
      const rows = parseInvoices(answer, items);
      if (rows.length > 0) await store.fileBookInvoices(run, rows);
      if (answerCount("Invoice", answer) < INVOICE_PAGE) {
        finished = true;
        break;
      }
    }
    if (finished) await store.closeBookInvoices(run, since);
    return { calls };
  }

  return {
    key: "quickbooks",
    name: "QuickBooks",
    blurb: "Profit and loss, cash and what you're owed",
    connectFields: [],
    // QuickBooks doesn't push changes, so reports are pulled on a schedule.
    pollEveryHours: 6,
    configured: () =>
      Boolean(process.env.QUICKBOOKS_CLIENT_ID && process.env.QUICKBOOKS_CLIENT_SECRET),

    beginConnect({ state, redirectUri }) {
      const url = new URL(AUTHORIZE_URL);
      url.searchParams.set("client_id", requiredEnv("QUICKBOOKS_CLIENT_ID"));
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", SCOPE);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      return url.toString();
    },

    async completeConnect({ params, redirectUri }): Promise<ConnectedAccount> {
      const code = params.get("code");
      const realmId = params.get("realmId");
      if (!code || !realmId || !/^\d+$/.test(realmId)) {
        throw new ConnectError("QuickBooks didn't finish connecting. Try again.");
      }
      const now = Date.now();
      const response = await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      });
      const token = toTokenSet(response, now);
      const info = await companyInfo(realmId, token);
      return {
        externalAccountId: realmId,
        displayName: info.CompanyInfo.CompanyName,
        scopes: [SCOPE],
        token,
        metadata: info.CompanyInfo.Country ? { country: info.CompanyInfo.Country } : {},
      };
    },

    async refresh(token) {
      if (!token.refresh_token) {
        throw new ReconnectRequiredError("QuickBooks access can't be renewed");
      }
      const now = Date.now();
      try {
        const response = await tokenRequest({
          grant_type: "refresh_token",
          refresh_token: token.refresh_token,
        });
        return toTokenSet(response, now);
      } catch (err) {
        // 400 invalid_grant: the refresh token expired or was revoked.
        if (err instanceof ProviderHttpError && (err.status === 400 || err.status === 401)) {
          throw new ReconnectRequiredError("QuickBooks rejected the saved access for this company");
        }
        throw err;
      }
    },

    async disconnect(token) {
      await requestJson(fetchImpl, "QuickBooks", REVOKE_URL, {
        method: "POST",
        headers: {
          Authorization: basicAuth(),
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: token.refresh_token ?? token.access_token }),
      });
    },

    async sync({ externalAccountId, token, store }) {
      const info = await companyInfo(externalAccountId, token);
      const today = new Date();
      const iso = (date: Date) => date.toISOString().slice(0, 10);
      const since = reportsSince(today);

      // Three report pulls per sync, cached as snapshots. Dashboards read the
      // cache, never QuickBooks, which keeps us well inside Intuit's limits.
      const [profitAndLoss, balanceSheet, receivables] = await Promise.all([
        report(externalAccountId, token, "ProfitAndLoss", {
          start_date: since,
          end_date: iso(today),
          summarize_column_by: "Month",
        }),
        report(externalAccountId, token, "BalanceSheet", { date_macro: "Today" }),
        report(externalAccountId, token, "AgedReceivables", { report_date: iso(today) }),
      ]);
      const snapshots = [
        ...parseProfitAndLoss(profitAndLoss),
        parseBalanceSheet(balanceSheet, iso(today)),
        parseAgedReceivables(receivables, iso(today)),
      ].filter((row): row is SnapshotRow => row !== null);
      await store.saveSnapshots(snapshots);
      let calls = 4;
      // The same balance sheet's liabilities become Money's debts, typed by
      // the chart of accounts (one more read). Never stops the sync.
      try {
        if (await store.bookExpensesWanted()) {
          calls += 1;
          const chart = await liabilityChart(externalAccountId, token);
          const sheet = parseLiabilityAccounts(balanceSheet);
          const { accounts, complete } = bookLiabilities(sheet, chart);
          if (accounts.length > 0 || complete) {
            try {
              await store.fileBookDebts(iso(today), accounts, complete);
            } catch (err) {
              // A database not yet on the newer function: balances by name, as before.
              console.warn(
                `QuickBooks debts not filed for ${externalAccountId}, noting balances instead:`,
                err instanceof Error ? err.message : err,
              );
              if (sheet.length > 0) {
                await store.noteDebtBalances(
                  iso(today),
                  sheet.map(({ name, cents }) => ({ name, cents })),
                );
              }
            }
          }
        }
      } catch (err) {
        if (err instanceof ReconnectRequiredError) throw err;
        console.warn(
          `QuickBooks debts not read for ${externalAccountId}:`,
          err instanceof Error ? err.message : err,
        );
      }
      // The cash flow statement by month, for burn and runway. Cash basis,
      // as the earlier dashboard asks for it (QuickBooks answers the cash
      // flow report on that basis). Trouble here never stops the sync: the
      // other reports are already saved.
      try {
        calls += 1;
        const cashFlow = await report(externalAccountId, token, "CashFlow", {
          start_date: since,
          end_date: iso(today),
          summarize_column_by: "Month",
          accounting_method: "Cash",
        });
        const months = parseCashFlow(cashFlow);
        if (months.length > 0) await store.saveSnapshots(months);
      } catch (err) {
        if (err instanceof ReconnectRequiredError) throw err;
        console.warn(
          `QuickBooks cash flow not read for ${externalAccountId}:`,
          err instanceof Error ? err.message : err,
        );
      }
      // Payments to suppliers, for Stock's balances. The reports matter more:
      // trouble here is noted and never stops the sync.
      try {
        if (await store.bookPaymentsWanted()) {
          const since = new Date(today.getTime() - 400 * 86_400_000);
          const payments = await supplierPayments(externalAccountId, token, iso(since));
          calls += payments.calls;
          await store.importBookPayments(payments.rows);
        }
      } catch (err) {
        console.warn(
          `QuickBooks payments not read for ${externalAccountId}:`,
          err instanceof Error ? err.message : err,
        );
      }
      // Expenses, for Money's inbox and profit by line. Like payments, this
      // never stops the sync.
      try {
        if (await store.bookExpensesWanted()) {
          const read = await expenses(externalAccountId, token, expensesSince(today), store);
          calls += read.calls;
        }
      } catch (err) {
        console.warn(
          `QuickBooks expenses not read for ${externalAccountId}:`,
          err instanceof Error ? err.message : err,
        );
      }
      // Invoices, for Money's invoice list and revenue by line. Never stops
      // the sync; a database not yet on the newer functions just says so.
      try {
        if (await store.bookExpensesWanted()) {
          const read = await invoices(externalAccountId, token, since, store);
          calls += read.calls;
        }
      } catch (err) {
        if (err instanceof ProviderHttpError && err.status === 401) {
          throw new ReconnectRequiredError("QuickBooks no longer accepts this company's access");
        }
        console.warn(
          `QuickBooks invoices not read for ${externalAccountId}:`,
          err instanceof Error ? err.message : err,
        );
      }
      // Deposits that are another shop's payouts (their memo carries the
      // workspace's word), for Money → Revenue. Never stops the sync.
      try {
        const word =
          store.payoutDepositWord && store.filePayoutDeposits && (await store.bookExpensesWanted())
            ? await store.payoutDepositWord()
            : null;
        if (word) {
          const rows: DepositPayoutRow[] = [];
          for (let page = 0; page < DEPOSIT_PAGES; page++) {
            calls += 1;
            const answer = await ask(externalAccountId, token, depositsQuery(since, page));
            rows.push(...parseDepositPayouts(answer, word));
            if (depositAnswerSize(answer) < DEPOSIT_PAGE) break;
          }
          if (rows.length > 0) await store.filePayoutDeposits!(rows);
        }
      } catch (err) {
        if (err instanceof ProviderHttpError && err.status === 401) {
          throw new ReconnectRequiredError("QuickBooks no longer accepts this company's access");
        }
        console.warn(
          `QuickBooks deposits not read for ${externalAccountId}:`,
          err instanceof Error ? err.message : err,
        );
      }
      await store.recordUsage(calls);

      return {
        account: { displayName: info.CompanyInfo.CompanyName },
        cursor: { synced_through: today.toISOString() },
      };
    },
  };
}
