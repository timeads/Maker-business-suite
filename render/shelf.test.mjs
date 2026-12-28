import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const page = {};
const file = join(dirname(fileURLToPath(import.meta.url)), "sources/unwell-archive/shelf.js");
new Function("self", readFileSync(file, "utf8"))(page);

/** An account's store that every device hears, and that can be out of reach. */
function account() {
  const docs = new Map();
  const ears = new Set();
  const tell = () => {
    for (const ear of ears) ear.hear();
  };
  const device = () => {
    const line = { on: true };
    const snap = () => ({
      metadata: { fromCache: false },
      docs: [...docs].map(([id, data]) => ({ id, data: () => data })),
    });
    const change = async (go) => {
      if (!line.on) throw new Error("offline");
      go();
      tell();
    };
    line.db = {
      doc: (path) => {
        const id = path.split("/").pop();
        return {
          set: (v) => change(() => docs.set(id, { ...v })),
          delete: () => change(() => docs.delete(id)),
        };
      },
      collection: () => ({
        onSnapshot: (f) => {
          const ear = { hear: () => line.on && f(snap()) };
          ears.add(ear);
          ear.hear();
        },
      }),
    };
    line.back = () => {
      line.on = true;
      tell();
    };
    return line;
  };
  return { docs, device };
}
const scene = (n, more = {}) => ({
  id: `m${n}`,
  at: n,
  name: `Scene ${n}`,
  pic: "data:image/jpeg;base64,AAAA",
  engine: "loom",
  picture: { a: "1", den: 40 },
  sound: { src: "own:tones", seed: 3 },
  ...more,
});
function browser(S = { mine: [], gone: [] }) {
  let kept = "";
  const shelf = page.SceneShelf({
    S,
    keep: () => {
      kept = JSON.stringify(S);
      return true;
    },
    changed: () => {},
    engines: { loom: "Loom" },
  });
  return { S, shelf, ids: () => S.mine.map((s) => s.id), reopen: () => browser(JSON.parse(kept)) };
}
const settle = () => new Promise((ok) => setTimeout(ok, 20));

describe("saved scenes", () => {
  it("are the same on a phone and a computer, whichever saved them", async () => {
    const mine = account();
    const phone = browser();
    const desk = browser();
    phone.shelf.add(scene(1));
    desk.shelf.add(scene(2));
    phone.shelf.join(mine.device().db, "u");
    desk.shelf.join(mine.device().db, "u");
    await settle();
    expect(phone.ids()).toEqual(["m2", "m1"]);
    expect(desk.ids()).toEqual(["m2", "m1"]);
    expect(desk.S.mine[1]).toMatchObject({ name: "Scene 1", picture: { a: "1", den: 40 } });
  });

  it("go everywhere when removed, and come back when that is undone", async () => {
    const mine = account();
    const phone = browser();
    const desk = browser();
    phone.shelf.join(mine.device().db, "u");
    desk.shelf.join(mine.device().db, "u");
    phone.shelf.add(scene(1));
    await settle();
    const it = desk.S.mine[0];
    desk.shelf.remove(it);
    await settle();
    expect([phone.ids(), desk.ids(), mine.docs.size]).toEqual([[], [], 0]);
    desk.shelf.back(it);
    await settle();
    expect([phone.ids(), desk.ids()]).toEqual([["m1"], ["m1"]]);
  });

  it("wait for the internet, saves and removals alike, even across a reload", async () => {
    const mine = account();
    const desk = browser();
    desk.shelf.join(mine.device().db, "u");
    let phone = browser();
    const line = mine.device();
    phone.shelf.join(line.db, "u");
    phone.shelf.add(scene(1));
    await settle();
    line.on = false;
    phone.shelf.remove(phone.S.mine[0]);
    phone.shelf.add(scene(2));
    await settle();
    expect(desk.ids()).toEqual(["m1"]);
    phone = phone.reopen();
    phone.shelf.join(mine.device().db, "u");
    await settle();
    expect(phone.ids()).toEqual(["m2"]);
    expect(desk.ids()).toEqual(["m2"]);
  });

  it("undone while the save was still on its way end up as the person left them", async () => {
    const mine = account();
    const desk = browser();
    desk.shelf.join(mine.device().db, "u");
    const s = scene(1);
    desk.shelf.add(s);
    desk.shelf.remove(s);
    await settle();
    expect([desk.ids(), mine.docs.size]).toEqual([[], 0]);
    desk.shelf.add(s);
    desk.shelf.remove(s);
    desk.shelf.back(s);
    await new Promise((ok) => setTimeout(ok, 250));
    expect([desk.ids(), mine.docs.size]).toEqual([["m1"], 1]);
  });

  it("keep the starter scenes a person took away out of sight everywhere", async () => {
    const mine = account();
    const phone = browser();
    const desk = browser();
    phone.shelf.join(mine.device().db, "u");
    desk.shelf.join(mine.device().db, "u");
    phone.shelf.gone(["start-reel"]);
    await settle();
    expect(desk.S.gone).toEqual(["start-reel"]);
    await new Promise((ok) => setTimeout(ok, 5));
    desk.shelf.gone([]);
    await settle();
    expect(phone.S.gone).toEqual([]);
  });

  it("are left out when they aren't scenes, without losing the rest", async () => {
    const mine = account();
    const good = { engine: "loom", picture: { a: "1" }, sound: { src: "own:tones" }, name: "Good" };
    mine.docs.set("a", { json: "not json", at: 1 });
    mine.docs.set("b", { json: JSON.stringify({ ...good, engine: "constructor" }), at: 2 });
    mine.docs.set("c", { json: JSON.stringify({ ...good, picture: { a: { b: 1 } } }), at: 3 });
    mine.docs.set("d", { json: JSON.stringify(good), pic: "https://example.com/x.png", at: 4 });
    const desk = browser();
    desk.shelf.join(mine.device().db, "u");
    await settle();
    expect(desk.ids()).toEqual(["d"]);
    expect(desk.S.mine[0].pic).toBe("");
    expect(mine.docs.size).toBe(4);
  });
});
