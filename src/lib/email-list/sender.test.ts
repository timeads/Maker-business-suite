import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drainEmailCampaigns, type CampaignSenderDeps } from "./sender";

/**
 * A small stand-in for the database's sending functions, keeping the same
 * once-only rules: a send is handed out once (queued -> sending) and only a
 * send still "sending" is finished.
 */

const TENANT = "11111111-1111-4111-8111-111111111111";
const SECRET = "s".repeat(40);
const SITE = "https://app.example.com";
// Generated per run: nothing here is a real credential.
process.env.POSTMARK_SERVER_TOKEN = randomUUID();
delete process.env.POSTMARK_BROADCAST_STREAM;

type Send = {
  id: string;
  email: string;
  name: string;
  status: string;
  tries: number;
  message_id?: string;
  detail?: string;
};

function fakeDb(people: number, opts: { finishFails?: boolean; audience?: object } = {}) {
  const campaign = {
    id: randomUUID(),
    tenant_id: TENANT,
    status: "scheduled",
    subject: "Spring classes",
    preview_text: "New dates",
    audience: opts.audience ?? { kind: "all" },
    html: '<html><body><p>Hello</p><a href="{{unsubscribe}}">x</a></body></html>',
    from_name: "",
    from_email: "",
    reply_to: "",
    held: false,
    problem: "",
  };
  const settings = {
    mailing_address: "1 Mill Lane, Leeds",
    track_opens: true,
    track_clicks: false,
  };
  const sends: Send[] = [];
  const rpcs: string[] = [];
  let finishFails = opts.finishFails ?? false;

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    rpcs.push(fn);
    switch (fn) {
      case "due_email_campaigns":
        return {
          data: ["scheduled", "sending"].includes(campaign.status)
            ? [{ id: campaign.id, tenant_id: TENANT, status: campaign.status }]
            : [],
          error: null,
        };
      case "start_email_campaign":
        if (campaign.status === "scheduled") {
          for (let i = 0; i < people; i += 1) {
            sends.push({
              id: randomUUID(),
              email: `p${i}@example.com`,
              name: `P${i}`,
              status: "queued",
              tries: 0,
            });
          }
          Object.assign(campaign, {
            status: "sending",
            from_name: "Alice Rugs",
            from_email: "hello@alicerugs.com",
            reply_to: "alice@alicerugs.com",
          });
        }
        return { data: campaign.status, error: null };
      case "claim_email_campaign_sends": {
        const next = sends.filter((s) => s.status === "queued").slice(0, args.p_limit as number);
        for (const s of next) {
          s.status = "sending";
          s.tries += 1;
        }
        if (!next.length && !sends.some((s) => ["queued", "sending"].includes(s.status))) {
          campaign.status = "sent";
        }
        return {
          data: next.map(({ id, email, name }) => ({ id, email, name, subscriber_id: null })),
          error: null,
        };
      }
      case "finish_email_campaign_sends": {
        if (finishFails) return { data: null, error: { message: "connection lost" } };
        for (const r of args.p_results as {
          id: string;
          outcome: string;
          message_id?: string;
          detail: string;
        }[]) {
          const s = sends.find((x) => x.id === r.id);
          if (!s || s.status !== "sending") continue;
          // As the database does: a refused batch costs no try, and the
          // campaign is set aside for five minutes.
          // As the database does: held up for a moment costs no try;
          // refused for good counts, failing after three.
          if (r.outcome === "queued") {
            s.status = "queued";
            s.tries = Math.max(s.tries - 1, 0);
            campaign.held = true;
          } else if (r.outcome === "refused") {
            s.status = s.tries >= 3 ? "failed" : "queued";
            campaign.held = true;
            campaign.problem = r.detail;
          } else {
            s.status = r.outcome;
          }
          s.message_id = r.message_id;
          s.detail = r.detail;
        }
        return { data: 0, error: null };
      }
      case "hold_email_campaign": {
        campaign.held = true;
        return { data: null, error: null };
      }
    }
    throw new Error(`unexpected rpc ${fn}`);
  };

  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const chain = {
      select: () => chain,
      eq: (col: string, value: unknown) => {
        filters[col] = value;
        return chain;
      },
      maybeSingle: async () => {
        expect(filters.tenant_id).toBe(TENANT);
        if (table === "email_campaigns") {
          return { data: filters.id === campaign.id ? { ...campaign } : null, error: null };
        }
        if (table === "email_list_settings") return { data: settings, error: null };
        throw new Error(`unexpected table ${table}`);
      },
    };
    return chain;
  };

  const admin = { rpc, from } as unknown as SupabaseClient;
  return {
    admin,
    campaign,
    sends,
    rpcs,
    setFinishFails: (v: boolean) => {
      finishFails = v;
    },
  };
}

type Posted = { url: string; body: Record<string, unknown>[] };

/** Postmark's batch endpoint. `answer` decides each message's fate. */
function fakePostmark(
  answer: (msg: Record<string, unknown>, i: number) => object | "throw" | Response,
) {
  const posted: Posted[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>[];
    posted.push({ url: String(url), body });
    const first = answer(body[0], 0);
    if (first === "throw") throw new TypeError("fetch failed");
    if (first instanceof Response) return first;
    return Response.json(body.map((m, i) => answer(m, i)));
  }) as unknown as typeof fetch;
  return { fetcher, posted };
}

const ok = (_m: unknown, i: number) => ({
  ErrorCode: 0,
  Message: "OK",
  MessageID: `pm-${i}-${randomUUID()}`,
});

function deps(over: Partial<CampaignSenderDeps> = {}): CampaignSenderDeps {
  return {
    site: SITE,
    secret: SECRET,
    configured: () => true,
    open: async () => true,
    sleep: async () => {},
    ...over,
  };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sending list campaigns", () => {
  it("starts a due campaign and sends each person their own copy", async () => {
    const db = fakeDb(3);
    const pm = fakePostmark(ok);
    const sent = await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }));

    expect(sent).toBe(3);
    expect(db.sends.every((s) => s.status === "sent" && s.message_id)).toBe(true);
    expect(pm.posted).toHaveLength(1);
    expect(pm.posted[0].url).toBe("https://api.postmarkapp.com/email/batch");
    const [first] = pm.posted[0].body;
    expect(first).toMatchObject({
      From: '"Alice Rugs" <hello@alicerugs.com>',
      To: "p0@example.com",
      ReplyTo: "alice@alicerugs.com",
      Subject: "Spring classes",
      TrackOpens: true,
      TrackLinks: "None",
      MessageStream: "broadcast",
      Metadata: { campaign: db.campaign.id, send: db.sends[0].id },
    });
    const headers = first.Headers as { Name: string; Value: string }[];
    expect(headers.find((h) => h.Name === "List-Unsubscribe")?.Value).toMatch(
      new RegExp(`^<${SITE}/api/list/unsubscribe/u\\.${db.sends[0].id}\\.`),
    );
    expect(first.HtmlBody).toContain("1 Mill Lane, Leeds");
    expect(first.HtmlBody).toContain("joined Alice Rugs's list");
    // Each person's link is their own.
    expect(pm.posted[0].body[1].HtmlBody).toContain(`u.${db.sends[1].id}.`);
    expect(first.HtmlBody).not.toContain(`u.${db.sends[1].id}.`);

    // Next tick: nothing left, the campaign is done, nothing goes twice.
    expect(await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }))).toBe(0);
    expect(pm.posted).toHaveLength(1);
    expect(db.campaign.status).toBe("sent");
  });

  it("words class news as class news", async () => {
    const db = fakeDb(1, { audience: { kind: "session", session_id: randomUUID() } });
    const pm = fakePostmark(ok);
    await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }));
    expect(pm.posted[0].body[0].HtmlBody).toContain("booked on a class with Alice Rugs");
  });

  it("writes down each person's own answer when only some are taken", async () => {
    const db = fakeDb(3);
    const pm = fakePostmark((_m, i) =>
      i === 1 ? { ErrorCode: 406, Message: "Inactive recipient" } : ok(_m, i),
    );
    expect(await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }))).toBe(2);
    expect(db.sends.map((s) => s.status)).toEqual(["sent", "failed", "sent"]);
    expect(db.sends[1].detail).toContain("Inactive recipient");
  });

  it("puts a batch held up for a moment back without costing a try", async () => {
    const db = fakeDb(5);
    const pm = fakePostmark(() => new Response('{"ErrorCode":0}', { status: 429 }));
    expect(await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher, chunk: 2 }))).toBe(0);
    expect(pm.posted).toHaveLength(1);
    expect(db.sends.every((s) => s.status === "queued" && s.tries === 0)).toBe(true);
    expect(db.campaign.held).toBe(true);
  });

  it("gives up on a batch refused for good after three tries, saying why", async () => {
    const db = fakeDb(2);
    const pm = fakePostmark(() => new Response('{"ErrorCode":10}', { status: 401 }));
    for (let i = 0; i < 3; i++) {
      await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }));
    }
    expect(db.sends.map((s) => s.status)).toEqual(["failed", "failed"]);
    expect(db.campaign.problem).toContain("refused");
  });

  it("marks a batch unsure when we never heard back, and never sends it again", async () => {
    const db = fakeDb(2);
    const pm = fakePostmark(() => "throw");
    expect(await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }))).toBe(0);
    expect(db.sends.map((s) => s.status)).toEqual(["unsure", "unsure"]);
    await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }));
    expect(pm.posted).toHaveLength(1);
  });

  it("marks a batch unsure when Postmark fails part way through (500)", async () => {
    const db = fakeDb(2);
    const pm = fakePostmark(() => new Response("oops", { status: 500 }));
    await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher }));
    expect(db.sends.map((s) => s.status)).toEqual(["unsure", "unsure"]);
  });

  it("sends nobody twice after a crash between sending and writing it down", async () => {
    const db = fakeDb(4, { finishFails: true });
    const pm = fakePostmark(ok);
    await expect(
      drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher, chunk: 2 })),
    ).rejects.toThrow(/Could not record/);
    expect(pm.posted).toHaveLength(1);

    // The worker restarts: only the two never handed out go.
    db.setFinishFails(false);
    await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher, chunk: 2 }));
    await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher, chunk: 2 }));
    const to = pm.posted.flatMap((p) => p.body.map((m) => m.To));
    expect(to).toEqual(["p0@example.com", "p1@example.com", "p2@example.com", "p3@example.com"]);
    expect(new Set(to).size).toBe(to.length);
    // The first two stay "sending" here; the database marks them unsure later.
    expect(db.sends.map((s) => s.status)).toEqual(["sending", "sending", "sent", "sent"]);
  });

  it("caps the batches in one tick and pauses between them", async () => {
    const db = fakeDb(10);
    const pm = fakePostmark(ok);
    const pauses: number[] = [];
    const sent = await drainEmailCampaigns(
      db.admin,
      deps({
        fetcher: pm.fetcher,
        chunk: 2,
        maxBatches: 3,
        maxBatchesPerCampaign: 5,
        sleep: async (ms) => {
          pauses.push(ms);
        },
      }),
    );
    expect(sent).toBe(6);
    expect(pm.posted).toHaveLength(3);
    expect(pauses).toEqual([1000, 1000]);
    expect(db.sends.filter((s) => s.status === "queued")).toHaveLength(4);
  });

  it("sends nothing for a workspace whose Social tool is closed", async () => {
    const db = fakeDb(3);
    const pm = fakePostmark(ok);
    expect(
      await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher, open: async () => false })),
    ).toBe(0);
    expect(pm.posted).toHaveLength(0);
    expect(db.rpcs).toEqual(["due_email_campaigns", "hold_email_campaign"]);
    expect(db.campaign.status).toBe("scheduled");
    expect(db.campaign.held).toBe(true);
  });

  it("claims nothing without the link secret, an https site or a Postmark token", async () => {
    for (const over of [
      { secret: null },
      { site: "" },
      { site: "http://localhost:3000" },
      { configured: () => false },
    ]) {
      const db = fakeDb(2);
      const pm = fakePostmark(ok);
      expect(await drainEmailCampaigns(db.admin, deps({ fetcher: pm.fetcher, ...over }))).toBe(0);
      expect(db.rpcs).toEqual([]);
    }
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).not.toContain(SECRET);
  });
});
