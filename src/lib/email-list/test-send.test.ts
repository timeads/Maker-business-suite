import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADDRESS_PLACEHOLDER,
  buildTestMessage,
  domainVerified,
  replyAddress,
  sendTest,
  type TestInput,
  type TestSettings,
} from "./test-send";

const ready: TestSettings = {
  sender_name: "Clay Corner",
  sender_email: "hello@claycorner.com",
  reply_to: "help@claycorner.com",
  mailing_address: "12 Kiln Lane\nPortland, OR 97201",
  domain: "claycorner.com",
  dkim_verified: true,
  return_path_verified: true,
};

const input = (over: Partial<TestInput> = {}): TestInput => ({
  html: '<html><body><p>Hi</p><a href="{{ unsubscribe_link }}">Leave</a></body></html>',
  subject: "Spring classes",
  previewText: "Book before Friday",
  workspaceName: "Clay Corner Studio",
  settings: ready,
  to: "me@example.com",
  site: "https://app.example.com",
  ...over,
});

describe("domainVerified", () => {
  it("needs the sender on the verified domain with both records seen", () => {
    expect(domainVerified(ready)).toBe(true);
    expect(domainVerified(null)).toBe(false);
    expect(domainVerified({ ...ready, dkim_verified: false })).toBe(false);
    expect(domainVerified({ ...ready, return_path_verified: false })).toBe(false);
    expect(domainVerified({ ...ready, sender_email: "hello@other.com" })).toBe(false);
  });

  it("sends replies to the reply-to, or the sender when it's blank", () => {
    expect(replyAddress(ready)).toBe("help@claycorner.com");
    expect(replyAddress({ ...ready, reply_to: "" })).toBe("hello@claycorner.com");
  });
});

describe("buildTestMessage", () => {
  it("is the campaign email, from their own sender, marked as a test", () => {
    const built = buildTestMessage(input(), "app@suite.example")!;
    expect(built.fromOurAddress).toBe(false);
    const m = built.message;
    expect(m.to).toBe("me@example.com");
    expect(m.subject).toBe("[Test] Spring classes");
    expect(m.from).toBe('"Clay Corner" <hello@claycorner.com>');
    expect(m.replyTo).toBe("help@claycorner.com");
    expect(m.stream).toBeUndefined(); // the Broadcast stream
    expect(m.trackOpens).toBe(false);
    expect(m.trackClicks).toBe(false);
    // The test unsubscribe link and one-click header, the footer with the address.
    expect(m.html).toContain("https://app.example.com/unsubscribe/test");
    expect(m.html).not.toContain("{{ unsubscribe_link }}");
    expect(m.html).toContain("12 Kiln Lane<br>Portland, OR 97201");
    expect(m.html).toContain("Book before Friday");
    expect(m.headers).toContainEqual({
      Name: "List-Unsubscribe",
      Value: "<https://app.example.com/api/list/unsubscribe/test>",
    });
    expect(m.text).toContain("Unsubscribe: https://app.example.com/unsubscribe/test");
  });

  it("leaves out Reply-To when it's the sender anyway", () => {
    const built = buildTestMessage(input({ settings: { ...ready, reply_to: "" } }))!;
    expect(built.message.replyTo).toBeUndefined();
  });

  it("before the domain is verified, comes from our address on the outbound stream", () => {
    const settings = { ...ready, dkim_verified: false, mailing_address: "" };
    const built = buildTestMessage(input({ settings }), "Maker Suite <app@suite.example>")!;
    expect(built.fromOurAddress).toBe(true);
    expect(built.message.from).toBe('"Clay Corner Studio" <app@suite.example>');
    expect(built.message.stream).toBe("outbound");
    expect(built.message.replyTo).toBe("help@claycorner.com");
    expect(built.message.html).toContain(ADDRESS_PLACEHOLDER.slice(0, 30));
  });

  it("works with no settings at all, and not without an address of ours", () => {
    const built = buildTestMessage(input({ settings: null }), "app@suite.example")!;
    expect(built.message.from).toBe('"Clay Corner Studio" <app@suite.example>');
    expect(built.message.replyTo).toBeUndefined();
    expect(buildTestMessage(input({ settings: null }), "")).toBeNull();
  });

  it("says why for class news", () => {
    const built = buildTestMessage(input({ classNews: true }))!;
    expect(built.message.html).toContain("booked on a class with Clay Corner");
  });
});

describe("sendTest", () => {
  beforeEach(() => {
    vi.stubEnv("POSTMARK_SERVER_TOKEN", "server-token");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends one email, only to the signed-in person", async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ ErrorCode: 0, MessageID: "m-1" }), { status: 200 }),
    );
    const result = await sendTest(input(), fetcher as never, "app@suite.example");
    expect(result).toEqual({ ok: true, words: "Test sent to me@example.com." });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body.To).toBe("me@example.com");
    expect(body.Subject).toBe("[Test] Spring classes");
    expect(body.MessageStream).toBe("broadcast");
  });

  it("says when it came from our address", async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ ErrorCode: 0, MessageID: "m-1" }), { status: 200 }),
    );
    const result = await sendTest(input({ settings: null }), fetcher as never, "app@suite.example");
    expect(result.ok).toBe(true);
    expect(result.words).toContain("comes from our address");
  });

  it("sends nothing without an address for the person", async () => {
    const fetcher = vi.fn();
    const result = await sendTest(input({ to: "" }), fetcher as never);
    expect(result.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("passes on a refusal in plain words", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ ErrorCode: 300, Message: "Invalid email" }), { status: 422 }),
    );
    const result = await sendTest(input(), fetcher as never);
    expect(result).toEqual({
      ok: false,
      words: "The test didn't go. The mail service said: Invalid email",
    });
  });
});
