import { describe, expect, it } from "vitest";
import { confirmEmail, fallbackAddress, ownDomainReady, type ConfirmSender } from "./confirm-email";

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
      name: "Sam Potter",
      link: LINK,
      emailFrom: "Maker Business Suite <hello@suite.example>",
    })!;
    expect(message.from).toBe('"Tiernan Alexander" <hello@tiernanalexander.com>');
    expect(message.replyTo).toBeUndefined();
    expect(message.stream).toBe("outbound");
    expect(message.to).toBe("sam@example.com");
    expect(message.trackOpens).toBe(false);
    expect(message.trackClicks).toBe(false);
    expect(message.subject).toBe("Please confirm: news from Tiernan");
    expect(message.text).toContain("Hi Sam,");
    expect(message.text).toContain("Tap to confirm you'd like news from Tiernan:");
    expect(message.text).toContain(LINK);
    expect(message.text).toContain("If you didn't ask, ignore this and you won't hear from us.");
    expect(message.html).toContain(`href="${LINK}"`);
  });

  it("falls back to our address with the workspace's name, replies going to the workspace", () => {
    for (const sender of [
      { ...verified, dkim_verified: false },
      { ...verified, return_path_verified: false },
      { ...verified, sender_email: "hello@gmail.com" },
    ]) {
      const message = confirmEmail({
        workspaceName: "Tiernan",
        sender,
        to: "sam@example.com",
        link: LINK,
        emailFrom: "Maker Business Suite <hello@suite.example>",
      })!;
      expect(message.from).toBe('"Tiernan" <hello@suite.example>');
      expect(message.replyTo).toBe(sender.sender_email);
      expect(message.stream).toBe("outbound");
    }
    const replyTo = confirmEmail({
      workspaceName: "Tiernan",
      sender: { ...verified, dkim_verified: false, reply_to: "studio@tiernanalexander.com" },
      to: "sam@example.com",
      link: LINK,
      emailFrom: "hello@suite.example",
    })!;
    expect(replyTo.replyTo).toBe("studio@tiernanalexander.com");
    const none = confirmEmail({
      workspaceName: "Tiernan",
      sender: null,
      to: "sam@example.com",
      link: LINK,
      emailFrom: "hello@suite.example",
    })!;
    expect(none.from).toBe('"Tiernan" <hello@suite.example>');
    expect(none.replyTo).toBeUndefined();
    expect(none.text.startsWith("Hi,")).toBe(true);
  });

  it("has nothing to send from without EMAIL_FROM or a verified domain", () => {
    expect(
      confirmEmail({ workspaceName: "T", sender: null, to: "a@b.co", link: LINK, emailFrom: "" }),
    ).toBeNull();
  });

  it("keeps the workspace's name out of the HTML as markup", () => {
    const message = confirmEmail({
      workspaceName: "Clay & <Co>",
      sender: null,
      to: "a@b.co",
      link: LINK,
      emailFrom: "hello@suite.example",
    })!;
    expect(message.html).toContain("Clay &amp; &lt;Co&gt;");
    expect(message.html).not.toContain("<Co>");
    expect(message.from).toBe('"Clay & Co" <hello@suite.example>');
  });
});

describe("the sender checks", () => {
  it("reads EMAIL_FROM either way it's written", () => {
    expect(fallbackAddress("Suite <hi@suite.example>")).toBe("hi@suite.example");
    expect(fallbackAddress("hi@suite.example")).toBe("hi@suite.example");
    expect(fallbackAddress("not an address")).toBeNull();
    expect(fallbackAddress(undefined)).toBeNull();
  });
  it("needs both records and the sender on the domain", () => {
    expect(ownDomainReady(verified)).toBe(true);
    expect(ownDomainReady({ ...verified, domain: "" })).toBe(false);
    expect(ownDomainReady({ ...verified, sender_email: "a@sub.tiernanalexander.com" })).toBe(false);
    expect(ownDomainReady(null)).toBe(false);
  });
});
