import { isOpenAt } from "../auto-reply/rules";
import type { ChatConfig } from "./config";

/**
 * When chat answers, waits, moves to email or ends. Pure: the worker and the
 * public routes hand in the facts, these decide.
 *
 * A chat is in one state:
 *  - ai: Claude may answer (or draft) the next message;
 *  - waiting: the shopper wants a person; nobody has answered yet;
 *  - agent: a person is answering;
 *  - email: moved to email (the transcript went; replies come back by email);
 *  - ended: the shopper left and nothing was left unanswered.
 */
export const CHAT_STATES = ["ai", "waiting", "agent", "email", "ended"] as const;
export type ChatState = (typeof CHAT_STATES)[number];

/** The shopper's page asks every few seconds; this long without a word and they've gone. */
export const VISITOR_HERE_MS = 90_000;
/** A chat nobody touched for this long is over. */
export const CHAT_IDLE_MS = 30 * 60_000;
/** After this long away, a shopper waiting on a person is answered by email instead. */
export const VISITOR_GONE_MS = 2 * 60_000;

export const visitorHere = (seenAt: string | null, now: number): boolean =>
  seenAt !== null && now - Date.parse(seenAt) < VISITOR_HERE_MS;

export const chatOpen = (config: ChatConfig, now: number, timeZone: string): boolean =>
  isOpenAt(config.hours, now, timeZone);

export type NextStep =
  /** Claude answers the shopper itself ("auto"). */
  | { kind: "ai_answer" }
  /** Claude drafts a reply for the team; the shopper waits for a person. */
  | { kind: "ai_draft" }
  /** Nothing from Claude; a person is needed. */
  | { kind: "person"; why: string }
  /** Leave it: a person is already answering, or it's over. */
  | { kind: "none" };

/** What happens after the shopper writes. */
export function afterShopperWrites(facts: {
  state: ChatState;
  config: ChatConfig;
  aiReady: boolean;
  aiReplies: number;
}): NextStep {
  const { state, config } = facts;
  if (state === "agent" || state === "email" || state === "ended") return { kind: "none" };
  if (config.ai === "off" || !facts.aiReady) {
    return { kind: "person", why: "The shopper is waiting for a reply" };
  }
  if (config.ai === "draft") return { kind: "ai_draft" };
  if (state === "waiting") return { kind: "none" };
  if (facts.aiReplies >= config.max_ai_replies) {
    return { kind: "person", why: "Claude has answered as many times as it may in one chat" };
  }
  return { kind: "ai_answer" };
}

export type SweepStep =
  { kind: "to_email"; why: string } | { kind: "end"; close: boolean } | { kind: "none" };

/**
 * Every minute or so, for each chat still going: a shopper waiting on a
 * person too long (or gone) is answered by email; a chat left quiet ends,
 * and one whose last word was the shopper's goes to email rather than being
 * dropped.
 */
export function sweepChat(
  chat: {
    state: ChatState;
    visitorSeenAt: string | null;
    waitingSince: string | null;
    lastWord: "shopper" | "ai" | "team" | null;
  },
  config: ChatConfig,
  now: number,
): SweepStep {
  const seen = chat.visitorSeenAt ? Date.parse(chat.visitorSeenAt) : 0;
  const gone = now - seen > VISITOR_GONE_MS;
  if (chat.state === "waiting") {
    const waited = chat.waitingSince ? now - Date.parse(chat.waitingSince) : 0;
    if (gone) return { kind: "to_email", why: "The shopper left before anyone replied" };
    if (waited > config.handoff_minutes * 60_000) {
      return {
        kind: "to_email",
        why: `Nobody replied within ${config.handoff_minutes} ${config.handoff_minutes === 1 ? "minute" : "minutes"}`,
      };
    }
    return { kind: "none" };
  }
  if ((chat.state === "ai" || chat.state === "agent") && now - seen > CHAT_IDLE_MS) {
    if (chat.lastWord === "shopper") {
      return { kind: "to_email", why: "The shopper left with a question unanswered" };
    }
    return { kind: "end", close: chat.lastWord === "ai" };
  }
  return { kind: "none" };
}

/** Plain transcript lines for the email a chat moves to. */
export function transcriptText(
  lines: {
    from: "shopper" | "ai" | "team" | "note";
    name: string | null;
    text: string;
    at: string;
  }[],
  options: { business: string; shopperName: string | null; timeZone: string },
): string {
  const time = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: options.timeZone,
    }).format(new Date(iso));
  return lines
    .filter((line) => line.from !== "note")
    .map((line) => {
      const who =
        line.from === "shopper"
          ? options.shopperName || "You"
          : line.from === "ai"
            ? `${options.business} (AI assistant)`
            : `${line.name || options.business} (${options.business})`;
      return `${who} · ${time(line.at)}\n${line.text}`;
    })
    .join("\n\n");
}
