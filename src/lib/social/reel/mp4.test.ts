import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_VIDEO_BYTES } from "@/lib/social/asset-limits";
import { mp4Info, reelProblem } from "./mp4";

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));

describe("reading an MP4's own bytes", () => {
  it("finds the length and picture size with the index at the front", () => {
    const info = mp4Info(fixture("tall-6s.mp4"));
    expect(info?.width).toBe(1080);
    expect(info?.height).toBe(1920);
    expect(info?.seconds).toBeCloseTo(6, 1);
  });

  it("finds them with the index at the end too", () => {
    const info = mp4Info(fixture("wide-6s.mp4"));
    expect(info).toMatchObject({ width: 1920, height: 1080 });
  });

  it("reads nothing from a file that isn't an MP4, or one cut short", () => {
    expect(mp4Info(new TextEncoder().encode("<html>hello</html>"))).toBeNull();
    expect(mp4Info(new Uint8Array(0))).toBeNull();
    const whole = fixture("tall-6s.mp4");
    expect(mp4Info(whole.slice(0, 40))).toBeNull();
  });
});

describe("whether a finished reel can be kept", () => {
  it("keeps a tall video of a sensible length", () => {
    const bytes = fixture("tall-6s.mp4");
    expect(reelProblem(mp4Info(bytes), bytes.byteLength)).toBeNull();
  });

  it("says plainly what is wrong", () => {
    const wide = fixture("wide-6s.mp4");
    expect(reelProblem(mp4Info(wide), wide.byteLength)).toMatch(/tall shape/);
    expect(reelProblem(null, 10)).toMatch(/couldn't be read/);
    const info = { seconds: 20, width: 1080, height: 1920 };
    expect(reelProblem(info, MAX_VIDEO_BYTES + 1)).toMatch(/too large/);
    expect(reelProblem({ ...info, seconds: 3 }, 1000)).toMatch(/wrong length/);
    expect(reelProblem({ ...info, seconds: 120 }, 1000)).toMatch(/wrong length/);
  });
});
