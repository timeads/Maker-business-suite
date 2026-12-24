import { describe, expect, it } from "vitest";
import { STILLS, checkLook, stillArgs, stillTimes } from "./look.mjs";

const HOST = "files.example.co";

describe("looking at a finished video", () => {
  it("only fetches from the one storage host", () => {
    const url = `https://${HOST}/storage/v1/object/sign/social/t/v.mp4?token=x`;
    expect(checkLook({ url, more: 1 }, HOST)).toEqual({ url });
    for (const bad of [null, {}, { url: "https://other.example/v.mp4" }, { url: "file:///etc" }]) {
      expect(() => checkLook(bad, HOST)).toThrow("bad_request");
    }
    expect(() => checkLook({ url }, "")).toThrow("bad_request");
  });

  it("takes the first picture, the last and evenly between", () => {
    const times = stillTimes(15);
    expect(times).toHaveLength(STILLS);
    expect(times[0]).toBe(0);
    expect(times.at(-1)).toBe(14.8);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(stillArgs("v.mp4", 2.11, "a.jpg")).toContain("2.11");
  });
});
