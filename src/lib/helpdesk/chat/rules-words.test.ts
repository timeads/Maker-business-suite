import { describe, expect, it } from "vitest";
import { transcriptEmail } from "./worker";

describe("the email a chat moves to", () => {
  it("greets the shopper and says why", () => {
    const left = transcriptEmail(
      { business: "Studio", name: "Sam Doe", why: "The shopper left with a question unanswered" },
      "Sam · 9:00 AM\nHi",
    );
    expect(left).toMatch(/^Hi Sam,/);
    expect(left).toMatch(/Reply to this email/);
    expect(left.endsWith("Studio")).toBe(true);
    const late = transcriptEmail(
      { business: "Studio", name: null, why: "Nobody replied within 3 minutes" },
      "x",
    );
    expect(late).toMatch(/^Hi,/);
    expect(late).toMatch(/couldn't get to you/);
  });
});
