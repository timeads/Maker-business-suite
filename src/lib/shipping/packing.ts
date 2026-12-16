/**
 * Which items go in which box, when an order is packed in several. Pure:
 * no network, no database. The rules follow the bench: every unit is in
 * exactly one box unless a person deliberately leaves it out.
 */

export type PackLine = {
  id: string;
  /** How many are going in this purchase. */
  qty: number;
  /** One unit's weight in tenths of an ounce, when the shop knows it. */
  tenthOz: number | null;
};

/** Units of each line in one box, by line id. */
export type Alloc = Record<string, number>;

export const emptyAlloc = (lines: PackLine[]): Alloc =>
  Object.fromEntries(lines.map((line) => [line.id, 0]));

export const fullAlloc = (lines: PackLine[]): Alloc =>
  Object.fromEntries(lines.map((line) => [line.id, line.qty]));

const held = (alloc: Alloc, id: string) => alloc[id] ?? 0;

/**
 * Puts `count` of a line in one box. Extra units come out of whichever other
 * boxes hold the most; units taken out go to the next box, so nothing is left
 * unpacked by accident.
 */
export function setQty(allocs: Alloc[], line: PackLine, box: number, count: number): Alloc[] {
  if (box < 0 || box >= allocs.length) return allocs;
  const wanted = Math.max(0, Math.min(line.qty, Math.round(Number(count) || 0)));
  const next = allocs.map((alloc) => ({ ...alloc }));
  let diff = wanted - held(next[box], line.id);
  next[box][line.id] = wanted;
  if (diff > 0) {
    const others = next
      .map((alloc, index) => ({ alloc, index }))
      .filter((entry) => entry.index !== box)
      .sort((a, b) => held(b.alloc, line.id) - held(a.alloc, line.id));
    for (const { alloc } of others) {
      const take = Math.min(diff, held(alloc, line.id));
      alloc[line.id] = held(alloc, line.id) - take;
      diff -= take;
      if (diff === 0) break;
    }
  } else if (diff < 0 && next.length > 1) {
    const to = next[(box + 1) % next.length];
    to[line.id] = held(to, line.id) - diff;
  }
  return next;
}

/** A box is taken away: what was in it goes to the box before it. */
export function withoutBox(allocs: Alloc[], index: number): Alloc[] {
  if (allocs.length <= 1 || index < 0 || index >= allocs.length) return allocs;
  const next = allocs.map((alloc) => ({ ...alloc }));
  const [gone] = next.splice(index, 1);
  const to = next[Math.max(0, index - 1)];
  for (const [id, count] of Object.entries(gone)) to[id] = held(to, id) + count;
  return next;
}

/**
 * Shares items between boxes so they weigh about the same while each item
 * stays in one box where it can (the owner's say: two cones of one yarn go
 * in the same box, which is easier to pick and pack than a strict deal).
 * Items go heaviest first, each whole into the lightest box; one is only
 * split when it alone would carry a box well past its share, and then only
 * the part past that share moves on. A box left empty takes half of the
 * item with the most units. A unit with no weight on file counts as one.
 */
export function packTogether(
  items: { id: string; qty: number; weight: number | null | undefined }[],
  boxes: number,
): Record<string, number>[] {
  const count = Math.max(1, boxes);
  const out: Record<string, number>[] = Array.from({ length: count }, () => ({}));
  const load = out.map(() => 0);
  const each = (item: { weight: number | null | undefined }) =>
    item.weight && item.weight > 0 ? item.weight : 1;
  const real = items.filter((item) => item.qty > 0);
  const target = real.reduce((sum, item) => sum + item.qty * each(item), 0) / count;
  const put = (box: number, id: string, units: number, weight: number) => {
    out[box][id] = (out[box][id] ?? 0) + units;
    load[box] += units * weight;
  };
  const ordered = [...real].sort((a, b) => b.qty * each(b) - a.qty * each(a));
  for (const item of ordered) {
    const weight = each(item);
    let left = item.qty;
    while (left > 0) {
      const box = load.indexOf(Math.min(...load));
      // Whole, unless that runs more than half a unit past the box's share.
      if (load[box] + left * weight <= target + weight / 2) {
        put(box, item.id, left, weight);
        break;
      }
      const room = Math.max(1, Math.min(left, Math.round((target - load[box]) / weight)));
      put(box, item.id, room, weight);
      left -= room;
    }
  }
  // No box goes empty while another holds more than one of something.
  for (let box = 0; box < count; box++) {
    if (Object.keys(out[box]).length > 0) continue;
    let best: { from: number; id: string; units: number } | null = null;
    out.forEach((alloc, from) => {
      for (const [id, units] of Object.entries(alloc)) {
        if (units > 1 && (!best || units > best.units)) best = { from, id, units };
      }
    });
    if (!best) break;
    const { from, id, units } = best as { from: number; id: string; units: number };
    const moving = Math.floor(units / 2);
    out[from][id] = units - moving;
    out[box][id] = moving;
  }
  return out;
}

/** "Split evenly" on the order page: see `packTogether`. */
export function splitEvenly(lines: PackLine[], boxes: number): Alloc[] {
  const shared = packTogether(
    lines.map((line) => ({ id: line.id, qty: line.qty, weight: line.tenthOz })),
    boxes,
  );
  return shared.map((alloc) => ({ ...emptyAlloc(lines), ...alloc }));
}

/** How many of a line are in no box at all. */
export const notInBox = (allocs: Alloc[], line: PackLine) =>
  line.qty - allocs.reduce((sum, alloc) => sum + held(alloc, line.id), 0);

export const unitsIn = (alloc: Alloc, lines: PackLine[]) =>
  lines.reduce((sum, line) => sum + held(alloc, line.id), 0);

/** Box weights can follow their contents only when every item has a weight. */
export const weightsKnown = (lines: PackLine[]) =>
  lines.length > 0 && lines.every((line) => line.tenthOz !== null && line.tenthOz > 0);

/** What a box's contents weigh, in tenths of an ounce. Call only when `weightsKnown`. */
export const contentsTenthOz = (alloc: Alloc, lines: PackLine[]) =>
  lines.reduce((sum, line) => sum + held(alloc, line.id) * (line.tenthOz ?? 0), 0);
