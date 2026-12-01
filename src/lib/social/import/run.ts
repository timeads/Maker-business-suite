import { ASSET_TYPES } from "../asset-limits";
import type { FileKind } from "./manifest";

/**
 * The pure parts of a library run in the browser: telling what a fetched
 * file really is from its first bytes, the words for each way a file can
 * fail, batching, the tally, what to try again, and matching files picked
 * from the computer to the rows still left. The server checks every file
 * again after it arrives; these only decide what's worth sending.
 */

/** Files per batch: each batch is one upload start, one check and one filing. */
export const BATCH_SIZE = 4;
/** How long the browser waits for one file before giving up on it. */
export const FETCH_TIMEOUT_MS = 120_000;

/** What a file's first bytes say it is, among the kinds the library takes. */
export function sniffType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return "image/png";
  // MP4 and MOV: a box called "ftyp" four bytes in, then the brand.
  if (bytes.length >= 12) {
    const box = String.fromCharCode(...bytes.slice(4, 8));
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    if (box === "ftyp") return brand === "qt  " ? "video/quicktime" : "video/mp4";
    // Older MOV files can start with other boxes.
    if (["moov", "mdat", "wide", "free", "skip"].includes(box)) return "video/quicktime";
  }
  return null;
}

export type Failure =
  | { why: "blocked" }
  | { why: "gone" }
  | { why: "status"; status: number }
  | { why: "timeout" }
  | { why: "type" }
  | { why: "kind" }
  | { why: "size"; bytes: number }
  | { why: "upload" }
  | { why: "refused" }
  | { why: "not_filed" };

/** A failure in plain words. */
export function failureWords(failure: Failure, kind: FileKind): string {
  switch (failure.why) {
    case "blocked":
      return "Your browser couldn't read it from its address. The site may not share its files with other sites, or the connection dropped.";
    case "gone":
      return "It isn't at its address any more.";
    case "status":
      return `Its address answered with an error (${failure.status}).`;
    case "timeout":
      return "It took too long to download.";
    case "type":
      return "It isn't a JPEG, PNG, MP4 or MOV file once downloaded.";
    case "kind":
      return kind === "image"
        ? "The list says it's a photo, but the file is a video."
        : "The list says it's a video, but the file is a photo.";
    case "size":
      return `It's ${(failure.bytes / 1024 / 1024).toFixed(0)} MB, over the ${kind === "video" ? "50 MB video" : "8 MB photo"} limit.`;
    case "upload":
      return "It didn't upload. Check your connection and try again.";
    case "refused":
      return "It arrived, but the check on our side didn't pass it (its type or size).";
    case "not_filed":
      return "It arrived, but its tags, folder or project weren't filed. Try again to finish it.";
  }
}

/** Whether "Pick these files from your computer" can help with this failure. */
export const pickable = (failure: Failure): boolean =>
  ["blocked", "gone", "status", "timeout"].includes(failure.why);

/** Reads a fetch's answer into a failure, or null when it can be used. */
export function answerFailure(status: number): Failure | null {
  if (status >= 200 && status < 300) return null;
  if (status === 404 || status === 410) return { why: "gone" };
  return { why: "status", status };
}

/** Checks a downloaded file: what its bytes are, and that it's the kind and size the list said. */
export function checkFetched(
  kind: FileKind,
  head: Uint8Array,
  size: number,
): { type: string } | { failure: Failure } {
  const type = sniffType(head);
  if (!type) return { failure: { why: "type" } };
  if (!type.startsWith(kind)) return { failure: { why: "kind" } };
  if (!(size > 0) || size > ASSET_TYPES[type].max) {
    return { failure: { why: "size", bytes: size } };
  }
  return { type };
}

export type Status =
  | { state: "waiting" }
  | { state: "working" }
  | { state: "done"; taken: "photo" | "list" | "none" }
  | { state: "already" }
  | { state: "failed"; failure: Failure };

export type Tally = {
  total: number;
  waiting: number;
  done: number;
  already: number;
  failed: number;
};

export function tally(statuses: Map<string, Status>): Tally {
  const out: Tally = { total: statuses.size, waiting: 0, done: 0, already: 0, failed: 0 };
  for (const status of statuses.values()) {
    if (status.state === "waiting" || status.state === "working") out.waiting += 1;
    else if (status.state === "done") out.done += 1;
    else if (status.state === "already") out.already += 1;
    else out.failed += 1;
  }
  return out;
}

/** The next batch: the first `size` ids still waiting, in the run's order. */
export function nextBatch(
  order: string[],
  statuses: Map<string, Status>,
  size = BATCH_SIZE,
): string[] {
  const batch: string[] = [];
  for (const id of order) {
    if (statuses.get(id)?.state === "waiting") batch.push(id);
    if (batch.length >= size) break;
  }
  return batch;
}

/** "Try these again": every failed file goes back to waiting; nothing else changes. */
export function retryFailed(
  statuses: Map<string, Status>,
  only?: Set<string>,
): Map<string, Status> {
  const next = new Map(statuses);
  for (const [id, status] of statuses) {
    if (status.state === "failed" && (!only || only.has(id))) next.set(id, { state: "waiting" });
  }
  return next;
}

/** The failed ids a picked file could stand in for. */
export function pickableIds(statuses: Map<string, Status>): string[] {
  return [...statuses]
    .filter(([, status]) => status.state === "failed" && pickable(status.failure))
    .map(([id]) => id);
}

const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * Matches files picked from the computer to rows still left, by file name
 * (capitals don't matter). A name two rows share, or two picked files share,
 * can't be told apart and is left for the person.
 */
export function matchPickedFiles(
  rows: { sourceId: string; fileName: string }[],
  picked: { name: string }[],
): { matched: { sourceId: string; index: number }[]; unmatched: string[]; unclear: string[] } {
  const rowsByName = new Map<string, string[]>();
  for (const row of rows) {
    const key = nameKey(row.fileName);
    if (!key) continue;
    rowsByName.set(key, [...(rowsByName.get(key) ?? []), row.sourceId]);
  }
  const pickedCount = new Map<string, number>();
  for (const file of picked) {
    const key = nameKey(file.name);
    pickedCount.set(key, (pickedCount.get(key) ?? 0) + 1);
  }
  const matched: { sourceId: string; index: number }[] = [];
  const unmatched: string[] = [];
  const unclear = new Set<string>();
  picked.forEach((file, index) => {
    const key = nameKey(file.name);
    const ids = rowsByName.get(key);
    if (!ids) unmatched.push(file.name);
    else if (ids.length > 1 || (pickedCount.get(key) ?? 0) > 1) unclear.add(file.name);
    else matched.push({ sourceId: ids[0], index });
  });
  return { matched, unmatched, unclear: [...unclear] };
}

/** Where a file's "taken" time came from, in words for the results list. */
export function takenWords(
  taken: "photo" | "list" | "none",
  from: "taken" | "added" | null,
): string {
  if (taken === "photo") return "Taken time read from the photo itself";
  if (taken === "list") {
    return from === "added"
      ? "No taken time in the photo or the list, so it's ordered by when it was added to the old app"
      : "Taken time from your list";
  }
  return "No taken time, so it's ordered by when it arrived here";
}

/** "3.4 GB", "12 MB", "640 KB". */
export function sizeWords(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
