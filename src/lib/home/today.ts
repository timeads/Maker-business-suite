/**
 * The words at the top of Home: one sentence made from the day's real
 * counts, never a figure of its own. Pure, so the sentence is tested.
 */

export type DayFacts = {
  /** Conversations waiting for a reply (help desk). */
  toAnswer: number;
  /** Paid orders ready to go out (shipping). */
  toShip: number;
  /** Booked classes still to start today. */
  classesToday: number;
  /** People booked into those classes. */
  peopleToday: number;
  /** Unread team messages. */
  unread: number;
  /** Posts that didn't go out. */
  postsFailed: number;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "a", "a and b", "a, b and c". */
export function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The parts of the day, the things that need doing first. */
export function dayParts(facts: DayFacts): string[] {
  const parts: string[] = [];
  if (facts.toShip > 0) parts.push(`${plural(facts.toShip, "order", "orders")} to pack`);
  if (facts.toAnswer > 0) parts.push(`${plural(facts.toAnswer, "person", "people")} to answer`);
  if (facts.classesToday > 0) {
    parts.push(
      facts.peopleToday > 0
        ? `${plural(facts.peopleToday, "person", "people")} coming to ${plural(
            facts.classesToday,
            "class",
            "classes",
          )}`
        : plural(facts.classesToday, "class", "classes"),
    );
  }
  if (facts.postsFailed > 0) {
    parts.push(`${plural(facts.postsFailed, "post", "posts")} that didn't go out`);
  }
  if (facts.unread > 0) parts.push(plural(facts.unread, "new message", "new messages"));
  return parts;
}

/** "You have 3 orders to pack and 2 people to answer." or a quiet day's line. */
export function daySentence(facts: DayFacts): string {
  const parts = dayParts(facts);
  if (parts.length === 0) return "A quiet day. Nothing is waiting on you.";
  return `You have ${joinWords(parts)}.`;
}

/** How long someone has waited, in plain words: "5 minutes", "3 hours", "2 days". */
export function waitedFor(since: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return plural(minutes, "minute", "minutes");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, "hour", "hours");
  return plural(Math.floor(hours / 24), "day", "days");
}
