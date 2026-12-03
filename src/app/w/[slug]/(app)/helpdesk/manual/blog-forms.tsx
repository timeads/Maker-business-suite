"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { SaveButton } from "@/components/ui/save-button";
import type { ShopBlogConfig } from "@/lib/helpdesk/help-centre/blog";
import { readShopBlog, saveShopBlogSettings, sendToBlog } from "./help-actions";

const hint = "text-muted-foreground font-read text-xs";

/**
 * "Send to your blog": every article that needs it (`which` = "due"), or one.
 * The server works out what goes; this only asks.
 */
export function SendToBlogButton({
  slug,
  which,
  label,
  variant = "default",
}: {
  slug: string;
  which: string;
  label: string;
  variant?: "default" | "outline";
}) {
  const [state, action] = useActionState(sendToBlog.bind(null, slug, which), {});
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <SubmitButton variant={variant} pendingText="Sending…">
        {label}
      </SubmitButton>
      {state.error && <FormMessage>{state.error}</FormMessage>}
      {state.message && <FormMessage kind="success">{state.message}</FormMessage>}
    </form>
  );
}

/** "Read your blog": reads only, so it never changes anything on the shop. */
export function ReadBlogButton({ slug, label }: { slug: string; label: string }) {
  const [state, action] = useActionState(readShopBlog.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <SubmitButton variant="outline" pendingText="Asking…">
        {label}
      </SubmitButton>
      {state.error && <FormMessage>{state.error}</FormMessage>}
      {state.message && <FormMessage kind="success">{state.message}</FormMessage>}
    </form>
  );
}

/** Settings → Help desk → Help centre: which blog, and what a new post carries. */
export function ShopBlogSettingsForm({
  slug,
  config,
  workspaceName,
  shopDomain,
  disabled,
}: {
  slug: string;
  config: ShopBlogConfig;
  workspaceName: string;
  shopDomain: string | null;
  disabled: boolean;
}) {
  const [state, action] = useActionState(saveShopBlogSettings.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <fieldset disabled={disabled} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="blog-handle">Which blog</Label>
          <Input
            id="blog-handle"
            name="blog"
            maxLength={255}
            defaultValue={config.blog}
            placeholder="news"
            autoCapitalize="none"
            spellCheck={false}
          />
          <p className={`${hint} break-words`}>
            The part after /blogs/ in the blog&apos;s address
            {shopDomain ? ` (${shopDomain}/blogs/…)` : ""}. Paste the whole address if that&apos;s
            easier. The blog must already be on your shop.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="blog-author">Author on new posts</Label>
            <Input
              id="blog-author"
              name="author"
              maxLength={60}
              defaultValue={config.author}
              placeholder={workspaceName}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="blog-tags">Tags on new posts</Label>
            <Input
              id="blog-tags"
              name="tags"
              maxLength={450}
              defaultValue={config.tags.join(", ")}
              placeholder="Separate with commas"
            />
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="category_tag"
            value="1"
            defaultChecked={config.category_tag}
            className="mt-0.5"
          />
          <span>
            Also tag a new post with its category
            <span className={`${hint} block`}>
              A post that&apos;s already on your blog keeps its own author and tags.
            </span>
          </span>
        </label>
        <div>
          <SaveButton pendingText="Saving…">Save</SaveButton>
        </div>
      </fieldset>
      {state.error && <FormMessage>{state.error}</FormMessage>}
      {state.message && <FormMessage kind="success">{state.message}</FormMessage>}
    </form>
  );
}
