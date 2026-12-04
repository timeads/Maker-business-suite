import { describe, expect, it } from "vitest";
import { assistantSuggestions } from "./suggestions";

describe("assistantSuggestions", () => {
  it("takes one question per tool first", () => {
    expect(
      assistantSuggestions(["dashboard", "helpdesk", "bookings", "shipping", "social"]),
    ).toEqual([
      "What were my best sellers last month?",
      "Are any open conversations about a late order?",
      "Send class reminders two days ahead instead of one",
      "Ask for a signature on orders over $250",
    ]);
  });

  it("never offers a question about a tool the person can't open", () => {
    const asked = assistantSuggestions(["helpdesk"]);
    expect(asked).toEqual([
      "Are any open conversations about a late order?",
      "Make my brand voice a little warmer",
      "Add a saved reply for custom order lead times",
    ]);
    expect(asked.join(" ")).not.toMatch(/sales|best sellers|expenses|class|signature/);
  });

  it("still has something to offer with no tools", () => {
    expect(assistantSuggestions([])).toEqual(["Make my brand voice a little warmer"]);
  });

  it("fills up to four from a tool's further questions", () => {
    expect(assistantSuggestions(["dashboard"])).toEqual([
      "What were my best sellers last month?",
      "Make my brand voice a little warmer",
      "Which expenses are still waiting to be sorted?",
      "How did sales this month compare with last month?",
    ]);
  });
});
