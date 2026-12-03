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
      "Claude answers from your help articles straight away, and hands over to your team when they don't cover the question, the shopper asks about an order, or wants a person.",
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
  if (/[<>]/.test(`${words("title")}${words("greeting")}${words("away_message")}`)) {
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
    away_message: words("away_message"),
    color: (get("color") ?? "").trim(),
    position: get("position") === "left" ? "left" : "right",
    hours,
    handoff_minutes: Number(get("handoff_minutes") ?? "3"),
    max_ai_replies: Number(get("max_ai_replies") ?? "12"),
    origins: [...new Set(origins)],
  });
  if (!parsed.success) {
    const where = String(parsed.error.issues[0]?.path[0] ?? "");
    const say: Record<string, string> = {
      title: "Keep the title to 60 characters.",
      greeting: "Keep the greeting to 300 characters.",
      away_message: "Keep the away message to 300 characters.",
      color: "Pick a colour, or leave it to your brand kit's.",
      handoff_minutes: "The wait before email is a whole number of minutes, from 1 to 60.",
      max_ai_replies: "Claude's answers in one chat is a whole number from 1 to 50.",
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
