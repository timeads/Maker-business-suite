/**
 * Which dates of two workshops run at the same time and can be tied to one
 * room's places. Pure: the page and the action hand it what they read.
 *
 * A pair is one date of each workshop starting at the same moment, neither
 * already sharing its places, neither cancelled or over. Each date is used
 * once, so two dates at one time never both pair with the same other date.
 */
export type ShareDate = {
  id: string;
  starts_at: string;
  ends_at: string;
  seat_group_id: string | null;
};

export function sameTimePairs(
  first: ShareDate[],
  second: ShareDate[],
  now: Date = new Date(),
): [string, string][] {
  const open = (d: ShareDate) => !d.seat_group_id && new Date(d.ends_at) > now;
  const waiting = new Map<number, ShareDate[]>();
  for (const d of second.filter(open)) {
    const at = new Date(d.starts_at).getTime();
    waiting.set(at, [...(waiting.get(at) ?? []), d]);
  }
  const pairs: [string, string][] = [];
  for (const d of [...first.filter(open)].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
    const at = new Date(d.starts_at).getTime();
    const match = waiting.get(at)?.shift();
    if (match && match.id !== d.id) pairs.push([d.id, match.id]);
  }
  return pairs;
}
