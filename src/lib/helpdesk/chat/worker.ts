import type { SupabaseClient } from "@supabase/supabase-js";
import { localDay } from "../../bookings/slots";
import { moduleOpen } from "../../module-access";
import { withTenant } from "../../supabase/admin";
import { claudeAllowanceLeft } from "../../stock/mail/intake";
import { HELPDESK_MODULE } from "../config";
import { closestEntries } from "../manual/search";
import { docText } from "../manual/sections";
import { sendPayloadSchema, summaryOf } from "../outbox";
import { parseRichDoc, textToRich } from "../rich";
import type { AnswerInput, AnswerResult, ChatOrder } from "./answer";
import { CHAT_KEY, parseChatConfig, type ChatConfig } from "./config";
import { loadChatOrders } from "./orders";
import { asksAboutStock, loadChatStock, type ChatStockItem } from "./stock";
import { afterShopperWrites, chatOpen, sweepChat, transcriptText, type ChatState } from "./rules";

/**
 * The worker's side of website chat. Two turns, both small:
 *  - `drainChatSteps`: each chat the shopper wrote in since it was last
 *    answered is claimed once, and what happens next is filed through
 *    `file_chat_step` (Claude's answer, Claude's draft for the team, or "a
 *    person is coming"). If the shopper wrote again meanwhile the step is
 *    "stale" and the next claim answers both.
 *  - `sweepChats`: a shopper left waiting too long, or gone with a question,
 *    is answered by email (the transcript, through the outbox, once:
 *    `move_chat_to_email`); a quiet chat ends.
 * Every word Claude writes is counted against the plan's AI allowance; with
 * none left, a person answers.
 */

export type ChatWorkerDeps = {
  admin: SupabaseClient;
  /** Claude, or null when no key is set. */
  answer: ((input: AnswerInput) => Promise<AnswerResult>) | null;
  allowance?: (tenantId: string) => Promise<number>;
  /** A signed-in customer's recent orders (`orders.ts`); only ever asked for a verified email. */
  orders?: (tenantId: string, email: string, timeZone: string) => Promise<ChatOrder[]>;
  /** The items a chat asks about (`stock.ts`); only ever asked where the business allowed it. */
  stock?: (
    tenantId: string,
    input: {
      words: string;
      page: string | null;
      today: string;
      bufferDays: number;
      timeZone: string;
    },
  ) => Promise<ChatStockItem[]>;
  /** Whether the workspace has Stock (`moduleOpen`). */
  hasStock?: (tenantId: string) => Promise<boolean>;
  now?: () => number;
};

type Tenant = { name: string; timezone: string; config: ChatConfig };

/** Fixed words the shopper sees from us (never a model's). */
export const CHAT_WORDS = {
  coming: "Thanks! Someone from the team will reply here shortly.",
  emailed: (email: string) =>
    `We've sent this chat to ${email}. Reply to that email any time and we'll carry on there.`,
  ended: "This chat has ended. Start a new one any time.",
};

async function tenantFacts(
  admin: SupabaseClient,
  tenantId: string,
  cache: Map<string, Tenant | null>,
): Promise<Tenant | null> {
  if (cache.has(tenantId)) return cache.get(tenantId)!;
  const facts = await withTenant(
    tenantId,
    async (scope) => {
      const [{ data: config }, { data: tenant }] = await Promise.all([
        scope
          .select("configs", "body")
          .eq("module", HELPDESK_MODULE)
          .eq("key", CHAT_KEY)
          .maybeSingle(),
        admin.from("tenants").select("name, timezone").eq("id", tenantId).maybeSingle(),
      ]);
      if (!tenant) return null;
      return {
        name: String(tenant.name),
        timezone: String(tenant.timezone || "UTC"),
        config: parseChatConfig((config as { body?: unknown } | null)?.body),
      };
    },
    admin,
  );
  cache.set(tenantId, facts);
  return facts;
}

type LineRow = { who: string; name: string | null; body: string; created_at: string };

async function chatLines(admin: SupabaseClient, tenantId: string, chatId: string) {
  return withTenant(
    tenantId,
    async (scope) => {
      const { data, error } = await scope
        .select("chat_lines", "who, name, body, created_at")
        .eq("chat_id", chatId)
        .order("id", { ascending: false })
        .limit(60);
      if (error) throw new Error(`could not read a chat: ${error.message}`);
      return ((data ?? []) as unknown as LineRow[]).reverse();
    },
    admin,
  );
}

/** The email the shop vouched for on this chat, if any (`note_chat_verified_email`). */
async function verifiedEmailOf(
  admin: SupabaseClient,
  tenantId: string,
  chatId: string,
): Promise<string | null> {
  return withTenant(
    tenantId,
    async (scope) => {
      const { data, error } = await scope
        .select("chats", "verified_email, email")
        .eq("id", chatId)
        .maybeSingle();
      if (error || !data) return null;
      const row = data as unknown as { verified_email: string | null; email: string };
      // Only ever the email the chat runs under.
      return row.verified_email && row.verified_email === row.email ? row.verified_email : null;
    },
    admin,
  );
}

/** A verified customer's orders for Claude, or null (nobody vouched; or they couldn't be read). */
async function ordersForChat(
  deps: ChatWorkerDeps,
  tenantId: string,
  chatId: string,
  timeZone: string,
): Promise<ChatOrder[] | null> {
  try {
    const email = await verifiedEmailOf(deps.admin, tenantId, chatId);
    if (!email) return null;
    return await (
      deps.orders ??
      ((id: string, who: string, zone: string) => loadChatOrders(deps.admin, id, who, zone))
    )(tenantId, email, timeZone);
  } catch (err) {
    console.error(`chat ${chatId}: orders not read`, err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * The business's own help articles that fit the chat: those published on the
 * help centre or marked shareable with customers. Never a team-only note.
 */
export async function chatArticles(
  admin: SupabaseClient,
  tenantId: string,
  words: string,
): Promise<{ title: string; text: string }[]> {
  return withTenant(
    tenantId,
    async (scope) => {
      const { data } = await scope
        .select("manual_articles", "id, title, body, tags, shareable, public_state")
        .or("public_state.eq.published,shareable.eq.true")
        .limit(500);
      const rows = (data ?? []) as unknown as {
        id: string;
        title: string;
        body: unknown;
        tags: string[] | null;
      }[];
      const texts = new Map(rows.map((row) => [row.id, docText(parseRichDoc(row.body) ?? [])]));
      return closestEntries(
        rows.map((row) => ({
          id: row.id,
          kind: "article" as const,
          title: row.title,
          summary: "",
          labels: row.tags ?? [],
          text: texts.get(row.id) ?? "",
        })),
        words,
        { limit: 4, minShared: 1 },
      ).map((match) => ({ title: match.entry.title, text: texts.get(match.entry.id) ?? "" }));
    },
    admin,
  );
}

/**
 * What Claude may say about stock in this chat, or null: only with the
 * owner's `stock_answers` switch, in a workspace with Stock, when the
 * shopper's latest words ask about stock.
 */
async function stockForChat(
  deps: ChatWorkerDeps,
  chat: { id: string; tenant_id: string; page_url: string | null },
  tenant: Tenant,
  latest: string,
  now: number,
): Promise<ChatStockItem[] | null> {
  if (!tenant.config.stock_answers || !asksAboutStock(latest)) return null;
  try {
    const open = await (deps.hasStock ?? ((id: string) => moduleOpen(id, "stock", deps.admin)))(
      chat.tenant_id,
    );
    if (!open) return null;
    const input = {
      words: latest,
      page: chat.page_url,
      today: localDay(new Date(now), tenant.timezone),
      bufferDays: tenant.config.stock_buffer_days,
      timeZone: tenant.timezone,
    };
    return await (
      deps.stock ?? ((id: string, args: typeof input) => loadChatStock(deps.admin, id, args))
    )(chat.tenant_id, input);
  } catch (err) {
    console.error(`chat ${chat.id}: stock not read`, err instanceof Error ? err.message : err);
    return null;
  }
}

const asFrom = (who: string): "shopper" | "ai" | "team" | null =>
  who === "shopper" || who === "ai" || who === "team" ? who : null;

type Claimed = {
  id: string;
  tenant_id: string;
  ticket_id: string;
  state: ChatState;
  through_line: number;
  ai_replies: number;
  email: string;
  name: string | null;
  page_url: string | null;
};

export async function drainChatSteps(deps: ChatWorkerDeps): Promise<number> {
  const { admin } = deps;
  const now = deps.now ?? Date.now;
  const { data, error } = await admin.rpc("claim_chat_steps", { p_limit: 10 });
  if (error) throw new Error(`could not claim chats: ${error.message}`);
  const claimed = (data ?? []) as Claimed[];
  const tenants = new Map<string, Tenant | null>();
  const allowances = new Map<string, number>();
  const allowanceFor = async (tenantId: string) => {
    if (!allowances.has(tenantId)) {
      allowances.set(
        tenantId,
        await (
          deps.allowance ??
          ((id: string) => claudeAllowanceLeft(id, admin, new Date(now()), "module.helpdesk"))
        )(tenantId),
      );
    }
    return allowances.get(tenantId)!;
  };

  for (const chat of claimed) {
    const file = async (
      step: "ai_answer" | "ai_draft" | "person",
      text: string | null,
      handoff = false,
    ) => {
      const tenant = tenants.get(chat.tenant_id);
      const open = tenant ? chatOpen(tenant.config, now(), tenant.timezone) : true;
      const notice = open
        ? CHAT_WORDS.coming
        : tenant?.config.away_message || "We're not here right now. We'll reply by email.";
      const { error: stepError } = await admin.rpc("file_chat_step", {
        p_chat_id: chat.id,
        p_through: chat.through_line,
        p_step: step,
        p_text: text,
        p_handoff: handoff,
        p_notice: notice,
      });
      if (stepError) console.error(`chat ${chat.id}: step not filed (${stepError.message})`);
    };
    try {
      const tenant = await tenantFacts(admin, chat.tenant_id, tenants);
      if (!tenant) continue;
      const config = tenant.config;
      const aiWanted = config.ai !== "off" && deps.answer !== null;
      const left = aiWanted ? await allowanceFor(chat.tenant_id) : 0;
      const next = afterShopperWrites({
        state: chat.state,
        config,
        aiReady: aiWanted && left > 0,
        aiReplies: chat.ai_replies,
      });
      if (next.kind === "none" || next.kind === "person") {
        // "none" while waiting: marked as seen, so it isn't claimed again.
        await file("person", null);
        continue;
      }
      const lines = (await chatLines(admin, chat.tenant_id, chat.id)).flatMap((line) => {
        const from = asFrom(line.who);
        return from ? [{ from, text: line.body }] : [];
      });
      const words = lines
        .filter((line) => line.from === "shopper")
        .slice(-3)
        .map((line) => line.text)
        .join("\n");
      const [articles, orders, stock] = await Promise.all([
        chatArticles(admin, chat.tenant_id, words),
        ordersForChat(deps, chat.tenant_id, chat.id, tenant.timezone),
        stockForChat(deps, chat, tenant, words, now()),
      ]);
      let result: AnswerResult;
      try {
        result = await deps.answer!({
          business: tenant.name,
          mode: next.kind === "ai_answer" ? "answer" : "draft",
          lines,
          articles,
          page: chat.page_url,
          orders,
          stock,
        });
      } catch (err) {
        console.error(
          `chat ${chat.id}: Claude couldn't be reached`,
          err instanceof Error ? err.message : err,
        );
        await file("person", null);
        continue;
      }
      allowances.set(chat.tenant_id, left - result.tokens);
      const { error: usageError } = await admin.rpc("record_usage", {
        p_tenant_id: chat.tenant_id,
        p_type: "ai_tokens",
        p_quantity: result.tokens,
      });
      if (usageError) console.error(`Could not record AI usage: ${usageError.message}`);
      if (!result.ok) {
        await file("person", null);
      } else if (next.kind === "ai_draft") {
        await file("ai_draft", result.reply || null);
      } else if (result.reply) {
        await file("ai_answer", result.reply, result.handoff);
      } else {
        await file("person", null);
      }
    } catch (err) {
      console.error(`chat ${chat.id}: not answered`, err instanceof Error ? err.message : err);
    }
  }
  return claimed.length;
}

type SweepRow = {
  id: string;
  tenant_id: string;
  ticket_id: string;
  state: ChatState;
  visitor_seen_at: string | null;
  waiting_since: string | null;
  last_word: string | null;
  email: string;
  name: string | null;
};

/** The email a chat moves to: a short note, then the chat so far. */
export function transcriptEmail(
  facts: { business: string; name: string | null; why: string },
  transcript: string,
): string {
  const hello = facts.name ? `Hi ${facts.name.split(" ")[0]},` : "Hi,";
  const lead = /left|unanswered/i.test(facts.why)
    ? "Thanks for chatting with us. We didn't want to leave your question hanging, so here's our chat so far. Reply to this email and we'll carry on here."
    : "Sorry we couldn't get to you in the chat in time. Here's what you wrote; someone from the team will reply to this email.";
  return `${hello}\n\n${lead}\n\n${transcript}\n\n${facts.business}`;
}

export async function sweepChats(deps: Pick<ChatWorkerDeps, "admin" | "now">): Promise<number> {
  const { admin } = deps;
  const now = deps.now ?? Date.now;
  const { data, error } = await admin.rpc("chat_sweep_list", { p_limit: 100 });
  if (error) throw new Error(`could not list chats: ${error.message}`);
  const rows = (data ?? []) as SweepRow[];
  const tenants = new Map<string, Tenant | null>();
  let done = 0;
  for (const chat of rows) {
    try {
      const tenant = await tenantFacts(admin, chat.tenant_id, tenants);
      if (!tenant) continue;
      const lastWord = asFrom(chat.last_word ?? "");
      const step = sweepChat(
        {
          state: chat.state,
          visitorSeenAt: chat.visitor_seen_at,
          waitingSince: chat.waiting_since,
          lastWord,
        },
        tenant.config,
        now(),
      );
      if (step.kind === "none") continue;
      if (step.kind === "end") {
        const { error: endError } = await admin.rpc("end_chat", {
          p_chat_id: chat.id,
          p_close: step.close,
          p_notice: CHAT_WORDS.ended,
        });
        if (endError) throw new Error(endError.message);
        done += 1;
        continue;
      }
      const lines = (await chatLines(admin, chat.tenant_id, chat.id)).flatMap((line) => {
        const from = asFrom(line.who);
        return from ? [{ from, name: line.name, text: line.body, at: line.created_at }] : [];
      });
      const text = transcriptEmail(
        { business: tenant.name, name: chat.name, why: step.why },
        transcriptText(lines, {
          business: tenant.name,
          shopperName: chat.name,
          timeZone: tenant.timezone,
        }).slice(0, 30_000),
      );
      const payload = sendPayloadSchema.parse({
        kind: "reply",
        to: [chat.email],
        doc: textToRich(text),
        then: "keep",
      });
      const { error: moveError } = await admin.rpc("move_chat_to_email", {
        p_chat_id: chat.id,
        p_payload: payload,
        p_summary: { ...summaryOf(payload), why: step.why },
        p_notice: CHAT_WORDS.emailed(chat.email),
      });
      if (moveError) throw new Error(moveError.message);
      done += 1;
    } catch (err) {
      console.error(`chat ${chat.id}: not tidied`, err instanceof Error ? err.message : err);
    }
  }
  return done;
}
