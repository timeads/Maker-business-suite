import { visitorAddress } from "@/lib/helpdesk/help-centre-server";
import {
  chatAllowed,
  chatConfigured,
  chatVisitorKey,
  findChatWorkspace,
  newSecret,
  publicSettings,
  SECRET,
  secretHash,
  type ChatWorkspace,
} from "@/lib/helpdesk/chat/server";
import { verifiedEmail } from "@/lib/helpdesk/chat/identity";
import { getAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The website chat bubble's calls (public/chat-widget.js). The bubble lives on
 * the business's own site, so these answer only the origins that site is on
 * (`originsFor`), never with cookies, and every step names the workspace in
 * the address. A chat is reached only with its secret (X-Chat-Token), which
 * we hand over once and keep only as a hash.
 *
 * A shopper signed in on the shop arrives with `identity` (the email, a time
 * and the theme's signature over them). It is checked here against the
 * workspace's chat secret, and a good one naming the chat's own email is
 * written down on the chat (`note_chat_verified_email`), so the worker may
 * hand Claude that customer's orders. Nothing about an order ever goes back
 * from these routes: only `signedIn`.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["settings", "start", "send", "poll", "typing"]);

type Params = { params: Promise<{ workspace: string; action: string }> };

const appOrigin = () => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "").origin;
  } catch {
    return null;
  }
};

function corsFor(found: ChatWorkspace | null, origin: string | null): Record<string, string> {
  if (!origin || !found) return {};
  if (!found.origins.includes(origin) && origin !== appOrigin()) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Content-Type, X-Chat-Token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

const reply = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

/** The database's refusals that are written for the shopper. */
function refusal(error: { code?: string; message?: string }): { status: number; error: string } {
  switch (error.code) {
    case "P0002":
      return { status: 404, error: "This chat has ended" };
    case "55000":
      return { status: 410, error: "This chat has ended" };
    case "54000":
    case "22023":
      return { status: error.code === "54000" ? 429 : 400, error: error.message ?? "Try again" };
    default:
      return { status: 503, error: "Chat isn't working right now. Please try again shortly." };
  }
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 20_000) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (value: unknown) => (typeof value === "string" ? value : "");
const after = (value: unknown) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

/** The email the shop vouched for, or null. Reads the secret only when there is a signature. */
async function vouchedFor(
  admin: SupabaseClient,
  tenantId: string,
  identity: unknown,
): Promise<string | null> {
  if (!identity || typeof identity !== "object") return null;
  const { data, error } = await admin.rpc("chat_identity_key", { p_tenant_id: tenantId });
  if (error || typeof data !== "string") return null;
  return verifiedEmail(data, identity);
}

/** Writes the vouched-for email on the chat when it is the chat's own. */
async function noteVerified(
  admin: SupabaseClient,
  tenantId: string,
  chatId: string,
  hash: string,
  email: string | null,
): Promise<boolean> {
  if (!email) return false;
  const { data, error } = await admin.rpc("note_chat_verified_email", {
    p_tenant_id: tenantId,
    p_chat_id: chatId,
    p_secret_hash: hash,
    p_email: email,
  });
  return !error && data === true;
}

async function handle(request: Request, { params }: Params, method: "GET" | "POST") {
  const { workspace, action } = await params;
  const origin = request.headers.get("origin");
  if (!chatConfigured() || !ACTIONS.has(action)) return reply({ error: "Not found" }, 404, {});
  const admin = getAdminClient();
  let found: ChatWorkspace | null;
  try {
    found = await findChatWorkspace(workspace, admin);
  } catch {
    return reply({ error: "Chat isn't working right now." }, 503, {});
  }
  const cors = corsFor(found, origin);
  // Chat off, no such workspace, or a page that isn't the business's own: the bubble stays away.
  if (!found || !cors["Access-Control-Allow-Origin"]) return reply({ on: false }, 200, cors);

  const key = chatVisitorKey(found.tenantId, visitorAddress(request.headers));
  const wants = (m: "GET" | "POST") => method === m;

  if (action === "settings" && wants("GET")) return reply(publicSettings(found), 200, cors);

  if (action === "start" && wants("POST")) {
    if (!(await chatAllowed(admin, found.tenantId, "start", key))) {
      return reply({ error: "Too many chats started. Please try again later." }, 429, cors);
    }
    const body = await readBody(request);
    const secret = newSecret();
    const page = str(body.page);
    const vouched = await vouchedFor(admin, found.tenantId, body.identity);
    const { data, error } = await admin.rpc("chat_start", {
      p_tenant_id: found.tenantId,
      p_secret_hash: secretHash(secret),
      p_email: str(body.email).slice(0, 254),
      p_name: str(body.name).slice(0, 80),
      p_text: str(body.text).slice(0, 4000),
      p_page: /^https?:\/\//.test(page) ? page.slice(0, 500) : null,
    });
    if (error) {
      const why = refusal(error);
      return reply({ error: why.error }, why.status, cors);
    }
    const started = data as { id: string; messages: unknown[] };
    const signedIn = await noteVerified(
      admin,
      found.tenantId,
      started.id,
      secretHash(secret),
      vouched,
    );
    return reply(
      { id: started.id, token: secret, messages: started.messages, signedIn },
      200,
      cors,
    );
  }

  // Everything else is about one chat the page holds.
  const token = request.headers.get("x-chat-token") ?? "";
  const body = wants("POST") ? await readBody(request) : {};
  const url = new URL(request.url);
  const chatId = wants("POST") ? str(body.id) : (url.searchParams.get("id") ?? "");
  if (!UUID.test(chatId) || !SECRET.test(token)) {
    return reply({ error: "This chat has ended" }, 404, cors);
  }
  const allowedKind = action === "send" ? "send" : "poll";
  if (!(await chatAllowed(admin, found.tenantId, allowedKind, key))) {
    return reply({ error: "Slow down a little, please." }, 429, cors);
  }
  const hash = secretHash(token);

  if (action === "send" && wants("POST")) {
    // Signed in on the shop since the chat began: noted before the words, so
    // the worker's answer to them already knows.
    const signedIn = await noteVerified(
      admin,
      found.tenantId,
      chatId,
      hash,
      await vouchedFor(admin, found.tenantId, body.identity),
    );
    const { data, error } = await admin.rpc("chat_shopper_says", {
      p_tenant_id: found.tenantId,
      p_chat_id: chatId,
      p_secret_hash: hash,
      p_text: str(body.text).slice(0, 4000),
      p_after: after(body.after),
    });
    if (error) {
      const why = refusal(error);
      return reply({ error: why.error }, why.status, cors);
    }
    return reply({ ...(data as object), signedIn }, 200, cors);
  }

  if ((action === "poll" && wants("GET")) || (action === "typing" && wants("POST"))) {
    const typing = action === "typing";
    const { data, error } = await admin.rpc("chat_poll", {
      p_tenant_id: found.tenantId,
      p_chat_id: chatId,
      p_secret_hash: hash,
      // Typing only says so; nothing to hand back.
      p_after: typing ? Number.MAX_SAFE_INTEGER : after(url.searchParams.get("after")),
      p_typing: typing,
    });
    if (error) {
      const why = refusal(error);
      return reply({ error: why.error }, why.status, cors);
    }
    const settings = publicSettings(found);
    return reply(typing ? { ok: true } : { ...(data as object), open: settings.open }, 200, cors);
  }

  return reply({ error: "Not found" }, 404, cors);
}

export const GET = (request: Request, context: Params) => handle(request, context, "GET");
export const POST = (request: Request, context: Params) => handle(request, context, "POST");

export async function OPTIONS(request: Request, { params }: Params) {
  const { workspace } = await params;
  let found: ChatWorkspace | null = null;
  try {
    if (chatConfigured()) found = await findChatWorkspace(workspace);
  } catch {
    found = null;
  }
  return new Response(null, {
    status: 204,
    headers: corsFor(found, request.headers.get("origin")),
  });
}
