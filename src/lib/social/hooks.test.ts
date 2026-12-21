import { describe, expect, it } from "vitest";
import { buildCaptionPrompt } from "./caption";
import { HOOK_IDS, HOOK_KINDS, hookForTurn, openingGuide } from "./hooks";
import { buildMonthPrompt, type MonthPostInput } from "./month-writer";
import { DEFAULT_PLAN, parsePlan } from "./plan";

// Everything here is invented.

describe("the kinds of opening line", () => {
  it("have one id each, patterns and an example", () => {
    expect(new Set(HOOK_IDS).size).toBe(HOOK_KINDS.length);
    for (const kind of HOOK_KINDS) {
      expect(kind.patterns.length).toBeGreaterThan(0);
      expect(kind.example).not.toMatch(/\[/);
    }
  });

  it("change from one draft to the next across a month, and wrap round", () => {
    const month = Array.from({ length: HOOK_KINDS.length }, (_, turn) => hookForTurn(turn).id);
    expect(new Set(month).size).toBe(HOOK_KINDS.length);
    for (let turn = 1; turn < month.length; turn++) expect(month[turn]).not.toBe(month[turn - 1]);
    expect(hookForTurn(HOOK_KINDS.length).id).toBe(month[0]);
    expect(hookForTurn(-1).id).toBe(month[1]);
    expect(hookForTurn(Number.NaN).id).toBe(month[0]);
  });
});

describe("openingGuide", () => {
  it("never lets a hook invent a fact or leave a gap", () => {
    const guide = openingGuide();
    expect(guide).toContain("Never invent one to make a hook work");
    expect(guide).toContain("Never leave a [bracket] or a gap in the first line");
    expect(guide).toContain("The brand's voice and house style still come first");
    for (const kind of HOOK_KINDS) expect(guide).toContain(kind.name);
    expect(guide).not.toContain("lean toward");
  });

  it("suggests the kind for this draft's turn", () => {
    expect(openingGuide({ turn: 2 })).toContain(`lean toward "${hookForTurn(2).name}"`);
  });
});

describe("hooks in the drafting prompts", () => {
  const input: MonthPostInput = {
    business: "Fern & Loop",
    brand: "",
    houseStyle: "",
    learned: "",
    lessons: [],
    recent: [],
    topic: { name: "Work in progress", about: "" },
    project: null,
    photos: [],
  };

  it("the monthly writer carries the guide only when it is handed one, before the ask", () => {
    expect(buildMonthPrompt(input)).not.toContain("<opening_line_guide>");
    const prompt = buildMonthPrompt({ ...input, opening: openingGuide({ turn: 0 }) });
    expect(prompt).toContain("<opening_line_guide>");
    expect(prompt.endsWith("Draft one post for this topic.")).toBe(true);
  });

  it("the composer's caption carries it too", () => {
    const context = { workspaceName: "Fern & Loop", brief: "New rug", channels: [], recent: [] };
    expect(buildCaptionPrompt(context)).not.toContain("<opening_line_guide>");
    expect(buildCaptionPrompt({ ...context, opening: openingGuide() })).toContain(
      "<opening_line_guide>",
    );
  });

  it("is on in a plan saved before the setting existed, and can be switched off", () => {
    expect(DEFAULT_PLAN.hooks).toBe(true);
    expect(parsePlan({ version: 1, style_notes: "Plain." }).hooks).toBe(true);
    expect(parsePlan({ version: 1, hooks: false }).hooks).toBe(false);
  });
});
