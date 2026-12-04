import type { ModuleKey } from "@/lib/modules";

/**
 * The "Try asking" questions on the Assistant: only ones it can really
 * answer or turn into a suggested change (sales, help desk subjects,
 * Money's expenses, settings in the registry), and only for tools this
 * person can open, one per tool first so the four aren't all alike.
 */
type Candidate = { tool: ModuleKey | null; text: string };

const CANDIDATES: readonly Candidate[] = [
  { tool: "dashboard", text: "What were my best sellers last month?" },
  { tool: "helpdesk", text: "Are any open conversations about a late order?" },
  { tool: "bookings", text: "Send class reminders two days ahead instead of one" },
  { tool: "shipping", text: "Ask for a signature on orders over $250" },
  { tool: "social", text: "Add a behind-the-scenes topic to my content plan" },
  { tool: "stock", text: "What do I need to reorder this week?" },
  { tool: "dashboard", text: "Which expenses are still waiting to be sorted?" },
  { tool: "helpdesk", text: "Add a saved reply for custom order lead times" },
  { tool: "bookings", text: "Ask for a phone number on my booking form" },
  { tool: "stock", text: "Which deliveries are running late?" },
  { tool: "dashboard", text: "How did sales this month compare with last month?" },
  { tool: null, text: "Make my brand voice a little warmer" },
];

export function assistantSuggestions(tools: readonly ModuleKey[], count = 4): string[] {
  const usable = CANDIDATES.filter((c) => c.tool === null || tools.includes(c.tool));
  const picked: Candidate[] = [];
  const seen = new Set<ModuleKey | null>();
  for (const c of usable) {
    if (picked.length >= count) break;
    if (!seen.has(c.tool)) {
      picked.push(c);
      seen.add(c.tool);
    }
  }
  for (const c of usable) {
    if (picked.length >= count) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked.map((c) => c.text);
}
