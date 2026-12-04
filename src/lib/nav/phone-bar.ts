import { MODULES } from "../modules";
import type { NavTool, ToolKey } from "./model";

/** Every tool that can sit on the bar, in the rail's order, for the setting's ticks. */
export const PHONE_TOOLS: { key: ToolKey; name: string }[] = [
  { key: "home", name: "Home" },
  { key: "assistant", name: "Assistant" },
  ...MODULES.map((m) => ({ key: m.key as ToolKey, name: m.name })),
  { key: "connections", name: "Connections" },
  { key: "settings", name: "Settings" },
];

/** How many tools fit on the phone's bottom bar beside "More". */
export const PHONE_BAR_MAX = 4;
const MAX = PHONE_BAR_MAX;

/**
 * The phone's bottom bar: the tools the workspace chose (in the rail's order,
 * only ones this person can open), or Home and the first three tools when
 * nothing is chosen. Every other open tool goes under "More".
 */
export function phoneBar(tools: NavTool[], chosen: string[]): { bar: NavTool[]; more: NavTool[] } {
  const open = tools.filter((tool) => tool.state === "open");
  const picked = new Set(chosen);
  let bar = open.filter((tool) => picked.has(tool.key)).slice(0, MAX);
  if (bar.length === 0) {
    const home = open.filter((tool) => tool.key === "home");
    bar = [...home, ...open.filter((tool) => tool.place === "tools").slice(0, MAX - home.length)];
  }
  const onBar = new Set(bar.map((tool) => tool.key));
  return { bar, more: open.filter((tool) => !onBar.has(tool.key)) };
}
