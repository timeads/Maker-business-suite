import { describe, expect, it } from "vitest";
import { customerInviteMessage } from "./email";

describe("customerInviteMessage", () => {
  it("says the plan, that it's free, and to use the invited address", () => {
    const { to, subject, text } = customerInviteMessage({
      to: "maker@example.com",
      planName: "Starter",
      endsOn: null,
      link: "https://suite.test/login",
    });
    expect(to).toBe("maker@example.com");
    expect(subject).toBe("You're invited to Maker Business Suite");
    expect(text).toContain("on the Starter plan at no cost. No card needed.");
    expect(text).toContain("with this email address (maker@example.com)");
    expect(text).toContain("\nhttps://suite.test/login\n");
  });

  it("puts the sender's words first and the end date in, when there are any", () => {
    const { text } = customerInviteMessage({
      to: "maker@example.com",
      planName: "Growth",
      endsOn: "Jun 30, 2027",
      link: "https://suite.test/login",
      message: "  Hi! Here it is.  ",
    });
    expect(text.startsWith("Hi! Here it is.\n\n")).toBe(true);
    expect(text).toContain("on the Growth plan at no cost until Jun 30, 2027.");
  });
});
