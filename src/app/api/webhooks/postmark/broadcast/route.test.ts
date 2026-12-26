import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const queued: { p_id: string; p_payload: Record<string, unknown> }[] = [];
let queueError: { message: string } | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (fn: string, args: { p_id: string; p_payload: Record<string, unknown> }) => {
      expect(fn).toBe("enqueue_postmark_list_event");
      if (queueError) return { error: queueError };
      queued.push(args);
      return { error: null };
    },
  }),
}));

// Generated per run: nothing here is a real credential.
const secret = randomBytes(16).toString("hex");
process.env.POSTMARK_LIST_WEBHOOK_SECRET = secret;
process.env.SUPABASE_SECRET_KEY = randomBytes(16).toString("hex");

const { POST } = await import("./route");

const basic = (user: string, pass: string) =>
  `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

function post(body: string, authorization: string | null = basic("postmark", secret)) {
  return POST(
    new Request("http://localhost/api/webhooks/postmark/broadcast", {
      method: "POST",
      body,
      headers: authorization ? { authorization } : {},
    }),
  );
}

const bounce = {
  RecordType: "Bounce",
  ID: 4323372036854775807,
  Type: "HardBounce",
  TypeCode: 1,
  MessageID: "883953f4-6105-42a2-a16a-77a8eac79483",
  MessageStream: "broadcast",
  Email: "someone@example.com",
  BouncedAt: "2026-12-26T10:00:00Z",
  Content: "Return-Path: <>\r\nthe whole bounced message",
  Metadata: { campaign: "c1", send: "s1" },
};

beforeEach(() => {
  queued.length = 0;
  queueError = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Postmark list webhook", () => {
  it("queues a bounce, keeping only what the worker needs", async () => {
    const res = await post(JSON.stringify(bounce));
    expect(res.status).toBe(200);
    expect(queued).toHaveLength(1);
    expect(queued[0].p_id).toBe(`Bounce:${bounce.ID}:${bounce.BouncedAt}`);
    expect(queued[0].p_payload).toEqual({
      RecordType: "Bounce",
      ID: bounce.ID,
      Type: "HardBounce",
      TypeCode: 1,
      MessageID: bounce.MessageID,
      MessageStream: "broadcast",
      BouncedAt: bounce.BouncedAt,
      Metadata: { campaign: "c1", send: "s1" },
    });
    expect(JSON.stringify(queued[0])).not.toContain("someone@example.com");
  });

  it("gives each kind a stable id from its message and its time", async () => {
    const events = [
      { RecordType: "SpamComplaint", ID: 9, MessageID: "m1", BouncedAt: "t1" },
      {
        RecordType: "SubscriptionChange",
        MessageID: "m2",
        ChangedAt: "t2",
        SuppressSending: true,
        SuppressionReason: "ManualSuppression",
        Recipient: "x@example.com",
      },
      { RecordType: "Delivery", MessageID: "m3", DeliveredAt: "t3", Recipient: "x@example.com" },
      { RecordType: "Open", MessageID: "m4", ReceivedAt: "t4", FirstOpen: true },
      { RecordType: "Click", MessageID: "m5", ReceivedAt: "t5", OriginalLink: "https://x" },
    ];
    for (const e of events) expect((await post(JSON.stringify(e))).status).toBe(200);
    // Postmark sends one again: same id, so the queue keeps it once.
    await post(JSON.stringify(events[2]));
    expect(queued.map((q) => q.p_id)).toEqual([
      "SpamComplaint:9:t1",
      "SubscriptionChange:m2:t2",
      "Delivery:m3:t3",
      "Open:m4:t4",
      "Click:m5:t5",
      "Delivery:m3:t3",
    ]);
    expect(queued[1].p_payload).toMatchObject({
      SuppressSending: true,
      SuppressionReason: "ManualSuppression",
    });
    expect(JSON.stringify(queued)).not.toContain("x@example.com");
  });

  it("answers 401 without the secret, with a wrong one, or with the wrong username", async () => {
    const body = JSON.stringify(bounce);
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, basic("postmark", "wrong"))).status).toBe(401);
    expect((await post(body, basic("someone", secret))).status).toBe(401);
    expect((await post(body, `Bearer ${secret}`)).status).toBe(401);
    expect(queued).toHaveLength(0);
  });

  it("answers 400 to something that isn't an event", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post("[]")).status).toBe(400);
    expect((await post(JSON.stringify({ RecordType: "Bounce" }))).status).toBe(400);
    expect((await post(JSON.stringify({ MessageID: "m1" }))).status).toBe(400);
    expect(queued).toHaveLength(0);
  });

  it("lets a kind it doesn't use go by without queueing it", async () => {
    const res = await post(JSON.stringify({ RecordType: "Inbound", MessageID: "m1" }));
    expect(res.status).toBe(200);
    expect(queued).toHaveLength(0);
  });

  it("answers 500 when the queue can't take it, so Postmark tries again", async () => {
    queueError = { message: "down" };
    expect((await post(JSON.stringify(bounce))).status).toBe(500);
  });

  it("answers 503 when it isn't set up", async () => {
    delete process.env.POSTMARK_LIST_WEBHOOK_SECRET;
    try {
      expect((await post(JSON.stringify(bounce))).status).toBe(503);
    } finally {
      process.env.POSTMARK_LIST_WEBHOOK_SECRET = secret;
    }
  });
});
