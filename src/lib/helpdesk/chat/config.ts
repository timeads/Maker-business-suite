import { z } from "zod";
import { DEFAULT_HOURS } from "../auto-reply/config";

/**
 * Website chat (`configs`, module "helpdesk", key "chat"): a chat bubble on
 * the business's own site. Each chat is a conversation in the inbox
 * (`tickets.channel = 'chat'`).
 *
 * `ai` decides who answers first:
 *  - "off": the team answers; the shopper is told someone is coming.
 *  - "draft": Claude writes a suggested reply for the team; a person sends it.
 *  - "auto": Claude answers the shopper itself and hands over to a person when
 *    it can't help. This is the ONE place in the suite a model's words reach a
 *    customer without a person pressing send: an exception the owner approved
 *    (see CLAUDE.md), off by default, switched on only by an owner or admin,
 *    and limited to `max_ai_replies` a chat.
 *
 * Everything is off until an owner or admin switches chat on. Never a business
 * word in code: the title, greeting and away message are this setting's.
 */
export const CHAT_KEY = "chat";

export const CHAT_AI = ["off", "draft", "auto"] as const;
export type ChatAi = (typeof CHAT_AI)[number];

const words = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]*$/)
    .default("");

const hoursRuleSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    start_minute: z.number().int().min(0).max(1439),
    end_minute: z.number().int().min(1).max(1440),
  })
  .refine((rule) => rule.start_minute < rule.end_minute);

/** An address a page with the bubble may be on: scheme and host only. */
export const ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

export const chatConfigSchema = z.object({
  version: z.literal(1),
  on: z.boolean().default(false),
  ai: z.enum(CHAT_AI).default("draft"),
  title: words(60),
  greeting: words(300),
  /**
   * The name over Claude's answers in the bubble; empty: "Assistant". The
   * bubble always adds "automated" beside it, whatever the name.
   */
  assistant_name: words(40),
  /** Shown when nobody is in: the shopper leaves a message and is answered by email. */
  away_message: words(300),
  /** The bubble's colour; empty: the brand kit's. */
  color: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).default(""),
  position: z.enum(["right", "left"]).default("right"),
  /** When a person is around to answer, on the workspace's clocks. */
  hours: z
    .array(hoursRuleSchema)
    .max(21)
    .default(() => DEFAULT_HOURS),
  /** Inside hours: a chat waiting on a person this long moves to email. */
  handoff_minutes: z.number().int().min(1).max(60).default(3),
  /** Claude's answers in one chat before a person takes over. */
  max_ai_replies: z.number().int().min(1).max(50).default(12),
  /**
   * Claude may tell shoppers whether something is in stock and, if not,
   * roughly when more is expected, from the business's own orders on their
   * way (`stock.ts`). Off by default; switched on only by an owner or admin.
   */
  stock_answers: z.boolean().default(false),
  /** Days added to a delivery's expected day before telling a shopper (to check it in). */
  stock_buffer_days: z.number().int().min(0).max(30).default(2),
  /** Sites the bubble may run on (besides the shop's own addresses). */
  origins: z.array(z.string().trim().toLowerCase().regex(ORIGIN)).max(20).default([]),
});
export type ChatConfig = z.infer<typeof chatConfigSchema>;

export const DEFAULT_CHAT: ChatConfig = chatConfigSchema.parse({ version: 1 });

export function parseChatConfig(body: unknown): ChatConfig {
  const parsed = chatConfigSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_CHAT;
}

/** What the bubble shows when a setting is left empty. */
export const CHAT_FALLBACK_WORDS = {
  title: (business: string) => `Chat with ${business}`.slice(0, 60),
  greeting: "Hi! Ask us anything.",
  assistant_name: "Assistant",
  away_message: "We're not here right now. Leave a message and we'll reply by email.",
};

/**
 * Whether a new value changes who may answer shoppers by themselves. Only a
 * person may switch Claude's own answers on: the assistant's proposals that
 * do are refused (`lib/assistant/registry.ts`).
 */
export const chatAiTurnedOn = (next: ChatConfig, current: ChatConfig): boolean =>
  next.ai === "auto" && current.ai !== "auto";

/** Whether a new value lets Claude speak about stock to shoppers when it didn't before. */
export const chatStockTurnedOn = (next: ChatConfig, current: ChatConfig): boolean =>
  next.stock_answers && !current.stock_answers;
