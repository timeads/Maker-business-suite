import { describe, expect, it } from "vitest";
import { chatAiTurnedOn, DEFAULT_CHAT } from "./config";
import { chatSnippet, readChatForm, SECRET_PLACEHOLDER, signedChatSnippet } from "./form";

const form = (fields: Record<string, string>) => (name: string) => fields[name] ?? null;

describe("the website chat form", () => {
  it("reads a whole form into the setting", () => {
    const read = readChatForm(
      form({
        on: "1",
        ai: "auto",
        title: "Chat with us",
        greeting: "Hi!",
        away_message: "Back soon.",
        color: "#123456",
        position: "left",
        day_1_open: "1",
        day_1_start: "09:00",
        day_1_end: "23:59",
        handoff_minutes: "5",
        max_ai_replies: "8",
        origins: "https://www.example.com/\nhttps://www.example.com, https://shop.example.com",
      }),
    );
    expect(read).toEqual({
      ok: true,
      value: expect.objectContaining({
        on: true,
        ai: "auto",
        position: "left",
        hours: [{ weekday: 1, start_minute: 540, end_minute: 1440 }],
        handoff_minutes: 5,
        max_ai_replies: 8,
        origins: ["https://www.example.com", "https://shop.example.com"],
      }),
    });
  });

  it("says plainly what is wrong", () => {
    expect(readChatForm(form({ origins: "example.com" }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/isn't a site address/),
    });
    expect(readChatForm(form({ greeting: "<b>hi</b>" }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/plain words/),
    });
    expect(
      readChatForm(form({ day_2_open: "1", day_2_start: "17:00", day_2_end: "09:00" })),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Tuesday/) });
    expect(readChatForm(form({ handoff_minutes: "0" }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/minutes/),
    });
  });

  it("is off, with Claude only suggesting, until someone says otherwise", () => {
    expect(DEFAULT_CHAT.on).toBe(false);
    expect(DEFAULT_CHAT.ai).toBe("draft");
    expect(readChatForm(form({}))).toMatchObject({ ok: true, value: { on: false, ai: "draft" } });
  });

  it("knows when Claude's own answers are being switched on", () => {
    expect(chatAiTurnedOn({ ...DEFAULT_CHAT, ai: "auto" }, DEFAULT_CHAT)).toBe(true);
    expect(chatAiTurnedOn({ ...DEFAULT_CHAT, ai: "auto" }, { ...DEFAULT_CHAT, ai: "auto" })).toBe(
      false,
    );
    expect(chatAiTurnedOn({ ...DEFAULT_CHAT, ai: "off" }, { ...DEFAULT_CHAT, ai: "auto" })).toBe(
      false,
    );
  });

  it("builds the line to paste", () => {
    expect(chatSnippet("https://app.example.com/", "my-shop")).toBe(
      '<script src="https://app.example.com/chat-widget.js" data-workspace="my-shop" defer></script>',
    );
  });

  it("builds the theme snippet that vouches for a signed-in customer", () => {
    const secret = "ab".repeat(32);
    const snippet = signedChatSnippet("https://app.example.com/", "my-shop", secret);
    expect(snippet).toContain(`{%- assign mbs_chat_secret = '${secret}' -%}`);
    // Signs the lowercased email and the time, as identity.ts checks it.
    expect(snippet).toContain("{{ customer.email | downcase }}|{{ mbs_chat_ts }}");
    expect(snippet).toContain("{{ mbs_chat_msg | hmac_sha256: mbs_chat_secret }}");
    expect(snippet).toContain(
      '<script src="https://app.example.com/chat-widget.js" data-workspace="my-shop"{% if customer %}',
    );
    expect(snippet).toContain('data-email="{{ customer.email | escape }}"');
    expect(snippet).toMatch(/defer><\/script>$/);
  });

  it("never puts anything but a real secret into the snippet", () => {
    for (const bad of [null, "", "x", "AB".repeat(32), "' -%}{{ 1 }}{%- '"]) {
      const snippet = signedChatSnippet("https://app.example.com", "my-shop", bad);
      expect(snippet).toContain(`'${SECRET_PLACEHOLDER}'`);
      expect(snippet).not.toContain("{{ 1 }}");
    }
  });
});
