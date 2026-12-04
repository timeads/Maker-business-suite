import type { AvailabilityRule } from "../../bookings/slots";
import { WEEKDAYS, WEEK_ORDER, minuteOf } from "../auto-reply/form";
import { CHAT_AI, chatConfigSchema, type ChatAi, type ChatConfig } from "./config";

/**
 * Settings → Help desk → Website chat: reading the form into the setting, and
 * the words for its choices. Pure.
 */

export const CHAT_AI_LABELS: Record<ChatAi, { title: string; detail: string }> = {
  off: {
    title: "Your team answers",
    detail: "The shopper is told someone will be with them shortly. Claude stays out of it.",
  },
  draft: {
    title: "Claude suggests, your team sends",
    detail:
      "Claude writes a suggested reply from your help articles into the reply box. A person reads it and presses send.",
  },
  auto: {
    title: "Claude answers by itself",
    detail:
      "Claude answers from your help articles straight away, and hands over to your team when they don't cover the question or the shopper wants a person. For a customer signed in on your shop, it can also say where their recent orders are, and, if you allow it below, when something is back in stock.",
  },
};

export type ReadChatForm = { ok: true; value: ChatConfig } | { ok: false; error: string };

export function readChatForm(get: (name: string) => string | null): ReadChatForm {
  const hours: AvailabilityRule[] = [];
  for (const weekday of WEEK_ORDER) {
    if (get(`day_${weekday}_open`) !== "1") continue;
    const start = minuteOf(get(`day_${weekday}_start`) ?? "");
    const end = minuteOf(get(`day_${weekday}_end`) ?? "");
    if (start === null || end === null) {
      return { ok: false, error: `${WEEKDAYS[weekday]}: give a start and an end time.` };
    }
    const until = end === 23 * 60 + 59 ? 1440 : end;
    if (until <= start) {
      return { ok: false, error: `${WEEKDAYS[weekday]}: the end time is before the start.` };
    }
    hours.push({ weekday, start_minute: start, end_minute: until });
  }
  const words = (name: string) => (get(name) ?? "").replace(/\r\n?/g, "\n").trim();
  if (
    /[<>]/.test(
      `${words("title")}${words("greeting")}${words("away_message")}${words("assistant_name")}`,
    )
  ) {
    return { ok: false, error: "Leave out < and >: the chat shows plain words only." };
  }
  const origins = (get("origins") ?? "")
    .split(/[\s,]+/)
    .map((one) => one.trim().toLowerCase().replace(/\/+$/, ""))
    .filter(Boolean);
  const badOrigin = origins.find((one) => !/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(one));
  if (badOrigin) {
    return {
      ok: false,
      error: `“${badOrigin}” isn't a site address. Write each like https://www.example.com, with nothing after the name.`,
    };
  }
  const ai = CHAT_AI.find((one) => one === get("ai")) ?? "draft";
  const parsed = chatConfigSchema.safeParse({
    version: 1,
    on: get("on") === "1",
    ai,
    title: words("title"),
    greeting: words("greeting"),
    assistant_name: words("assistant_name"),
    away_message: words("away_message"),
    color: (get("color") ?? "").trim(),
    position: get("position") === "left" ? "left" : "right",
    hours,
    handoff_minutes: Number(get("handoff_minutes") ?? "3"),
    max_ai_replies: Number(get("max_ai_replies") ?? "12"),
    stock_answers: get("stock_answers") === "1",
    stock_buffer_days: Number(get("stock_buffer_days") ?? "2"),
    origins: [...new Set(origins)],
  });
  if (!parsed.success) {
    const where = String(parsed.error.issues[0]?.path[0] ?? "");
    const say: Record<string, string> = {
      title: "Keep the title to 60 characters.",
      greeting: "Keep the greeting to 300 characters.",
      assistant_name: "Keep the assistant's name to 40 characters.",
      away_message: "Keep the away message to 300 characters.",
      color: "Pick a colour, or leave it to your brand kit's.",
      handoff_minutes: "The wait before email is a whole number of minutes, from 1 to 60.",
      max_ai_replies: "Claude's answers in one chat is a whole number from 1 to 50.",
      stock_buffer_days:
        "The days added for checking a delivery in is a whole number from 0 to 30.",
      origins: "Up to 20 site addresses.",
    };
    return {
      ok: false,
      error: say[where] ?? "We couldn't read that. Check the fields and try again.",
    };
  }
  return { ok: true, value: parsed.data };
}

/** The line a business pastes into its site, just before `</body>`. */
export function chatSnippet(appUrl: string, slug: string): string {
  return `<script src="${appUrl.replace(/\/+$/, "")}/chat-widget.js" data-workspace="${slug}" defer></script>`;
}

/** Stands in for the secret when the person reading can't see it. */
export const SECRET_PLACEHOLDER = "PASTE-YOUR-CHAT-SECRET-HERE";

/**
 * The same bubble for a Shopify theme, vouching for a signed-in customer:
 * Liquid signs "lowercased email|unix seconds" with the workspace's chat
 * secret (`hmac_sha256`), and the bubble passes the email, time and signature
 * on (`identity.ts` checks them). Liquid runs on the shop's server, so the
 * secret never reaches a shopper's browser. Without a secret (or with the
 * placeholder) the bubble works as before, with nobody signed in.
 */
export function signedChatSnippet(appUrl: string, slug: string, secret: string | null): string {
  const key = secret && /^[0-9a-f]{64}$/.test(secret) ? secret : SECRET_PLACEHOLDER;
  const src = `${appUrl.replace(/\/+$/, "")}/chat-widget.js`;
  return [
    "{%- comment -%} Website chat. A signed-in customer is vouched for with the secret below, so the chat can look up their orders. Keep it in your theme only. {%- endcomment -%}",
    `{%- assign mbs_chat_secret = '${key}' -%}`,
    "{%- if customer and mbs_chat_secret != blank -%}{%- assign mbs_chat_ts = 'now' | date: '%s' -%}{%- capture mbs_chat_msg -%}{{ customer.email | downcase }}|{{ mbs_chat_ts }}{%- endcapture -%}{%- endif -%}",
    `<script src="${src}" data-workspace="${slug}"{% if customer %} data-name="{{ customer.name | escape }}" data-email="{{ customer.email | escape }}"{% if mbs_chat_secret != blank %} data-ts="{{ mbs_chat_ts }}" data-sig="{{ mbs_chat_msg | hmac_sha256: mbs_chat_secret }}"{% endif %}{% endif %} defer></script>`,
  ].join("\n");
}
