import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PostmarkAccountError,
  createDomain,
  findDomain,
  fromLine,
  sendBatch,
  sendOne,
  setReturnPath,
  verifyDomain,
  type OutgoingMessage,
} from "./postmark";

// Generated per run: nothing here is a real credential.
const serverToken = randomUUID();
const accountToken = randomUUID();

type Call = { url: string; init: RequestInit };

function fakeFetch(answers: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers.shift();
    if (!next) throw new Error("no more answers");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const message = (to: string): OutgoingMessage => ({
  from: fromLine("Alice Rugs", "hello@alicerugs.com"),
  to,
  replyTo: "alice@alicerugs.com",
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
  headers: [{ Name: "List-Unsubscribe", Value: "<https://x.test/u>" }],
  metadata: { campaign: "c1", send: "s1" },
  trackOpens: true,
  trackClicks: true,
});

const networkError = (code: string) =>
  Object.assign(new TypeError("fetch failed"), { cause: { code } });

beforeEach(() => {
  process.env.POSTMARK_SERVER_TOKEN = serverToken;
  process.env.POSTMARK_ACCOUNT_TOKEN = accountToken;
  process.env.POSTMARK_BROADCAST_STREAM = "broadcast";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("fromLine", () => {
  it("quotes a display name and strips what could break the header", () => {
    expect(fromLine('Alice "Rugs" <x>\r\nBcc: y', "a@b.com")).toBe(
      '"Alice Rugs x Bcc: y" <a@b.com>',
    );
    expect(fromLine("  ", "a@b.com")).toBe("a@b.com");
  });
});

describe("sendBatch", () => {
  it("posts the batch to the Broadcast stream and reads each answer in order", async () => {
    const { fetcher, calls } = fakeFetch([
      Response.json([
        { ErrorCode: 0, Message: "OK", MessageID: "m1" },
        {
          ErrorCode: 406,
          Message: "You tried to send to a recipient that has been marked as inactive.",
        },
      ]),
    ]);
    const out = await sendBatch([message("a@x.com"), message("b@x.com")], fetcher);
    expect(out).toEqual([
      { outcome: "sent", messageId: "m1" },
      { outcome: "failed", detail: expect.stringContaining("inactive") },
    ]);
    expect(calls[0].url).toBe("https://api.postmarkapp.com/email/batch");
    expect((calls[0].init.headers as Record<string, string>)["X-Postmark-Server-Token"]).toBe(
      serverToken,
    );
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body[0]).toMatchObject({
      From: '"Alice Rugs" <hello@alicerugs.com>',
      To: "a@x.com",
      ReplyTo: "alice@alicerugs.com",
      MessageStream: "broadcast",
      TrackOpens: true,
      TrackLinks: "HtmlAndText",
      Metadata: { campaign: "c1", send: "s1" },
      Headers: [{ Name: "List-Unsubscribe", Value: "<https://x.test/u>" }],
    });
  });

  it("tells a batch refused for now from one refused for good, before taking any of it", async () => {
    for (const status of [429, 503]) {
      const { fetcher } = fakeFetch([new Response("{}", { status })]);
      expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("retry");
    }
    for (const status of [400, 401, 403, 422]) {
      const { fetcher } = fakeFetch([new Response("{}", { status })]);
      expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("refused");
    }
  });

  it("is unsure after an error that may have come part way through", async () => {
    for (const status of [500, 502, 504]) {
      const { fetcher } = fakeFetch([new Response("", { status })]);
      expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("unsure");
    }
  });

  it("retries when Postmark was never reached, and is unsure when the line dropped", async () => {
    let { fetcher } = fakeFetch([networkError("ENOTFOUND")]);
    expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("retry");
    ({ fetcher } = fakeFetch([networkError("ECONNRESET")]));
    expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("unsure");
    ({ fetcher } = fakeFetch([new DOMException("timed out", "TimeoutError")]));
    expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("unsure");
  });

  it("is unsure when the answer can't be read or doesn't match the batch", async () => {
    let { fetcher } = fakeFetch([new Response("not json", { status: 200 })]);
    expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("unsure");
    ({ fetcher } = fakeFetch([Response.json([])]));
    expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("unsure");
  });

  it("sends nothing without a server token, and refuses more than 500", async () => {
    delete process.env.POSTMARK_SERVER_TOKEN;
    const { fetcher, calls } = fakeFetch([]);
    expect((await sendBatch([message("a@x.com")], fetcher))[0].outcome).toBe("retry");
    expect(calls).toHaveLength(0);
    await expect(
      sendBatch(
        Array.from({ length: 501 }, () => message("a@x.com")),
        fetcher,
      ),
    ).rejects.toThrow();
  });

  it("never puts the token in what it logs or answers", async () => {
    const { fetcher } = fakeFetch([new Response("{}", { status: 401 })]);
    const out = await sendBatch([message("a@x.com")], fetcher);
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(JSON.stringify(out) + logged).not.toContain(serverToken);
  });
});

describe("sendOne", () => {
  it("sends one message", async () => {
    const { fetcher, calls } = fakeFetch([Response.json({ ErrorCode: 0, MessageID: "m9" })]);
    expect(await sendOne(message("a@x.com"), fetcher)).toEqual({
      outcome: "sent",
      messageId: "m9",
    });
    expect(calls[0].url).toBe("https://api.postmarkapp.com/email");
  });
});

const domainBody = (over: object = {}) => ({
  ID: 42,
  Name: "AliceRugs.com",
  DKIMVerified: false,
  DKIMHost: "",
  DKIMTextValue: "",
  DKIMPendingHost: "20260101.pm._domainkey.alicerugs.com",
  DKIMPendingTextValue: "k=rsa;p=ABC",
  ReturnPathDomain: "pm-bounces.alicerugs.com",
  ReturnPathDomainCNAMEValue: "pm.mtasv.net",
  ReturnPathDomainVerified: false,
  ...over,
});

describe("sending domains", () => {
  it("creates a domain with its Return-Path on a subdomain and reads the pending DKIM", async () => {
    const { fetcher, calls } = fakeFetch([Response.json(domainBody())]);
    const d = await createDomain("alicerugs.com", "pm-bounces.alicerugs.com", fetcher);
    expect(calls[0].url).toBe("https://api.postmarkapp.com/domains");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>)["X-Postmark-Account-Token"]).toBe(
      accountToken,
    );
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      Name: "alicerugs.com",
      ReturnPathDomain: "pm-bounces.alicerugs.com",
    });
    expect(d).toEqual({
      id: 42,
      name: "alicerugs.com",
      dkimHost: "20260101.pm._domainkey.alicerugs.com",
      dkimValue: "k=rsa;p=ABC",
      dkimVerified: false,
      returnPathHost: "pm-bounces.alicerugs.com",
      returnPathValue: "pm.mtasv.net",
      returnPathVerified: false,
    });
  });

  it("finds a domain by name across pages, or answers null", async () => {
    const page = Array.from({ length: 500 }, (_, i) => ({ ID: i + 1000, Name: `d${i}.com` }));
    const { fetcher, calls } = fakeFetch([
      Response.json({ TotalCount: 501, Domains: page }),
      Response.json({ TotalCount: 501, Domains: [{ ID: 42, Name: "AliceRugs.com" }] }),
      Response.json(
        domainBody({ DKIMVerified: true, DKIMPendingHost: "", DKIMHost: "h", DKIMTextValue: "v" }),
      ),
    ]);
    const d = await findDomain("alicerugs.com", fetcher);
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.postmarkapp.com/domains?count=500&offset=0",
      "https://api.postmarkapp.com/domains?count=500&offset=500",
      "https://api.postmarkapp.com/domains/42",
    ]);
    expect(d).toMatchObject({ id: 42, dkimHost: "h", dkimValue: "v", dkimVerified: true });

    const none = fakeFetch([Response.json({ TotalCount: 0, Domains: [] })]);
    expect(await findDomain("alicerugs.com", none.fetcher)).toBeNull();
  });

  it("asks Postmark to check both records", async () => {
    const { fetcher, calls } = fakeFetch([
      Response.json(domainBody({ DKIMVerified: true })),
      Response.json(domainBody({ DKIMVerified: true, ReturnPathDomainVerified: true })),
    ]);
    const d = await verifyDomain(42, fetcher);
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "PUT https://api.postmarkapp.com/domains/42/verifyDkim",
      "PUT https://api.postmarkapp.com/domains/42/verifyReturnPath",
    ]);
    expect(d.dkimVerified && d.returnPathVerified).toBe(true);
  });

  it("sets a Return-Path on a domain that has none", async () => {
    const { fetcher, calls } = fakeFetch([Response.json(domainBody())]);
    await setReturnPath(42, "pm-bounces.alicerugs.com", fetcher);
    expect(calls[0].init.method).toBe("PUT");
    expect(calls[0].url).toBe("https://api.postmarkapp.com/domains/42");
  });

  it("throws an account error with plain words, never the token", async () => {
    let { fetcher } = fakeFetch([
      Response.json({ ErrorCode: 503, Message: "Domain exists" }, { status: 422 }),
    ]);
    const err = await createDomain("a.com", "pm-bounces.a.com", fetcher).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PostmarkAccountError);
    expect((err as PostmarkAccountError).status).toBe(422);
    expect(String((err as Error).message) + (err as PostmarkAccountError).words).not.toContain(
      accountToken,
    );

    ({ fetcher } = fakeFetch([networkError("ECONNRESET")]));
    await expect(createDomain("a.com", "pm-bounces.a.com", fetcher)).rejects.toMatchObject({
      status: 0,
      words: "We couldn't reach Postmark. Try again in a moment.",
    });

    delete process.env.POSTMARK_ACCOUNT_TOKEN;
    await expect(getDomainless()).rejects.toBeInstanceOf(PostmarkAccountError);
  });
});

function getDomainless() {
  return verifyDomain(1, fakeFetch([]).fetcher);
}
