import { createHash } from "node:crypto";
import type { BlogPost } from "./blog";

/**
 * What a post holds that we keep in step: its title, words, excerpt and
 * search line. Kept with each send, and worked out again on read, so a page
 * can say "changed since it went" without asking the shop.
 */
export function blogFingerprint(
  post: Pick<BlogPost, "title" | "body" | "summary" | "description">,
) {
  return createHash("sha256")
    .update(JSON.stringify([post.title, post.body, post.summary, post.description]))
    .digest("hex");
}
