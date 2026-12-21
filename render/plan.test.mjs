import { describe, expect, it } from "vitest";
import {
  allowedUrl,
  checkRequest,
  cutShots,
  finishArgs,
  placeOverlays,
  projectFiles,
  trackArgs,
} from "./plan.mjs";

const HOST = "files.example.co";
const link = (path) => `https://${HOST}/storage/v1/object/sign/social/${path}?token=abc`;
const request = (more = {}) => ({
  length: 15,
  shots: [
    { url: link("t/a.jpg"), kind: "photo", seconds: 2.5 },
    { url: link("t/b.mp4"), kind: "clip", seconds: 4 },
  ],
  overlays: [
    {
      piece: "overlays/title-lockup",
      from: "start",
      at: 0.2,
      seconds: 3.6,
      props: { kicker: "Fern Studio", title: "Moss rug", subtitle: "", y: 520 },
    },
  ],
  upload: { url: `https://${HOST}/storage/v1/object/upload/sign/social/t/r.mp4?token=x` },
  ...more,
});

describe("what a request may say", () => {
  it("takes a well-formed request", () => {
    expect(checkRequest(request(), HOST)).toEqual(request());
  });

  it("fetches and uploads only over https on the one storage host", () => {
    expect(allowedUrl(link("a"), HOST)).toBe(true);
    expect(allowedUrl(link("a").replace("https", "http"), HOST)).toBe(false);
    expect(allowedUrl("https://elsewhere.example/a", HOST)).toBe(false);
    expect(allowedUrl(`https://user:pw@${HOST}/a`, HOST)).toBe(false);
    expect(allowedUrl("https://169.254.169.254/latest", HOST)).toBe(false);
    expect(() =>
      checkRequest(request({ upload: { url: "https://elsewhere.example/x" } }), HOST),
    ).toThrow("bad_request");
    const shots = request().shots;
    shots[0].url = "file:///etc/passwd";
    expect(() => checkRequest(request({ shots }), HOST)).toThrow("bad_request");
  });

  it("uses only the pieces and words it knows", () => {
    const strange = (overlay) =>
      expect(() => checkRequest(request({ overlays: [overlay] }), HOST)).toThrow("bad_request");
    const ok = request().overlays[0];
    strange({ ...ok, piece: "overlays/../../../etc" });
    strange({ ...ok, props: { ...ok.props, html: "<script>" } });
    strange({ ...ok, props: { ...ok.props, title: "x".repeat(81) } });
    strange({ ...ok, props: { ...ok.props, y: 1800 } });
    strange({ ...ok, from: "middle" });
  });

  it("refuses odd lengths and too many or too few shots", () => {
    expect(() => checkRequest(request({ length: 60 }), HOST)).toThrow("bad_request");
    expect(() => checkRequest(request({ shots: request().shots.slice(0, 1) }), HOST)).toThrow();
    const many = Array.from({ length: 13 }, () => request().shots[0]);
    expect(() => checkRequest(request({ shots: many }), HOST)).toThrow();
    expect(() => checkRequest(null, HOST)).toThrow();
    expect(() => checkRequest(request(), "")).toThrow();
  });
});

describe("the track", () => {
  it("takes a clip from its middle, and a short one whole", () => {
    const cut = cutShots([
      { kind: "photo", seconds: 2.5 },
      { kind: "clip", seconds: 4, sourceSeconds: 10 },
      { kind: "clip", seconds: 4, sourceSeconds: 3 },
    ]);
    expect(cut.map((s) => [s.start, s.run])).toEqual([
      [0, 2.5],
      [3, 4],
      [0, 3],
    ]);
  });

  it("joins every shot into one tall track with a silent sound track", () => {
    const cut = cutShots([
      { kind: "photo", seconds: 2.5, file: "/w/shot-0" },
      { kind: "clip", seconds: 4, sourceSeconds: 10, file: "/w/shot-1" },
    ]);
    const { args, seconds } = trackArgs(cut, "/w/track.mp4");
    expect(seconds).toBe(6.5);
    expect(args.slice(-1)).toEqual(["/w/track.mp4"]);
    expect(args).toContain("anullsrc=channel_layout=stereo:sample_rate=48000");
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("zoompan");
    expect(graph).toContain("[v0][v1]concat=n=2:v=1:a=0[v]");
    expect(args.join(" ")).toContain("-ss 3 -t 4 -i /w/shot-1");
  });

  it("shrinks the finished file", () => {
    const args = finishArgs("in.mp4", "out.mp4");
    expect(args).toEqual(expect.arrayContaining(["-crf", "23", "-maxrate", "8M"]));
  });
});

describe("the overlays", () => {
  it("land on the real timeline, the sign-off back from the end", () => {
    const placed = placeOverlays(
      [
        { piece: "overlays/title-lockup", from: "start", at: 0.2, seconds: 3.6, props: {} },
        { piece: "overlays/location-tag", from: "end", at: 3, seconds: 2.9, props: {} },
      ],
      12.5,
    );
    expect(placed).toEqual([
      { piece: "overlays/title-lockup", start: 0.2, end: 3.8, props: {} },
      { piece: "overlays/location-tag", start: 9.5, end: 12.4, props: {} },
    ]);
  });

  it("are dropped when the reel is too short to hold them", () => {
    expect(
      placeOverlays(
        [{ piece: "overlays/title-lockup", from: "start", at: 5, seconds: 3, props: {} }],
        5.2,
      ),
    ).toEqual([]);
  });

  it("go into a storyboard with no voice, beside an empty face track", () => {
    const files = projectFiles("soft-word", [], 6.5);
    expect(files["storyboard.json"]).toEqual({
      title: "reel",
      theme: "lifestyle",
      captions: "soft-word",
      footage: { file: "footage.mp4", duration: 6.5, uncut: true },
      zooms: [],
      effects: [],
      transitions: [],
      overlays: [],
      noVoice: true,
    });
    expect(files["words.json"]).toEqual({ words: [] });
    expect(files["faces.json"]).toMatchObject({ duration: 6.5, track: [], width: 1080 });
  });
});
