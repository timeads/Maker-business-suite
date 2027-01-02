import { describe, expect, it } from "vitest";
import { actionsKey } from "./actions-key";

describe("actionsKey", () => {
  it("is the same for every build of one environment, and 32 bytes as Next asks", () => {
    const key = actionsKey({ SUPABASE_SECRET_KEY: "one" });
    expect(key).toBe(actionsKey({ SUPABASE_SECRET_KEY: "one", RAILWAY_GIT_COMMIT_SHA: "b" }));
    expect(Buffer.from(key ?? "", "base64")).toHaveLength(32);
  });
  it("differs between environments and never holds the secret", () => {
    const secret = "sb_secret_something";
    expect(actionsKey({ SUPABASE_SECRET_KEY: secret })).not.toBe(
      actionsKey({ SUPABASE_SECRET_KEY: "another" }),
    );
    expect(Buffer.from(actionsKey({ SUPABASE_SECRET_KEY: secret }) ?? "", "base64")).not.toContain(
      secret,
    );
  });
  it("is left to Next where there is no secret", () => {
    expect(actionsKey({})).toBeNull();
    expect(actionsKey({ SUPABASE_SECRET_KEY: "" })).toBeNull();
  });
});
