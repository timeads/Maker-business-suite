import { describe, expect, it, vi } from "vitest";
import { buildNamerPrompt, nameGroups, tidyNames } from "./photo-namer";

describe("tidying Claude's names for photo groups", () => {
  it("keeps one plain name per group we offered", () => {
    const names = tidyNames(
      {
        groups: [
          { ref: "g1", name: ' "Blue wave rug". ', note: "Tufting\nthe frame.\u0007" },
          { ref: "G1", name: "Second try", note: "" },
          { ref: "G9", name: "Not offered", note: "" },
          { ref: "G2", name: "   ", note: "No name" },
        ],
      },
      ["G1", "G2"],
    );
    expect(names).toEqual({ G1: { name: "Blue wave rug", note: "Tufting the frame." } });
  });

  it("copes with no answer and caps the lengths", () => {
    expect(tidyNames(null, ["G1"])).toEqual({});
    const long = tidyNames(
      { groups: [{ ref: "G1", name: "x".repeat(200), note: "y".repeat(500) }] },
      ["G1"],
    );
    expect(long.G1.name).toHaveLength(80);
    expect(long.G1.note).toHaveLength(300);
  });

  it("tells Claude only our references, counts and times", () => {
    const prompt = buildNamerPrompt("Studio", [
      { ref: "G1", when: "Nov 17 – 22, 2026", count: 12, photos: [] },
    ]);
    expect(prompt).toContain("G1: 12 photos taken Nov 17 – 22, 2026; you are shown 0.");
  });

  it("asks once with the photos under their references and tidies the answer", async () => {
    const parse = vi.fn().mockResolvedValue({
      usage: { input_tokens: 100, output_tokens: 20 },
      stop_reason: "end_turn",
      parsed_output: { groups: [{ ref: "G1", name: "Moss rug", note: "Finished on the wall." }] },
    });
    const got = await nameGroups(
      "Studio",
      [
        {
          ref: "G1",
          when: "Nov 2, 2026",
          count: 3,
          photos: [{ type: "image/jpeg", base64: "AA" }],
        },
      ],
      { beta: { messages: { parse } } } as never,
    );
    expect(parse).toHaveBeenCalledTimes(1);
    const request = parse.mock.calls[0][0];
    expect(request.tools).toBeUndefined();
    expect(request.messages[0].content[0]).toEqual({ type: "text", text: "G1:" });
    expect(got).toEqual({
      names: { G1: { name: "Moss rug", note: "Finished on the wall." } },
      tokens: 120,
      declined: false,
    });
  });
});
