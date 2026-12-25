/**
 * Opening lines ("hooks"): kinds of first line that make someone stop
 * scrolling, handed to Claude as a guide whenever it drafts a caption (the
 * composer, the monthly run, "Draft from this project", "Write it again",
 * slides), while the content plan's `hooks` setting is on. Pure: this file
 * only builds words for a prompt.
 *
 * Adapted from the `viral-hooks` playbook in Blotato's ContentSkills
 * (github.com/blotato/contentskills), made for makers and held to our own
 * rule that a draft never invents a fact: a hook only carries a number,
 * name, result or time the business gave. The examples are general craft
 * examples, never one business's words.
 *
 * ContentSkills is under the MIT License:
 *
 *   Copyright (c) 2026 Blotato
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to
 *   permit persons to whom the Software is furnished to do so, subject to
 *   the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
 *   IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
 *   CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
 *   TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 *   SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

export type HookKind = {
  id: string;
  name: string;
  /** When it fits: what the material has to say for this kind to work. */
  when: string;
  /** Whether it can only be written from a fact the business gave (a number, a result). */
  needsFacts: boolean;
  /** Patterns; the [brackets] are filled from the material, never made up. */
  patterns: string[];
  example: string;
};

export const HOOK_KINDS: readonly HookKind[] = [
  {
    id: "receipt",
    name: "The receipt",
    when: "a real number, result or experiment the business gave",
    needsFacts: true,
    patterns: [
      "I tried [N] [things]. Only [smaller N] made it.",
      "I [did a specific thing] for [time]. Here's what happened.",
      "[A result] in [time]. Here's how.",
      "[Milestone]. Here are [N] things it taught me.",
    ],
    example: "I tested 12 glazes this month. Only 2 survived the kiln.",
  },
  {
    id: "contrarian",
    name: "Against the grain",
    when: "an opinion the business actually holds",
    needsFacts: true,
    patterns: [
      "Most people think [common belief]. Here's why I don't.",
      "Unpopular opinion: [the business's take].",
      "[Common advice] doesn't work for [this craft]. Here's what does.",
    ],
    example: "Most people think handmade means slow. It means on purpose.",
  },
  {
    id: "mistake",
    name: "The mistake",
    when: "a mistake people make that the business knows about",
    needsFacts: false,
    patterns: [
      "[N] mistakes people make with [task].",
      "Stop [common action]. Here's why.",
      "Don't make the mistake I made with [thing].",
      "Here's why your [thing] keeps [problem].",
    ],
    example: "Stop washing your wool blanket in warm water. Here's why.",
  },
  {
    id: "borrowed",
    name: "Borrowed from someone",
    when: "a technique or idea the business learned from a named person or tradition",
    needsFacts: true,
    patterns: [
      "I copied [a technique] from [where it comes from]. Here's what happened.",
      "[A tradition or maker] does [thing]. I tried it.",
    ],
    example: "I borrowed a Japanese binding stitch for this notebook. It changed everything.",
  },
  {
    id: "curiosity",
    name: "The open question",
    when: "something the reader will want explained; works with almost anything",
    needsFacts: false,
    patterns: [
      "Here's what nobody tells you about [topic].",
      "Here's what happened when I tried [action].",
      "Here's what I wish I knew before I started [craft].",
      "This took longer than you'd think. Here's why.",
    ],
    example: "Here's what nobody tells you about drying your own flowers.",
  },
  {
    id: "list",
    name: "The list",
    when: "several real tips or points; small numbers read best",
    needsFacts: false,
    patterns: [
      "[N] things I wish I knew before [starting the craft].",
      "[N] ways to [outcome].",
      "[N] signs you're ready to [action].",
    ],
    example: "3 things I wish I knew before my first market.",
  },
  {
    id: "insider",
    name: "From the workbench",
    when: "know-how only someone who does the craft would have",
    needsFacts: false,
    patterns: [
      "Here's the secret to [outcome].",
      "The trick to [result] is [the step most people skip].",
      "What [makers of this craft] know that buyers don't: [insight].",
    ],
    example: "The secret to a candle that burns evenly is the first burn.",
  },
  {
    id: "callout",
    name: "Calling one reader",
    when: "the post is for one clear group of people",
    needsFacts: false,
    patterns: [
      "[Specific group], this one's for you.",
      "If you [specific situation], read this.",
      "[Specific group], don't [action] until you've seen this.",
    ],
    example: "Beginner knitters, this one's for you.",
  },
  {
    id: "question",
    name: "The question",
    when: "a question the reader answers in their head",
    needsFacts: false,
    patterns: [
      "Ever wondered how [thing] is made?",
      "Are you still [common action]?",
      "What would you [do with this]?",
    ],
    example: "Ever wondered how many hours go into one spoon?",
  },
  {
    id: "story",
    name: "Before and after",
    when: "a change over time: a project start to finish, a studio, a skill",
    needsFacts: false,
    patterns: [
      "From [starting point] to [finished piece].",
      "Here's the before and after of [project].",
      "How [this piece] went from [first step] to [last step].",
    ],
    example: "From a sketch on a napkin to a 6-foot wall hanging.",
  },
  {
    id: "quick",
    name: "The quick win",
    when: "a fast, easy tip the reader can use today",
    needsFacts: false,
    patterns: [
      "Here's how to [goal] in [short time].",
      "Here's how to [goal] without [common obstacle].",
      "A shortcut for [task].",
    ],
    example: "Here's how to fix a dropped stitch in 30 seconds.",
  },
  {
    id: "now",
    name: "Don't miss it",
    when: "a real reason to act now that the business gave (a date, a restock); use rarely",
    needsFacts: true,
    patterns: [
      "Here's your sign to [activity].",
      "Save this for [the moment they'll need it].",
      "[What's happening], [when it is].",
    ],
    example: "Save this for the next time your sourdough won't rise.",
  },
  {
    id: "confession",
    name: "The honest admission",
    when: "something candid the business itself said",
    needsFacts: true,
    patterns: [
      "I have to admit something: [admission].",
      "I used to [do it wrong]. Now I [the fix].",
      "This one almost didn't happen.",
    ],
    example: "I used to price by the hour. Now I price by the piece.",
  },
];

export const HOOK_IDS = HOOK_KINDS.map((kind) => kind.id);

/**
 * The order kinds are suggested in across a batch of drafts, so a month's
 * posts don't all open the same way. Kinds that need no facts come often;
 * the ones that do are offered only "if the material has it".
 */
const ROTATION = [
  "curiosity",
  "story",
  "receipt",
  "question",
  "list",
  "insider",
  "mistake",
  "callout",
  "confession",
  "quick",
  "contrarian",
  "borrowed",
  "now",
] as const;

/** The kind suggested for the nth draft of a batch (any whole number). */
export function hookForTurn(turn: number): HookKind {
  const n = Number.isFinite(turn) ? Math.abs(Math.trunc(turn)) : 0;
  const id = ROTATION[n % ROTATION.length];
  return HOOK_KINDS.find((kind) => kind.id === id) ?? HOOK_KINDS[0];
}

/** Openers that read as filler or as written by a machine. */
export const FILLER_OPENERS = [
  "in today's world",
  "in today's fast-paced world",
  "let me tell you",
  "the truth is",
  "here's the thing",
  "picture this",
  "are you ready to",
  "i'm so excited to",
  "we're so excited to",
  "just wanted to share",
] as const;

/**
 * The guide a drafting prompt carries while hooks are on. `turn` (the
 * draft's place in a batch) or `kind` (one by id) adds a suggested kind;
 * without either Claude picks.
 * Our own words, not the business's, so nothing here needs marking as data.
 */
export function openingGuide(options: { turn?: number; kind?: string } = {}): string {
  const kinds = HOOK_KINDS.map(
    (kind) =>
      `- ${kind.name} (${kind.when}${kind.needsFacts ? "; only with that fact given" : ""}): ${kind.patterns.join(" / ")} e.g. "${kind.example}"`,
  ).join("\n");
  const named = HOOK_KINDS.find((kind) => kind.id === options.kind);
  const suggested =
    !named && options.turn === undefined
      ? ""
      : (() => {
          const kind = named ?? hookForTurn(options.turn ?? 0);
          return `\nFor this draft, lean toward "${kind.name}" if what you were given supports it; otherwise pick the kind that fits best.`;
        })();
  return `<opening_line_guide>
The first line decides whether someone stops scrolling, so write it first and make it earn the read. Choose one of these kinds of opening line and fill it from what you were given:
${kinds}

Rules for the opening line:
- Only use a number, name, result, date, opinion or admission that the brief, topic, project, photos or brand gave you. Never invent one to make a hook work; pick a kind that needs none instead. Never leave a [bracket] or a gap in the first line.
- The examples above are other businesses'. Borrow the shape, never the subject: what the post is about comes only from what you were given.
- Lead with the most specific, surprising true thing. The strongest word goes first; cut warm-up words like "so", "okay" and "today I want to talk about".
- It should make sense on its own, read before anything else.
- One idea. Don't stack two hooks.
- Never open with filler such as "In today's world", "Let me tell you", "Here's the thing", "Picture this" or "We're so excited to".
- The brand's voice and house style still come first: a quiet brand gets a quiet, specific first line, not a shouted one.
- After the first line, write the rest of the caption as you normally would.${suggested}
</opening_line_guide>`;
}
