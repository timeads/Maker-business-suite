import { timingSafeEqual } from "node:crypto";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Postmark's webhooks for the Broadcast stream that "Your list" campaigns go
 * out on (docs/email-list.md): Bounce, SpamComplaint, SubscriptionChange,
 * Delivery, Open and Click. Postmark doesn't sign these, so the webhook URL
 * carries a username and secret (https://postmark:SECRET@host/...), which
 * arrive as HTTP Basic auth.
 *
 * Each event is queued once, by an id made from what it is, which message it
 * is about and when (`enqueue_postmark_list_event`), and the worker applies
 * it (`apply_postmark_list_events`). Nothing is done here but queueing, so
 * Postmark gets its answer quickly. Only the fields the worker needs are
 * kept: never the recipient's address or a bounced message's content.
 */

/** Each kind of event, and the field that says when it happened. */
const WHEN: Record<string, string> = {
  Bounce: "BouncedAt",
  SpamComplaint: "BouncedAt",
  SubscriptionChange: "ChangedAt",
  Delivery: "DeliveredAt",
  Open: "ReceivedAt",
  Click: "ReceivedAt",
};

/** What the worker reads (supabase/migrations/20270412000100_email_list.sql). */
const KEEP = [
  "RecordType",
  "ID",
  "MessageID",
  "MessageStream",
  "Type",
  "TypeCode",
  "SuppressSending",
  "SuppressionReason",
  "Origin",
  "FirstOpen",
  "BouncedAt",
  "ChangedAt",
  "DeliveredAt",
  "ReceivedAt",
  "Metadata",
] as const;

const scalar = (v: unknown) =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/** The event's own id, the same each time Postmark sends it again. */
function eventId(payload: Record<string, unknown>): string | null {
  const type = payload.RecordType;
  const messageId = payload.MessageID;
  if (typeof type !== "string" || !Object.hasOwn(WHEN, type)) return null;
  if (typeof messageId !== "string" || !messageId) return null;
  const own = typeof payload.ID === "number" || typeof payload.ID === "string" ? payload.ID : "";
  const at = payload[WHEN[type]];
  return [type, own || messageId, typeof at === "string" ? at : ""].join(":").slice(0, 300);
}

function slim(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEEP) {
    const value = payload[key];
    if (scalar(value)) out[key] = value;
  }
  const meta = payload.Metadata;
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const m = meta as Record<string, unknown>;
    out.Metadata = {
      ...(typeof m.campaign === "string" ? { campaign: m.campaign.slice(0, 64) } : {}),
      ...(typeof m.send === "string" ? { send: m.send.slice(0, 64) } : {}),
    };
  }
  return out;
}

export async function POST(request: Request) {
  const secret = process.env.POSTMARK_LIST_WEBHOOK_SECRET;
  if (!secret || !process.env.SUPABASE_SECRET_KEY) {
    return Response.json({ error: "List webhooks are not configured" }, { status: 503 });
  }

  const expected = Buffer.from(`Basic ${Buffer.from(`postmark:${secret}`).toString("base64")}`);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return Response.json({ error: "Not authorized" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Malformed event" }, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return Response.json({ error: "Malformed event" }, { status: 400 });
  }
  const event = payload as Record<string, unknown>;
  if (typeof event.RecordType === "string" && !Object.hasOwn(WHEN, event.RecordType)) {
    // A kind we don't use (Inbound, say): nothing to do, and no retries.
    return Response.json({ received: true, ignored: true });
  }
  const id = eventId(event);
  if (!id) return Response.json({ error: "Malformed event" }, { status: 400 });

  const { error } = await getAdminClient().rpc("enqueue_postmark_list_event", {
    p_id: id,
    p_payload: slim(event),
  });
  if (error) {
    // A 5xx makes Postmark retry.
    console.error(`Could not queue list event ${event.RecordType}: ${error.message}`);
    return Response.json({ error: "Could not queue event" }, { status: 500 });
  }
  return Response.json({ received: true });
}
