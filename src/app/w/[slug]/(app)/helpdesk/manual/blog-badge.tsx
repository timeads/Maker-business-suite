import { Badge } from "@/components/ui/badge";
import type { BlogState } from "@/lib/helpdesk/help-centre/blog";

const WORDS: Record<
  Exclude<BlogState["kind"], "not_sent">,
  { tone: "good" | "waiting" | "bad" | "closed"; words: string }
> = {
  on_blog: { tone: "good", words: "On your blog" },
  changed: { tone: "waiting", words: "Changed since it went to your blog" },
  waiting: { tone: "waiting", words: "On its way to your blog" },
  failed: { tone: "bad", words: "Didn't reach your blog" },
  hidden: { tone: "closed", words: "Hidden on your blog" },
  to_hide: { tone: "waiting", words: "Unpublished here, still on your blog" },
};

/** Where an article stands with the shop's blog, in words. Nothing when it never went. */
export function BlogBadge({ state }: { state: BlogState }) {
  if (state.kind === "not_sent") return null;
  const { tone, words } = WORDS[state.kind];
  return <Badge tone={tone}>{words}</Badge>;
}
