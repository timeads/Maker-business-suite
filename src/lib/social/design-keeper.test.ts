// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { designKeeper, type DesignDoc } from "./design-keeper";

/** The suite's side of My designs, against a stand-in for its own two addresses. */
const kept = new Map<string, Record<string, unknown>>();
const files = new Map<string, Uint8Array<ArrayBuffer>>();
const asked: string[] = [];
let hold: Promise<void> | null = null;
let down = false;
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  kept.clear();
  files.clear();
  asked.length = 0;
  hold = null;
  down = false;
  vi.stubGlobal("document", { addEventListener: vi.fn(), visibilityState: "visible" });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url}`);
    if (down) return new Response("no", { status: 503 });
    const name = url.split("/designs")[1].slice(1);
    if (name && init?.method === "PUT") {
      files.set(name, new Uint8Array(await new Response(init.body).arrayBuffer()));
      return new Response(null, { status: 204 });
    }
    if (name) return new Response(files.get(name) ?? "", { status: files.has(name) ? 200 : 404 });
    if (init?.method === "POST") {
      const { id, body } = JSON.parse(String(init.body));
      if (body) kept.set(id, body);
      else kept.delete(id);
      return Response.json({ ok: true });
    }
    const designs = [...kept].map(([id, data]) => ({ id, data }));
    await hold;
    return Response.json({ designs });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("where the studio keeps designs in the suite", () => {
  it("lists them, keeps one and takes it away", async () => {
    const keeper = designKeeper("moss", "t_u");
    await keeper.put("d1", { kind: "svg", name: "Star" });
    const seen: DesignDoc[][] = [];
    keeper.list((docs) => seen.push(docs));
    await settle();
    expect(seen).toEqual([[{ id: "d1", data: { kind: "svg", name: "Star" } }]]);
    await keeper.drop("d1");
    expect(kept.size).toBe(0);
    expect(asked.every((line) => line.includes("/w/moss/social/studio/designs"))).toBe(true);
  });

  it("hands a file back as the picture it is", async () => {
    const keeper = designKeeper("moss", "t_u");
    await keeper.send("d1", new Blob(["<svg/>"], { type: "image/svg+xml" }));
    await keeper.send("d1.t", new Blob([new Uint8Array([0xff, 0xd8, 0xff])]));
    expect((await keeper.get("d1")).type).toBe("image/svg+xml");
    expect(await (await keeper.get("d1")).text()).toBe("<svg/>");
    expect((await keeper.get("d1.t")).type).toBe("image/jpeg");
    await expect(keeper.get("nothing")).rejects.toThrow("404");
  });

  it("never tells of a list read while something was being saved", async () => {
    const keeper = designKeeper("moss", "t_u");
    let go = () => {};
    hold = new Promise((done) => (go = done));
    const seen: string[][] = [];
    keeper.list((docs) => seen.push(docs.map((doc) => doc.id)));
    await settle();
    await keeper.put("late", { kind: "svg" });
    hold = null;
    go();
    await settle();
    await settle();
    expect(seen).toEqual([["late"]]);
  });

  it("says nothing when the list can't be read, so nothing looks removed", async () => {
    down = true;
    const tell = vi.fn();
    const keeper = designKeeper("moss", "t_u");
    vi.useFakeTimers();
    keeper.list(tell);
    await vi.advanceTimersByTimeAsync(1);
    expect(tell).not.toHaveBeenCalled();
    down = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(tell).toHaveBeenCalledWith([]);
    vi.useRealTimers();
    down = true;
    await expect(keeper.put("d1", {})).rejects.toThrow("503");
  });
});
