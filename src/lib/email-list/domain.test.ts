import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkSendingDomain, setUpSendingDomain } from "./domain";

const TENANT = "11111111-1111-4111-8111-111111111111";
// Generated per run: nothing here is a real credential.
const accountToken = randomUUID();

type Row = { domain: string; postmark_domain_id: number | null };

/** The settings row, and whether another workspace set the domain up. */
function fakeAdmin(mine: Row | null, others: { tenant_id: string }[] = [], noteError = false) {
  const notes: Record<string, unknown>[] = [];
  const crossChecks: string[] = [];
  const from = (table: string) => {
    expect(table).toBe("email_list_settings");
    const filters: Record<string, unknown> = {};
    const chain = {
      select: () => chain,
      eq: (col: string, value: unknown) => {
        filters[col] = value;
        return chain;
      },
      or: (expr: string) => {
        crossChecks.push(expr);
        return chain;
      },
      neq: (col: string, value: unknown) => {
        expect(col).toBe("tenant_id");
        expect(value).toBe(TENANT);
        return chain;
      },
      limit: async () => ({ data: others, error: null }),
      maybeSingle: async () => {
        expect(filters.tenant_id).toBe(TENANT);
        return { data: mine, error: null };
      },
    };
    return chain;
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    if (fn === "email_domain_claimant") {
      // Who set the domain up: another workspace, else us if it's our id.
      const ours =
        mine?.postmark_domain_id != null && args.p_postmark_domain_id === mine.postmark_domain_id;
      return { data: others[0]?.tenant_id ?? (ours ? TENANT : null), error: null };
    }
    expect(fn).toBe("note_email_domain");
    notes.push(args);
    return noteError ? { data: null, error: { message: "nope" } } : { data: null, error: null };
  };
  return { admin: { from, rpc } as unknown as SupabaseClient, notes, crossChecks };
}

function postmark(routes: Record<string, () => Response>) {
  const calls: string[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(url).replace("https://api.postmarkapp.com", "")}`;
    calls.push(key);
    const answer = routes[key];
    if (!answer) throw new Error(`unexpected ${key}`);
    return answer();
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const domain = (over: object = {}) => ({
  ID: 42,
  Name: "alicerugs.com",
  DKIMVerified: false,
  DKIMPendingHost: "2026.pm._domainkey.alicerugs.com",
  DKIMPendingTextValue: "k=rsa;p=ABC",
  ReturnPathDomain: "pm-bounces.alicerugs.com",
  ReturnPathDomainCNAMEValue: "pm.mtasv.net",
  ReturnPathDomainVerified: false,
  ...over,
});
const LIST = "GET /domains?count=500&offset=0";
const empty = () => Response.json({ TotalCount: 0, Domains: [] });

beforeEach(() => {
  process.env.POSTMARK_ACCOUNT_TOKEN = accountToken;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("setUpSendingDomain", () => {
  it("is switched off without the account token", async () => {
    delete process.env.POSTMARK_ACCOUNT_TOKEN;
    const { admin } = fakeAdmin(null);
    expect(await setUpSendingDomain(TENANT, "hello@alicerugs.com", { admin })).toEqual({
      ok: false,
      words: "Domain set-up isn't switched on yet. Ask the person who runs your workspace.",
    });
  });

  it("adds a new domain with its Return-Path on pm-bounces and writes down the records", async () => {
    const { admin, notes } = fakeAdmin({ domain: "", postmark_domain_id: null });
    const pm = postmark({
      [LIST]: empty,
      "POST /domains": () => Response.json(domain()),
    });
    expect(
      await setUpSendingDomain(TENANT, "Hello@AliceRugs.com", { admin, fetcher: pm.fetcher }),
    ).toEqual({
      ok: true,
    });
    const created = vi.mocked(pm.fetcher).mock.calls[1][1];
    expect(JSON.parse(String(created?.body))).toEqual({
      Name: "alicerugs.com",
      ReturnPathDomain: "pm-bounces.alicerugs.com",
    });
    expect(notes).toEqual([
      {
        p_tenant_id: TENANT,
        p_domain: "alicerugs.com",
        p_postmark_domain_id: 42,
        p_dkim_host: "2026.pm._domainkey.alicerugs.com",
        p_dkim_value: "k=rsa;p=ABC",
        p_return_path_host: "pm-bounces.alicerugs.com",
        p_return_path_value: "pm.mtasv.net",
        p_dkim_verified: false,
        p_return_path_verified: false,
      },
    ]);
  });

  it("uses the workspace's own domain when it is already on Postmark", async () => {
    const { admin, notes } = fakeAdmin({ domain: "alicerugs.com", postmark_domain_id: 42 });
    const pm = postmark({
      [LIST]: () => Response.json({ Domains: [{ ID: 42, Name: "alicerugs.com" }] }),
      "GET /domains/42": () =>
        Response.json(domain({ DKIMVerified: true, ReturnPathDomainVerified: true })),
    });
    expect(
      await setUpSendingDomain(TENANT, "hello@alicerugs.com", { admin, fetcher: pm.fetcher }),
    ).toEqual({
      ok: true,
    });
    expect(pm.calls).not.toContain("POST /domains");
    expect(notes[0]).toMatchObject({ p_dkim_verified: true, p_return_path_verified: true });
  });

  it("refuses a domain another workspace has", async () => {
    const { admin, notes } = fakeAdmin({ domain: "", postmark_domain_id: null }, [
      { tenant_id: randomUUID() },
    ]);
    const pm = postmark({
      [LIST]: () => Response.json({ Domains: [{ ID: 42, Name: "alicerugs.com" }] }),
      "GET /domains/42": () => Response.json(domain()),
    });
    const out = await setUpSendingDomain(TENANT, "hello@alicerugs.com", {
      admin,
      fetcher: pm.fetcher,
    });
    expect(out).toMatchObject({ ok: false, words: expect.stringContaining("already set up") });
    expect(notes).toHaveLength(0);
  });

  it("lets a workspace come back to a domain it set up before, even once verified", async () => {
    // Its settings moved to another sender, but the claim is still its own.
    const { admin, notes } = fakeAdmin({ domain: "", postmark_domain_id: null }, [
      { tenant_id: TENANT },
    ]);
    const pm = postmark({
      [LIST]: () => Response.json({ Domains: [{ ID: 42, Name: "alicerugs.com" }] }),
      "GET /domains/42": () =>
        Response.json(domain({ DKIMVerified: true, ReturnPathDomainVerified: true })),
    });
    expect(
      (await setUpSendingDomain(TENANT, "hello@alicerugs.com", { admin, fetcher: pm.fetcher })).ok,
    ).toBe(true);
    expect(notes).toHaveLength(1);
  });

  it("refuses a domain already verified on the account that no workspace set up", async () => {
    const { admin, notes } = fakeAdmin(null);
    const pm = postmark({
      [LIST]: () => Response.json({ Domains: [{ ID: 7, Name: "oursuite.com" }] }),
      "GET /domains/7": () =>
        Response.json(domain({ ID: 7, Name: "oursuite.com", DKIMVerified: true })),
    });
    const out = await setUpSendingDomain(TENANT, "hi@oursuite.com", { admin, fetcher: pm.fetcher });
    expect(out.ok).toBe(false);
    expect(notes).toHaveLength(0);
  });

  it("gives a Return-Path to a domain added earlier without one", async () => {
    const { admin, notes } = fakeAdmin({ domain: "alicerugs.com", postmark_domain_id: 42 });
    const pm = postmark({
      [LIST]: () => Response.json({ Domains: [{ ID: 42, Name: "alicerugs.com" }] }),
      "GET /domains/42": () => Response.json(domain({ ReturnPathDomain: "" })),
      "PUT /domains/42": () => Response.json(domain()),
    });
    expect(
      (await setUpSendingDomain(TENANT, "hello@alicerugs.com", { admin, fetcher: pm.fetcher })).ok,
    ).toBe(true);
    expect(notes[0]).toMatchObject({ p_return_path_host: "pm-bounces.alicerugs.com" });
  });

  it("answers plain words when Postmark can't be reached or says no", async () => {
    const { admin } = fakeAdmin(null);
    let pm = postmark({});
    vi.mocked(pm.fetcher).mockRejectedValue(new TypeError("fetch failed"));
    expect(
      await setUpSendingDomain(TENANT, "hello@alicerugs.com", { admin, fetcher: pm.fetcher }),
    ).toEqual({
      ok: false,
      words: "We couldn't reach Postmark. Try again in a moment.",
    });

    pm = postmark({
      [LIST]: empty,
      "POST /domains": () =>
        Response.json({ ErrorCode: 10, Message: "Bad token" }, { status: 401 }),
    });
    const out = await setUpSendingDomain(TENANT, "hello@alicerugs.com", {
      admin,
      fetcher: pm.fetcher,
    });
    expect(out.ok).toBe(false);
    expect(JSON.stringify(out)).not.toContain(accountToken);
    expect(JSON.stringify(out)).not.toContain("Bad token");
  });

  it("refuses an address with no domain, without asking Postmark", async () => {
    const { admin } = fakeAdmin(null);
    const pm = postmark({});
    expect((await setUpSendingDomain(TENANT, "hello", { admin, fetcher: pm.fetcher })).ok).toBe(
      false,
    );
    expect(pm.calls).toHaveLength(0);
  });

  it("says so when the records couldn't be saved", async () => {
    const { admin } = fakeAdmin(null, [], true);
    const pm = postmark({ [LIST]: empty, "POST /domains": () => Response.json(domain()) });
    expect(
      await setUpSendingDomain(TENANT, "hello@alicerugs.com", { admin, fetcher: pm.fetcher }),
    ).toEqual({
      ok: false,
      words: "We couldn't save that. Try again in a moment.",
    });
  });
});

describe("checkSendingDomain", () => {
  it("asks Postmark to look again and writes down what it sees", async () => {
    const { admin, notes } = fakeAdmin({ domain: "alicerugs.com", postmark_domain_id: 42 });
    const pm = postmark({
      "PUT /domains/42/verifyDkim": () => Response.json(domain({ DKIMVerified: true })),
      "PUT /domains/42/verifyReturnPath": () =>
        Response.json(domain({ DKIMVerified: true, ReturnPathDomainVerified: true })),
    });
    expect(await checkSendingDomain(TENANT, { admin, fetcher: pm.fetcher })).toEqual({
      ok: true,
      verified: true,
    });
    expect(notes[0]).toMatchObject({
      p_tenant_id: TENANT,
      p_dkim_verified: true,
      p_return_path_verified: true,
    });
  });

  it("is not verified until both records are seen", async () => {
    const { admin } = fakeAdmin({ domain: "alicerugs.com", postmark_domain_id: 42 });
    const pm = postmark({
      "PUT /domains/42/verifyDkim": () => Response.json(domain({ DKIMVerified: true })),
      "PUT /domains/42/verifyReturnPath": () => Response.json(domain({ DKIMVerified: true })),
    });
    expect(await checkSendingDomain(TENANT, { admin, fetcher: pm.fetcher })).toEqual({
      ok: true,
      verified: false,
    });
  });

  it("asks for set-up first when there is no domain yet", async () => {
    const { admin } = fakeAdmin({ domain: "", postmark_domain_id: null });
    const out = await checkSendingDomain(TENANT, { admin, fetcher: postmark({}).fetcher });
    expect(out).toMatchObject({ ok: false });
  });

  it("is switched off without the account token", async () => {
    delete process.env.POSTMARK_ACCOUNT_TOKEN;
    const { admin } = fakeAdmin({ domain: "alicerugs.com", postmark_domain_id: 42 });
    expect((await checkSendingDomain(TENANT, { admin })).ok).toBe(false);
  });
});
