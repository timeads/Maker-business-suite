import { describe, expect, it } from "vitest";
import { DEFAULT_CHAT, chatAiTurnedOn, parseChatConfig, type ChatConfig } from "./config";
import { afterShopperWrites, chatOpen, sweepChat, transcriptText, visitorHere } from "./rules";

const config = (over: Partial<ChatConfig> = {}): ChatConfig => ({ ...DEFAULT_CHAT, ...over });
const NOW = Date.parse("2026-12-02T15:00:00Z"); // a Wednesday, 10am in New York
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("the chat setting", () => {
  it("is off, with Claude drafting, until an owner or admin changes it", () => {
    const parsed = parseChatConfig(null);
    expect(parsed.on).toBe(false);
    expect(parsed.ai).toBe("draft");
    expect(parseChatConfig({ version: 1, greeting: "<b>hi</b>" })).toEqual(DEFAULT_CHAT);
    expect(parseChatConfig({ version: 1, origins: ["https://Shop.example.com"] }).origins).toEqual([
      "https://shop.example.com",
    ]);
  });

  it("knows when Claude's own answers are being switched on", () => {
    expect(chatAiTurnedOn(config({ ai: "auto" }), config({ ai: "draft" }))).toBe(true);
    expect(chatAiTurnedOn(config({ ai: "auto" }), config({ ai: "auto" }))).toBe(false);
    expect(chatAiTurnedOn(config({ ai: "off" }), config({ ai: "auto" }))).toBe(false);
  });

  it("is open in its hours, on the workspace's clocks", () => {
    expect(chatOpen(config(), NOW, "America/New_York")).toBe(true);
    expect(chatOpen(config(), Date.parse("2026-12-06T15:00:00Z"), "America/New_York")).toBe(false);
  });
});

describe("after the shopper writes", () => {
  const facts = { state: "ai" as const, config: config(), aiReady: true, aiReplies: 0 };

  it("lets Claude answer only in auto, and only up to the limit", () => {
    expect(afterShopperWrites({ ...facts, config: config({ ai: "auto" }) })).toEqual({
      kind: "ai_answer",
    });
    expect(
      afterShopperWrites({
        ...facts,
        config: config({ ai: "auto", max_ai_replies: 2 }),
        aiReplies: 2,
      }),
    ).toMatchObject({ kind: "person" });
    expect(afterShopperWrites(facts)).toEqual({ kind: "ai_draft" });
    expect(afterShopperWrites({ ...facts, config: config({ ai: "off" }) })).toMatchObject({
      kind: "person",
    });
    expect(afterShopperWrites({ ...facts, aiReady: false })).toMatchObject({ kind: "person" });
  });

  it("leaves a chat a person is answering, or one that's over", () => {
    for (const state of ["agent", "email", "ended"] as const) {
      expect(afterShopperWrites({ ...facts, state, config: config({ ai: "auto" }) })).toEqual({
        kind: "none",
      });
    }
    expect(
      afterShopperWrites({ ...facts, state: "waiting", config: config({ ai: "auto" }) }),
    ).toEqual({ kind: "none" });
  });
});

describe("tidying up chats", () => {
  const chat = (over: Partial<Parameters<typeof sweepChat>[0]>) => ({
    state: "waiting" as const,
    visitorSeenAt: ago(10_000),
    waitingSince: ago(60_000),
    lastWord: "shopper" as const,
    ...over,
  });

  it("moves a shopper waiting too long, or gone, to email", () => {
    expect(sweepChat(chat({}), config(), NOW)).toEqual({ kind: "none" });
    expect(sweepChat(chat({ waitingSince: ago(4 * 60_000) }), config(), NOW)).toMatchObject({
      kind: "to_email",
      why: "Nobody replied within 3 minutes",
    });
    expect(sweepChat(chat({ visitorSeenAt: ago(3 * 60_000) }), config(), NOW)).toMatchObject({
      kind: "to_email",
    });
  });

  it("ends a quiet chat, closing one Claude answered, and never drops a question", () => {
    const quiet = ago(31 * 60_000);
    expect(
      sweepChat(chat({ state: "ai", visitorSeenAt: quiet, lastWord: "ai" }), config(), NOW),
    ).toEqual({
      kind: "end",
      close: true,
    });
    expect(
      sweepChat(chat({ state: "agent", visitorSeenAt: quiet, lastWord: "team" }), config(), NOW),
    ).toEqual({ kind: "end", close: false });
    expect(
      sweepChat(chat({ state: "ai", visitorSeenAt: quiet, lastWord: "shopper" }), config(), NOW),
    ).toMatchObject({ kind: "to_email" });
    expect(sweepChat(chat({ state: "ai", lastWord: "shopper" }), config(), NOW)).toEqual({
      kind: "none",
    });
  });

  it("knows whether the shopper is still on the page", () => {
    expect(visitorHere(ago(30_000), NOW)).toBe(true);
    expect(visitorHere(ago(120_000), NOW)).toBe(false);
    expect(visitorHere(null, NOW)).toBe(false);
  });
});

describe("the transcript", () => {
  it("names who said what, in the workspace's time, without team notes", () => {
    const text = transcriptText(
      [
        { from: "shopper", name: "Sam", text: "Hi", at: "2026-12-02T15:00:00Z" },
        { from: "ai", name: null, text: "Hello!", at: "2026-12-02T15:01:00Z" },
        { from: "note", name: null, text: "secret", at: "2026-12-02T15:01:00Z" },
        { from: "team", name: "Jo", text: "Here now", at: "2026-12-02T15:02:00Z" },
      ],
      { business: "Studio", shopperName: "Sam", timeZone: "America/New_York" },
    );
    expect(text).toBe(
      "Sam · 10:00 AM\nHi\n\nStudio (AI assistant) · 10:01 AM\nHello!\n\nJo (Studio) · 10:02 AM\nHere now",
    );
  });
});
