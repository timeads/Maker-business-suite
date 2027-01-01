import type { SupabaseClient } from "@supabase/supabase-js";

/** How long a file stays in the Trash. The database holds the same number (purge_social_trash). */
export const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** Where a file is shown, as `social_asset_uses` counts it. */
export type AssetUse = { asset_id: string; posts: number; emails: number; settings: number };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const files = (n: number) => count(n, "file");

export const inUse = (use: AssetUse | undefined) =>
  Boolean(use && use.posts + use.emails + use.settings > 0);

/** "2 posts and 1 email", or nothing when a file isn't shown anywhere. */
export function usedIn(use: AssetUse | undefined): string {
  if (!use) return "";
  const parts = [
    use.posts ? count(use.posts, "post") : "",
    use.emails ? count(use.emails, "email") : "",
    use.settings ? count(use.settings, "setting") : "",
  ].filter(Boolean);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** What to ask before files go to the Trash; nothing when there is nothing to say. */
export function trashQuestion(uses: AssetUse[], logos: number): string {
  const used = uses.filter(inUse);
  const lines: string[] = [];
  if (used.length > 0) {
    lines.push(
      uses.length === 1
        ? `This file is used in ${usedIn(used[0])}. It stays there, but leaves your library.`
        : `${used.length} of these ${uses.length} files are used in a post, an email or a setting. They stay there, but leave your library.`,
    );
  }
  if (logos > 0) {
    lines.push(
      `${logos === 1 ? "One is" : `${logos} are`} tagged as your logo, so it may disappear from packing slips, purchase orders and new designs.`,
    );
  }
  return lines.length > 0 ? `${lines.join("\n\n")}\n\nMove to the Trash?` : "";
}

/** How many days a file has left, from 30 down to 0 (due). */
export function daysLeft(trashedAt: string, now = Date.now()): number {
  const left = Math.ceil((new Date(trashedAt).getTime() + TRASH_DAYS * DAY - now) / DAY);
  return Math.min(TRASH_DAYS, Math.max(0, left));
}

/** The line under a file in the Trash. */
export function trashNote(trashedAt: string, use: AssetUse | undefined, now = Date.now()): string {
  if (inUse(use)) return `Kept: used in ${usedIn(use)}`;
  const left = daysLeft(trashedAt, now);
  return left === 0 ? "Goes today" : `${count(left, "day")} left`;
}

/** What to say after "Delete for good", which leaves out what is still in use. */
export function deletedNote(asked: number, gone: number): string {
  const kept = asked - gone;
  if (kept <= 0) return `${files(gone)} deleted for good.`;
  const why = `${files(kept)} ${kept === 1 ? "is" : "are"} still used somewhere, so ${kept === 1 ? "it was" : "they were"} kept.`;
  return gone > 0 ? `${files(gone)} deleted for good. ${why}` : why;
}

/** The worker's hourly look: what has been in the Trash long enough goes. */
export async function purgeSocialTrash(admin: SupabaseClient): Promise<number> {
  const { data, error } = await admin.rpc("purge_social_trash", { p_limit: 200 });
  if (error) throw new Error(`Could not empty the Assets trash: ${error.message}`);
  return Number(data ?? 0);
}

/** Takes files out of storage whose rows are gone from Assets. */
export async function removeQueuedAssets(admin: SupabaseClient): Promise<number> {
  const { data, error } = await admin.rpc("claim_social_file_removals", { p_limit: 100 });
  if (error) throw new Error(`Could not claim assets to remove: ${error.message}`);
  const paths = ((data ?? []) as unknown[]).map(String).filter(Boolean);
  if (paths.length === 0) return 0;
  const { error: removeError } = await admin.storage.from("social").remove(paths);
  if (removeError) throw new Error(`Could not remove assets: ${removeError.message}`);
  const { error: doneError } = await admin.rpc("finish_social_file_removals", { p_paths: paths });
  if (doneError) throw new Error(`Could not clear removed assets: ${doneError.message}`);
  return paths.length;
}
