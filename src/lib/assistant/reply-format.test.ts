import { describe, expect, it } from "vitest";
import { readInline, readReply } from "./reply-format";
import { toolsFor } from "./tools";

describe("reading the assistant's replies", () => {
  it("reads bold, italics and code within a line, and leaves the rest as words", () => {
    expect(readInline("You need **$2.10** of *extra* sales, not `x`.")).toEqual([
      { text: "You need " },
      { text: "$2.10", bold: true },
      { text: " of " },
      { text: "extra", italic: true },
      { text: " sales, not " },
      { text: "x", code: true },
      { text: "." },
    ]);
    expect(readInline("2 * 3 = 6 and a_b_c")).toEqual([{ text: "2 * 3 = 6 and a_b_c" }]);
    expect(readInline("<b>hi</b>")).toEqual([{ text: "<b>hi</b>" }]);
  });

  it("makes headings, paragraphs, lists and tables", () => {
    const blocks = readReply(
      [
        "I pulled this year's numbers.",
        "",
        "**This year's revenue: about $464k**",
        "",
        "| Line | Revenue | Share |",
        "|---|---|---|",
        "| Products | about $425k | about 92% |",
        "| – Mini-tuft (297 seats) | $21,480 | |",
        "",
        "## What Derek would change",
        "- **Revenue:** about the same.",
        "- **Expenses:** his pay.",
        "",
        "I need three things:",
        "1. Derek's pay",
        "2. How many classes",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "heading",
      "table",
      "heading",
      "list",
      "paragraph",
      "list",
    ]);
    const table = blocks[2];
    if (table.kind !== "table") throw new Error("not a table");
    expect(table.numeric).toEqual([false, true, true]);
    expect(table.rows.map((r) => r.sub)).toEqual([false, true]);
    expect(table.rows[1].cells[0]).toEqual([{ text: "Mini-tuft (297 seats)" }]);
    const numbered = blocks[6];
    expect(numbered).toMatchObject({ kind: "list", ordered: true, start: 1 });
  });

  it("links help articles and pages inside the app, and nothing else", () => {
    expect(readInline("See [Cancel a booking and refund it](/help/booking-refund).")).toEqual([
      { text: "See " },
      { text: "Cancel a booking and refund it", href: "/help/booking-refund" },
      { text: "." },
    ]);
    expect(readInline("[**Bookings**](/w/rugs/bookings/setup#what)")).toEqual([
      { text: "Bookings", bold: true, href: "/w/rugs/bookings/setup#what" },
    ]);
    // Another site, another scheme or a protocol-relative address stays as plain words.
    for (const href of ["https://example.com", "//example.com/x", "javascript:void"]) {
      expect(readInline(`[here](${href})`)).toEqual([{ text: "here" }]);
    }
  });

  it("keeps a table-looking line without its rule as words", () => {
    expect(readReply("| just | a line |").map((b) => b.kind)).toEqual(["paragraph"]);
  });
});

describe("the business figures tools", () => {
  const names = (ctx: Parameters<typeof toolsFor>[0]) => toolsFor(ctx).map((t) => t.name);
  it("offers revenue by line with Money, and the classes' budget only to owners and admins who see costs", () => {
    const all = () => true;
    expect(names({ manager: false, can: all, onPlan: all })).toContain("revenue_by_line");
    expect(names({ manager: false, can: all, onPlan: all })).not.toContain("bookings_budget");
    expect(names({ manager: true, can: all, onPlan: all })).not.toContain("bookings_budget");
    expect(names({ manager: true, can: all, onPlan: all, seesCosts: true })).toContain(
      "bookings_budget",
    );
    expect(
      names({ manager: true, can: (m) => m !== "bookings", onPlan: all, seesCosts: true }),
    ).not.toContain("bookings_budget");
  });
});
