import { describe, expect, it } from "vitest";
import { writingContext } from "./draft-context";

/** Two brands in one workspace: what one is told must never reach the other's drafts. */
const kit = (name: string, about: string) => ({
  version: 1,
  name,
  about,
  colors: [
    { name: "ink", hex: "#111111" },
    { name: "paper", hex: "#ffffff" },
  ],
});
const tables: Record<string, Record<string, unknown>[]> = {
  brands: [
    { id: "rugs", name: "Rug Studio", slug: "rugs", kit_key: "kit", is_default: true },
    { id: "art", name: "Night Music", slug: "art", kit_key: "kit-art", is_default: false },
  ],
  configs: [
    { module: "brand", key: "kit", body: kit("Rug Studio", "It teaches tufting.") },
    { module: "brand", key: "kit-art", body: kit("Night Music", "Experimental sound.") },
  ],
  social_posts: [
    { brand_id: "rugs", status: "published", caption: "Come tuft with us" },
    { brand_id: "art", status: "published", caption: "Listen in the dark" },
  ],
  social_post_edits: [
    { brand_id: "rugs", before: "A new rug is here", after: "Fresh off the tufting frame today" },
  ],
};
function fake() {
  const read: string[] = [];
  const from = (table: string) => {
    read.push(table);
    let rows = tables[table] ?? [];
    const query: Record<string, unknown> = new Proxy(
      {},
      {
        get: (_target, name) => {
          if (name === "then") return (done: (v: unknown) => unknown) => done({ data: rows });
          if (name === "maybeSingle") return async () => ({ data: rows[0] ?? null });
          return (column: string, value: unknown) => {
            if (name === "eq") rows = rows.filter((r) => !(column in r) || r[column] === value);
            return query;
          };
        },
      },
    );
    return query;
  };
  return { client: { from } as never, read };
}
const tenant = { id: "t", name: "Rug Studio" };

describe("what a draft is told", () => {
  it("is the picked brand's own name, words and earlier captions", async () => {
    const { client, read } = fake();
    const { voice } = await writingContext(client, tenant, "art");
    expect(voice).toMatchObject({
      business: "Night Music",
      recent: ["Listen in the dark"],
      lessons: [],
      businessNow: "",
    });
    expect(voice.brand).toContain("Experimental sound.");
    expect(JSON.stringify(voice)).not.toMatch(/rug|tuft/i);
    // The workspace's classes and stock are the main brand's to mention.
    expect(read).not.toContain("sessions");
  });

  it("still tells the main brand what is going on", async () => {
    const { client, read } = fake();
    const { voice } = await writingContext(client, tenant, "rugs");
    expect(voice).toMatchObject({ business: "Rug Studio", recent: ["Come tuft with us"] });
    expect(read).toContain("sessions");
  });
});
