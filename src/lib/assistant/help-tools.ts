import type Anthropic from "@anthropic-ai/sdk";
import { HELP_GROUPS, HELP_TOPICS, type HelpTopic } from "../help/topics";
import type { ModuleKey } from "../modules";
import type { ToolContext, ToolOutcome } from "./tools";

/**
 * The help articles (`lib/help/topics.ts`), for "how do I…" questions. Read
 * only and offered to every member: the articles are public at /help anyway.
 * A group that belongs to one of the suite's tools is left out for someone
 * who can't open that tool, so the answer is about tools they have.
 */

export const HELP_TOOLS: Anthropic.Tool[] = [
  {
    name: "search_help",
    description:
      "Searches the app's help articles, which say what to press and what happens. Use it first for any “how do I”, “where is”, “why didn't” or “what happens when” question about using the app. Returns up to 6 articles (slug, title, one-line summary, link), best match first. Then read the best one with read_help before answering.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "A few plain words for what the person wants to do, e.g. “refund a booking”.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "read_help",
    description:
      "Returns one help article in full (intro, steps and notes) with its link, by the slug search_help gave. Answer from what it says; never add steps it doesn't have.",
    input_schema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "The article's slug, from search_help." },
      },
      required: ["slug"],
      additionalProperties: false,
    },
  },
];

const HELP_TOOL_NAMES = new Set(HELP_TOOLS.map((tool) => tool.name));

/** The suite tool each help group is about; groups without one are for everyone. */
const GROUP_MODULE = new Map<string, ModuleKey | undefined>(
  HELP_GROUPS.map((group) => [group.key, "module" in group ? group.module : undefined]),
);

/** The articles this person's assistant may read: none about a tool they can't open. */
export function helpTopicsFor(ctx: Pick<ToolContext, "can">): HelpTopic[] {
  return HELP_TOPICS.filter((topic) => {
    const tool = GROUP_MODULE.get(topic.group);
    return !tool || ctx.can(tool);
  });
}

const STOP = new Set(
  "a an and are as at be by can could do does doing for from get got how i if in into is it its me my of on or so that the their them then there this to up was we what when where which who why will with you your our happen happens".split(
    " ",
  ),
);

/** A few words makers use for the same thing the articles call something else. */
const ALSO = new Map<string, string[]>([
  ["class", ["workshop", "session", "date"]],
  ["workshop", ["class"]],
  ["newsletter", ["email", "list", "campaign"]],
  ["subscriber", ["list"]],
  ["site", ["website"]],
  ["webpage", ["website", "page"]],
  ["attendee", ["roster", "coming"]],
  ["ticket", ["seat", "booking"]],
  ["reschedule", ["move", "date"]],
]);

/** Close enough for matching: “booked”, “booking” and “books” all read as “book”. */
function stem(word: string): string {
  let out = word.length > 5 ? word.replace(/(ing|ed)$/, "") : word;
  if (out.length > 3) out = out.replace(/([^s])s$/, "$1");
  if (out.length > 3) out = out.replace(/e$/, "");
  return out;
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9$]+/)
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map(stem);
}

/** Articles ranked by how many of the query's words they hold: title first, then summary, then the rest. */
export function searchHelp(query: string, topics: HelpTopic[]): HelpTopic[] {
  const asked = new Set<string>();
  for (const word of words(query)) {
    asked.add(word);
    for (const other of ALSO.get(word) ?? []) asked.add(stem(other));
  }
  if (asked.size === 0) return [];
  const scored = topics.map((topic) => {
    const title = new Set(words(topic.title));
    const summary = new Set(words(topic.summary));
    const body = new Set(
      words([topic.intro ?? "", ...(topic.steps ?? []), ...(topic.notes ?? [])].join(" ")),
    );
    let score = 0;
    for (const word of asked) {
      if (title.has(word)) score += 5;
      if (summary.has(word)) score += 3;
      if (body.has(word)) score += 1;
    }
    return { topic, score };
  });
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((entry) => entry.topic);
}

const link = (slug: string) => `/help/${slug}`;
const json = (value: unknown) => JSON.stringify(value);

/** Runs one of the help tools, or returns null when `name` isn't one. */
export function runHelpTool(
  name: string,
  args: Record<string, unknown>,
  ctx: Pick<ToolContext, "can">,
): ToolOutcome | null {
  if (!HELP_TOOL_NAMES.has(name)) return null;
  const topics = helpTopicsFor(ctx);

  if (name === "search_help") {
    const query = String(args.query ?? "").slice(0, 200);
    const found = searchHelp(query, topics);
    return {
      content: json({
        articles: found.map((topic) => ({
          slug: topic.slug,
          title: topic.title,
          summary: topic.summary,
          link: link(topic.slug),
        })),
        note:
          found.length === 0
            ? "No help article matches. Try other words once; if still nothing, tell the person plainly that the help articles don't cover it, and don't invent steps."
            : undefined,
      }),
    };
  }

  const slug = String(args.slug ?? "");
  const topic = topics.find((entry) => entry.slug === slug);
  if (!topic) {
    return {
      content: `There is no help article called ${slug.slice(0, 80)}. Use search_help to find one.`,
      isError: true,
    };
  }
  const group = HELP_GROUPS.find((entry) => entry.key === topic.group);
  return {
    content: json({
      title: topic.title,
      section: group?.name,
      link: link(topic.slug),
      intro: topic.intro,
      steps: topic.steps,
      notes: topic.notes,
    }),
  };
}
