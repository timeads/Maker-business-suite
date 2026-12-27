import { describe, expect, it } from "vitest";
import { HELP_GROUPS, HELP_TOPICS } from "../help/topics";
import { HELP_TOOLS, helpTopicsFor, searchHelp } from "./help-tools";
import { systemFor } from "./run";
import { runTool, toolsFor, type ToolContext } from "./tools";

/** The help tools never touch the database: any call to it is a mistake. */
const untouchable = new Proxy(
  {},
  {
    get: () => {
      throw new Error("the help tools must not read the database");
    },
  },
);

const ctx = (has: string[] | "all", manager = false): ToolContext => ({
  supabase: untouchable as never,
  tenant: { id: "t1", timezone: "America/New_York", currency: "USD", slug: "rugs" },
  can: (module) => has === "all" || has.includes(module),
  onPlan: () => true,
  manager,
});

const search = async (query: string, c: ToolContext) =>
  JSON.parse((await runTool("search_help", { query }, c)).content) as {
    articles: { slug: string; title: string; summary: string; link: string }[];
    note?: string;
  };

describe("who is offered the help tools", () => {
  it("offers both to every member, whatever tools they have", () => {
    for (const c of [ctx([]), ctx(["helpdesk"]), ctx("all", true)]) {
      const names = toolsFor(c).map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(["search_help", "read_help"]));
    }
    expect(toolsFor({ manager: false }).map((tool) => tool.name)).toContain("search_help");
  });

  it("sends the model only a tool's name, words and a closed schema", () => {
    for (const tool of HELP_TOOLS) {
      expect(Object.keys(tool).sort()).toEqual(["description", "input_schema", "name"]);
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });
});

describe("the help articles themselves", () => {
  it("every article has a unique slug and belongs to a known group", () => {
    const slugs = HELP_TOPICS.map((topic) => topic.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const groups = new Set<string>(HELP_GROUPS.map((group) => group.key));
    for (const topic of HELP_TOPICS) expect(groups.has(topic.group), topic.slug).toBe(true);
  });

  it("every group has at least one article", () => {
    for (const group of HELP_GROUPS) {
      expect(
        HELP_TOPICS.some((topic) => topic.group === group.key),
        group.key,
      ).toBe(true);
    }
  });

  it("an article that says “see …” names an article that exists", () => {
    const titles = new Set(HELP_TOPICS.map((topic) => topic.title.toLowerCase()));
    for (const topic of HELP_TOPICS) {
      const text = [topic.intro ?? "", ...(topic.steps ?? []), ...(topic.notes ?? [])].join(" ");
      for (const match of text.matchAll(/(?:^|[(.:;,]\s*)see “([^”]+)”/gi)) {
        expect(titles.has(match[1].toLowerCase()), `${topic.slug} → “${match[1]}”`).toBe(true);
      }
    }
  });
});

describe("search_help", () => {
  it("finds the refund article for a refund question", async () => {
    const found = await search("how do I refund a customer's booking?", ctx("all"));
    expect(found.articles.length).toBeGreaterThan(0);
    expect(found.articles.length).toBeLessThanOrEqual(6);
    expect(found.articles.map((a) => a.slug)).toContain("booking-refund");
    expect(found.articles[0].link).toBe(`/help/${found.articles[0].slug}`);
  });

  it("knows a class is a workshop, and a newsletter is the email list", () => {
    const all = helpTopicsFor({ can: () => true });
    expect(searchHelp("cancel a whole class", all)[0].group).toBe("bookings");
    expect(searchHelp("newsletter", all).some((topic) => topic.slug === "email-list")).toBe(true);
    expect(searchHelp("publish my website", all)[0].group).toBe("website");
  });

  it("says plainly when nothing matches, so nothing is invented", async () => {
    const found = await search("zzzz qqqq", ctx("all"));
    expect(found.articles).toEqual([]);
    expect(found.note).toMatch(/don't invent/);
    expect((await search("how do I", ctx("all"))).articles).toEqual([]);
  });

  it("leaves out articles about tools the person can't open", async () => {
    const deskOnly = await search("refund booking cancel class date", ctx(["helpdesk"]));
    expect(deskOnly.articles.every((a) => !a.slug.startsWith("booking"))).toBe(true);
    const visible = helpTopicsFor({ can: (m) => m === "helpdesk" });
    expect(visible.some((topic) => topic.group === "helpdesk")).toBe(true);
    expect(visible.some((topic) => topic.group === "bookings")).toBe(false);
    expect(visible.some((topic) => topic.group === "money")).toBe(false);
    // Articles about the suite itself are for everyone.
    expect(visible.some((topic) => topic.slug === "assistant")).toBe(true);
  });
});

describe("read_help", () => {
  it("returns one article in full with its link", async () => {
    const out = await runTool("read_help", { slug: "booking-refund" }, ctx("all"));
    expect(out.isError).toBeUndefined();
    const body = JSON.parse(out.content) as {
      title: string;
      section: string;
      link: string;
      steps: string[];
    };
    expect(body).toMatchObject({ section: "Bookings", link: "/help/booking-refund" });
    expect(body.steps.length).toBeGreaterThan(0);
  });

  it("refuses an unknown slug, and one about a tool the person can't open", async () => {
    const unknown = await runTool("read_help", { slug: "nope" }, ctx("all"));
    expect(unknown).toMatchObject({ isError: true });
    expect(unknown.content).toMatch(/search_help/);
    const hidden = await runTool("read_help", { slug: "booking-refund" }, ctx(["helpdesk"]));
    expect(hidden).toMatchObject({ isError: true });
  });
});

describe("the assistant's instructions", () => {
  it("looks answers up in the help articles and links them, without inventing steps", () => {
    const system = systemFor({ manager: false }, "Rugs");
    expect(system).toMatch(/search_help/);
    expect(system).toMatch(/read_help/);
    expect(system).toMatch(/\/help\//);
    expect(system).toMatch(/rather than inventing steps/);
  });

  it("still never changes anything itself, and explains how the person does it", () => {
    const system = systemFor({ manager: true }, "Rugs");
    expect(system).toMatch(/You can never change anything directly/);
    expect(system).toMatch(/sending email/);
    expect(system).toMatch(/refunds/);
    expect(system).toMatch(/explain it in a few steps/);
  });

  it("knows about the website tool and the email list", () => {
    const system = systemFor({ manager: false }, "Rugs");
    expect(system).toMatch(/website tool/);
    expect(system).toMatch(/email list/);
  });
});
