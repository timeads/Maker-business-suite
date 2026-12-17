/**
 * Pure. How the Pieces list changes on screen before the server agrees:
 * a move (drag or the up / down buttons) and the one "top of the page" piece.
 */

/** The list with the item at `from` moved to `to` (both 0-based, clamped). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const list = items.slice();
  if (from < 0 || from >= list.length) return list;
  const target = Math.max(0, Math.min(list.length - 1, to));
  if (target === from) return list;
  const [item] = list.splice(from, 1);
  list.splice(target, 0, item);
  return list;
}

/**
 * Ticking "Show at the top of the page" on one piece unticks it on every
 * other, as the database does; unticking touches only that piece.
 */
export function setHero<T extends { id: string; hero: boolean }>(
  items: readonly T[],
  id: string,
  hero: boolean,
): T[] {
  return items.map((item) =>
    item.id === id
      ? item.hero === hero
        ? item
        : { ...item, hero }
      : hero && item.hero
        ? { ...item, hero: false }
        : item,
  );
}
