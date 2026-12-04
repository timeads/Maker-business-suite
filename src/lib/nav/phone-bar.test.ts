import { describe, expect, it } from "vitest";
import type { NavTool } from "./model";
import { phoneBar } from "./phone-bar";

const tool = (key: string, place: NavTool["place"], state: NavTool["state"] = "open") =>
  ({ key, name: key, to: key, place, state, panel: "none", menu: [] }) as unknown as NavTool;
const tools = [
  tool("home", "top"),
  tool("assistant", "top"),
  tool("messages", "tools"),
  tool("dashboard", "tools"),
  tool("helpdesk", "tools"),
  tool("stock", "tools"),
  tool("shipping", "tools", "locked"),
  tool("connections", "workspace"),
  tool("settings", "workspace"),
];
const keys = (list: NavTool[]) => list.map((t) => t.key);

describe("phoneBar", () => {
  it("keeps the earlier bar when nothing is chosen", () => {
    const { bar, more } = phoneBar(tools, []);
    expect(keys(bar)).toEqual(["home", "messages", "dashboard", "helpdesk"]);
    expect(keys(more)).toEqual(["assistant", "stock", "connections", "settings"]);
  });

  it("shows the chosen tools in the rail's order, the rest under More", () => {
    const { bar, more } = phoneBar(tools, ["stock", "helpdesk", "settings"]);
    expect(keys(bar)).toEqual(["helpdesk", "stock", "settings"]);
    expect(keys(more)).toEqual(["home", "assistant", "messages", "dashboard", "connections"]);
  });

  it("leaves out a tool this person can't open, and anything past four", () => {
    expect(keys(phoneBar(tools, ["shipping", "stock"]).bar)).toEqual(["stock"]);
    expect(
      keys(phoneBar(tools, ["home", "assistant", "messages", "dashboard", "stock"]).bar),
    ).toEqual(["home", "assistant", "messages", "dashboard"]);
  });

  it("falls back to the earlier bar when none of the chosen are open", () => {
    expect(keys(phoneBar(tools, ["shipping"]).bar)).toEqual([
      "home",
      "messages",
      "dashboard",
      "helpdesk",
    ]);
  });
});
