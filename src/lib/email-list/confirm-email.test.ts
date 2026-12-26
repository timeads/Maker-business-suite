import { describe, expect, it } from "vitest";
import { confirmEmail, ownDomainReady, type ConfirmSender } from "./confirm-email";

const LINK = "https://suite.example/subscribe/confirm/c.abc";
const verified: ConfirmSender = {
  sender_name: "Tiernan Alexander",
  sender_email: "hello@tiernanalexander.com",
  reply_to: "",
  domain: "tiernanalexander.com",
  dkim_verified: true,
  return_path_verified: true,
};

describe("confirmEmail", () => {
  it("comes from the workspace's own address once its domain is verified", () => {
    const message = confirmEmail({
      workspaceName: "Tiernan",
      sender: verified,
      to: "sam@example.com",
      link: LINK,
    })!;
    expect(message.from).toBe('"Tiernan Alexander" <hello@tiernanalexander.com>');
    expect(message.replyTo).toBeUndefined();
    expect(message.stream).toBe("outbound");
    expect(message.to).toBe("sam@example.com");
    expect(message.trackOpens).toBe(false);
    expect(message.trackClicks).toBe(false);
    expect(message.subject).toBe("Please confirm: news from Tiernan");
    expect(message.text.startsWith("Hi,")).toBe(true);
    expect(message.text).toContain("Tap to confirm you'd like news from Tiernan:");
    expect(message.text).toContain(LINK);
    expect(message.text).toContain("If you didn't ask, ignore this and you won't hear from us.");
    expect(message.html).toContain(`href="${LINK}"`);
  });

  it("sends replies to the workspace's reply-to when it has one", () => {
    const message = confirmEmail({
      workspaceName: "Tiernan",
      sender: { ...verified, reply_to: "hello@tiernanalexander.com" },
      to: "sam@example.com",
      link: LINK,
    })!;
    expect(message.replyTo).toBe("hello@tiernanalexander.com");
  });

  it("has nothing to send without the workspace's own verified domain: never our address", () => {
    for (const sender of [
      null,
      { ...verified, dkim_verified: false },
      { ...verified, return_path_verified: false },
      { ...verified, sender_email: "hello@gmail.com" },
    ]) {
      expect(confirmEmail({ workspaceName: "T", sender, to: "a@b.co", link: LINK })).toBeNull();
    }
  });

  it("keeps the workspace's name out of the HTML as markup", () => {
    const message = confirmEmail({
      workspaceName: "Clay & <Co>",
      sender: { ...verified, sender_name: "" },
      to: "a@b.co",
      link: LINK,
    })!;
    expect(message.html).toContain("Clay &amp; &lt;Co&gt;");
    expect(message.html).not.toContain("<Co>");
    expect(message.from).toBe('"Clay & Co" <hello@tiernanalexander.com>');
  });
});

describe("the sender check", () => {
  it("needs both records and the sender on the domain", () => {
    expect(ownDomainReady(verified)).toBe(true);
    expect(ownDomainReady({ ...verified, domain: "" })).toBe(false);
    expect(ownDomainReady({ ...verified, sender_email: "a@sub.tiernanalexander.com" })).toBe(false);
    expect(ownDomainReady(null)).toBe(false);
  });
});
