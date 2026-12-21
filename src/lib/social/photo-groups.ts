/**
 * Sorting loose photos into projects (Social → Projects → Sort your photos).
 * Pure: photos taken close together are one group, and a group that sits in
 * time beside exactly one existing project is offered to that project. A
 * person names each group and presses to file it; nothing is filed by itself.
 */

export type LoosePhoto = { id: string; at: string };
export type PhotoGroup = { ids: string[]; from: string; to: string };
export type ProjectSpan = { id: string; name: string; from: string; to: string };

/** How long a gap between two photos starts a new group, in hours. */
export const GAPS = {
  hours: { hours: 6, words: "A few hours" },
  day: { hours: 30, words: "About a day" },
  week: { hours: 24 * 7, words: "About a week" },
} as const;
export type GapKey = keyof typeof GAPS;
export const DEFAULT_GAP: GapKey = "day";
export const gapOf = (value: string | undefined): GapKey =>
  value && value in GAPS ? (value as GapKey) : DEFAULT_GAP;

/** How many groups one "Name these with Claude" press sends, and photos of each. */
export const MAX_GROUPS = 8;
export const PER_GROUP = 3;

const HOUR = 3_600_000;
const ms = (iso: string) => new Date(iso).getTime();

/**
 * Photos in time order, split wherever the gap between one and the next is
 * longer than `gapHours`. Newest group first; each group's photos oldest first.
 */
export function groupByTime(photos: LoosePhoto[], gapHours: number): PhotoGroup[] {
  const sorted = photos
    .filter((photo) => Number.isFinite(ms(photo.at)))
    .sort((a, b) => ms(a.at) - ms(b.at) || a.id.localeCompare(b.id));
  const groups: PhotoGroup[] = [];
  let current: PhotoGroup | null = null;
  for (const photo of sorted) {
    if (current && ms(photo.at) - ms(current.to) <= gapHours * HOUR) {
      current.ids.push(photo.id);
      current.to = photo.at;
    } else {
      current = { ids: [photo.id], from: photo.at, to: photo.at };
      groups.push(current);
    }
  }
  return groups.reverse();
}

/** Each project's span: its earliest and latest photo. Projects with no photos have none. */
export function projectSpans(
  projects: { id: string; name: string }[],
  photos: { project_id: string; at: string }[],
): ProjectSpan[] {
  const span = new Map<string, { from: string; to: string }>();
  for (const photo of photos) {
    if (!Number.isFinite(ms(photo.at))) continue;
    const now = span.get(photo.project_id);
    if (!now) span.set(photo.project_id, { from: photo.at, to: photo.at });
    else {
      if (ms(photo.at) < ms(now.from)) now.from = photo.at;
      if (ms(photo.at) > ms(now.to)) now.to = photo.at;
    }
  }
  return projects.flatMap((project) => {
    const found = span.get(project.id);
    return found ? [{ ...project, ...found }] : [];
  });
}

/**
 * The one existing project a group sits beside in time (overlapping, or
 * within the gap of it). Two or more: none, never a guess between them.
 */
export function nearbyProject(
  group: PhotoGroup,
  spans: ProjectSpan[],
  gapHours: number,
): ProjectSpan | null {
  const reach = gapHours * HOUR;
  const near = spans.filter(
    (span) => ms(group.from) - ms(span.to) <= reach && ms(span.from) - ms(group.to) <= reach,
  );
  return near.length === 1 ? near[0] : null;
}

/** "Nov 17 – 22, 2026", "Nov 30 – Dec 2, 2026" or "Aug 2, 2026", on the workspace's clocks. */
export function spanWords(from: string, to: string, timeZone: string): string {
  const parts = (iso: string) => {
    const got = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "short",
      day: "numeric",
    }).formatToParts(new Date(iso));
    const part = (type: string) => got.find((p) => p.type === type)?.value ?? "";
    return { year: part("year"), month: part("month"), day: part("day") };
  };
  const a = parts(from);
  const b = parts(to);
  if (a.year === b.year && a.month === b.month && a.day === b.day)
    return `${a.month} ${a.day}, ${a.year}`;
  if (a.year === b.year && a.month === b.month) return `${a.month} ${a.day} – ${b.day}, ${a.year}`;
  if (a.year === b.year) return `${a.month} ${a.day} – ${b.month} ${b.day}, ${a.year}`;
  return `${a.month} ${a.day}, ${a.year} – ${b.month} ${b.day}, ${b.year}`;
}

/** Up to `count` items spread across a list, first and last included. */
export function spreadPick<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  if (count <= 1) return items.slice(0, count);
  const out: T[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(items[Math.round((i * (items.length - 1)) / (count - 1))]);
  }
  return out;
}
