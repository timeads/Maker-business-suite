import type { MessageHeader } from "./message";

/**
 * ALL Postmark HTTP for the list (docs/email-list.md): sending on the
 * Broadcast stream, and the account's Domains API for the sending domain.
 * Plain fetch, no SDK. Tokens are read from the environment here and never
 * logged, returned or put in an error's words.
 *
 *   POSTMARK_SERVER_TOKEN       the suite's server (already used for transactional mail)
 *   POSTMARK_BROADCAST_STREAM   the Broadcast stream's id on that server ("broadcast")
 *   POSTMARK_ACCOUNT_TOKEN      account-level: create and check sending domains
 */

const API = "https://api.postmarkapp.com";
/** Postmark takes at most 500 messages in one batch. */
export const BATCH_LIMIT = 500;
/** Failures that happen before a byte leaves, so nothing can have been sent. */
const NEVER_LEFT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]);
/**
 * How long we wait for Postmark. A request still open after this is given up
 * on and counts as "unsure" (it may have gone), so a hung connection can't
 * stall the worker.
 */
const SEND_TIMEOUT_MS = 60_000;
const ACCOUNT_TIMEOUT_MS = 20_000;
/**
 * Whole-request answers that can come after Postmark had already started on
 * the batch (its own error, or a gateway giving up on it): we can't know
 * nothing went, so these are "unsure", never tried again.
 */
const MAYBE_TAKEN = new Set([500, 502, 504]);

export type Fetcher = typeof fetch;

export const broadcastStream = () => process.env.POSTMARK_BROADCAST_STREAM || "broadcast";
export const sendingConfigured = () => Boolean(process.env.POSTMARK_SERVER_TOKEN);
export const accountConfigured = () => Boolean(process.env.POSTMARK_ACCOUNT_TOKEN);

export type OutgoingMessage = {
  /** "Name <address>", made by `fromLine`. */
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: MessageHeader[];
  /** Our own record, for matching Postmark's answer; never anything secret. */
  metadata?: Record<string, string>;
  trackOpens?: boolean;
  trackClicks?: boolean;
  /** Defaults to the Broadcast stream. */
  stream?: string;
};

/** A display name made safe for a From header, then the address. */
export function fromLine(name: string, address: string): string {
  const clean = name
    .replace(/[\r\n"<>\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return clean ? `"${clean}" <${address}>` : address;
}

function toPostmark(message: OutgoingMessage) {
  return {
    From: message.from,
    To: message.to,
    ...(message.replyTo ? { ReplyTo: message.replyTo } : {}),
    Subject: message.subject,
    HtmlBody: message.html,
    TextBody: message.text,
    Headers: message.headers ?? [],
    Metadata: message.metadata ?? {},
    TrackOpens: Boolean(message.trackOpens),
    TrackLinks: message.trackClicks ? "HtmlAndText" : "None",
    MessageStream: message.stream ?? broadcastStream(),
  };
}

/**
 * How one message in a batch went:
 *  - `sent`: Postmark took it (its MessageID is kept to match bounces later).
 *  - `failed`: Postmark said no to this one (inactive or bad address, ...).
 *  - `unsure`: we asked and never heard back; it may have gone.
 *  - `retry`: Postmark plainly took nothing from the whole request for now
 *    (too fast, down for maintenance), or we never reached it; safe to try
 *    again later.
 *  - `refused`: Postmark took nothing from the whole request and isn't
 *    likely to change its mind (a bad token, a stream that isn't there, a
 *    request it won't read): tried again a few times at most, then failed.
 */
export type BatchOutcome =
  | { outcome: "sent"; messageId: string }
  | { outcome: "failed" | "unsure" | "retry" | "refused"; detail: string };

/** Whole-request answers that only mean "not now". */
const NOT_NOW = new Set([429, 503]);

/** Sends up to 500 messages in one request. The answer is in the same order as `messages`. */
export async function sendBatch(
  messages: OutgoingMessage[],
  fetcher: Fetcher = fetch,
): Promise<BatchOutcome[]> {
  if (messages.length > BATCH_LIMIT) throw new Error("Postmark takes at most 500 at once");
  if (messages.length === 0) return [];
  const token = process.env.POSTMARK_SERVER_TOKEN;
  const all = (outcome: BatchOutcome) => messages.map(() => outcome);
  if (!token) return all({ outcome: "retry", detail: "Sending isn't set up on this server yet." });
  let res: Response;
  try {
    res = await fetcher(`${API}/email/batch`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Postmark-Server-Token": token,
      },
      body: JSON.stringify(messages.map(toPostmark)),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    return typeof code === "string" && NEVER_LEFT.has(code)
      ? all({ outcome: "retry", detail: "We couldn't reach the mail service." })
      : all({ outcome: "unsure", detail: "We never heard back from the mail service." });
  }
  if (!res.ok) {
    console.error(`List batch refused: Postmark responded ${res.status}`);
    if (MAYBE_TAKEN.has(res.status)) {
      return all({ outcome: "unsure", detail: "The mail service had a problem part way through." });
    }
    // An error for the whole request: none of it was taken. Too fast or
    // down for maintenance passes; anything else (bad token, missing stream,
    // a request it won't read) won't by itself.
    return NOT_NOW.has(res.status)
      ? all({ outcome: "retry", detail: `The mail service asked us to wait (${res.status}).` })
      : all({
          outcome: "refused",
          detail: `The mail service refused to send this campaign (${res.status}). We'll try again a couple of times; if it keeps refusing, ask the person who runs your workspace to check the mail settings.`,
        });
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return all({ outcome: "unsure", detail: "The mail service's answer couldn't be read." });
  }
  if (!Array.isArray(body) || body.length !== messages.length) {
    return all({ outcome: "unsure", detail: "The mail service's answer couldn't be read." });
  }
  return body.map((item): BatchOutcome => {
    const each = (item ?? {}) as { ErrorCode?: unknown; MessageID?: unknown; Message?: unknown };
    if (each.ErrorCode === 0 && typeof each.MessageID === "string" && each.MessageID) {
      return { outcome: "sent", messageId: each.MessageID };
    }
    const words = typeof each.Message === "string" ? each.Message.slice(0, 200) : "";
    return {
      outcome: "failed",
      detail: words ? `The mail service said: ${words}` : "The mail service didn't take it.",
    };
  });
}

/** Sends one message (a test, a confirmation email). */
export async function sendOne(
  message: OutgoingMessage,
  fetcher: Fetcher = fetch,
): Promise<BatchOutcome> {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  if (!token) return { outcome: "retry", detail: "Sending isn't set up on this server yet." };
  let res: Response;
  try {
    res = await fetcher(`${API}/email`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Postmark-Server-Token": token,
      },
      body: JSON.stringify(toPostmark(message)),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    return typeof code === "string" && NEVER_LEFT.has(code)
      ? { outcome: "retry", detail: "We couldn't reach the mail service." }
      : { outcome: "unsure", detail: "We never heard back from the mail service." };
  }
  let body: { ErrorCode?: unknown; MessageID?: unknown; Message?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    // Read below as a refusal.
  }
  if (res.ok && body.ErrorCode === 0 && typeof body.MessageID === "string") {
    return { outcome: "sent", messageId: body.MessageID };
  }
  console.error(`List email refused: Postmark responded ${res.status}`);
  const words = typeof body.Message === "string" ? body.Message.slice(0, 200) : "";
  return {
    outcome: "failed",
    detail: words
      ? `The mail service said: ${words}`
      : `The mail service refused it (${res.status}).`,
  };
}

// ---------------------------------------------------------------------------
// Sending domains (account token)
// ---------------------------------------------------------------------------

/** What Postmark says about a sending domain: the DNS records and whether they're seen. */
export type PostmarkDomain = {
  id: number;
  name: string;
  /** The DKIM TXT record to add. Before the first check it's the "pending" one. */
  dkimHost: string;
  dkimValue: string;
  dkimVerified: boolean;
  /** The Return-Path CNAME: returnPathHost → returnPathValue ("pm.mtasv.net"). */
  returnPathHost: string;
  returnPathValue: string;
  returnPathVerified: boolean;
};

export class PostmarkAccountError extends Error {
  constructor(
    readonly status: number,
    readonly words: string,
  ) {
    super(`Postmark account API responded ${status}`);
  }
}

function readDomain(body: unknown): PostmarkDomain {
  const d = (body ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  // Postmark gives the new key as "pending" until it has seen it in DNS;
  // the one to add is the pending one when there is one.
  const pendingHost = text(d.DKIMPendingHost);
  return {
    id: typeof d.ID === "number" ? d.ID : 0,
    name: text(d.Name).toLowerCase(),
    dkimHost: pendingHost || text(d.DKIMHost),
    dkimValue: pendingHost ? text(d.DKIMPendingTextValue) : text(d.DKIMTextValue),
    dkimVerified: d.DKIMVerified === true,
    returnPathHost: text(d.ReturnPathDomain).toLowerCase(),
    returnPathValue: text(d.ReturnPathDomainCNAMEValue) || "pm.mtasv.net",
    returnPathVerified: d.ReturnPathDomainVerified === true,
  };
}

async function account(
  path: string,
  init: { method: "GET" | "POST" | "PUT"; body?: unknown },
  fetcher: Fetcher,
): Promise<unknown> {
  const token = process.env.POSTMARK_ACCOUNT_TOKEN;
  if (!token) throw new PostmarkAccountError(0, "Domain set-up isn't switched on yet.");
  let res: Response;
  try {
    res = await fetcher(`${API}${path}`, {
      method: init.method,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Postmark-Account-Token": token,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
    });
  } catch {
    throw new PostmarkAccountError(0, "We couldn't reach Postmark. Try again in a moment.");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const words = (body as { Message?: unknown } | null)?.Message;
    throw new PostmarkAccountError(
      res.status,
      typeof words === "string" ? words.slice(0, 200) : `Postmark refused (${res.status}).`,
    );
  }
  return body;
}

/** Finds a domain already on the account by name, or null. */
export async function findDomain(
  name: string,
  fetcher: Fetcher = fetch,
): Promise<PostmarkDomain | null> {
  const wanted = name.toLowerCase();
  for (let offset = 0; offset < 5000; offset += 500) {
    const body = (await account(
      `/domains?count=500&offset=${offset}`,
      { method: "GET" },
      fetcher,
    )) as {
      Domains?: { ID?: number; Name?: string }[];
    } | null;
    const list = body?.Domains ?? [];
    const hit = list.find((d) => (d.Name ?? "").toLowerCase() === wanted);
    if (hit && typeof hit.ID === "number") return getDomain(hit.ID, fetcher);
    if (list.length < 500) return null;
  }
  return null;
}

/** Adds a sending domain with its Return-Path on a subdomain (so MX is untouched). */
export async function createDomain(
  name: string,
  returnPath: string,
  fetcher: Fetcher = fetch,
): Promise<PostmarkDomain> {
  return readDomain(
    await account(
      "/domains",
      { method: "POST", body: { Name: name, ReturnPathDomain: returnPath } },
      fetcher,
    ),
  );
}

/** Sets a domain's Return-Path (for a domain added earlier without one). */
export async function setReturnPath(
  id: number,
  returnPath: string,
  fetcher: Fetcher = fetch,
): Promise<PostmarkDomain> {
  return readDomain(
    await account(
      `/domains/${id}`,
      { method: "PUT", body: { ReturnPathDomain: returnPath } },
      fetcher,
    ),
  );
}

export async function getDomain(id: number, fetcher: Fetcher = fetch): Promise<PostmarkDomain> {
  return readDomain(await account(`/domains/${id}`, { method: "GET" }, fetcher));
}

/** Asks Postmark to look at DNS again, for both records, and answers what it now sees. */
export async function verifyDomain(id: number, fetcher: Fetcher = fetch): Promise<PostmarkDomain> {
  await account(`/domains/${id}/verifyDkim`, { method: "PUT" }, fetcher);
  return readDomain(await account(`/domains/${id}/verifyReturnPath`, { method: "PUT" }, fetcher));
}
