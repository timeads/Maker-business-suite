"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { addStory, postAgain, type FormatState } from "./format-actions";

/** "Add a Story": the Story beside this post, made from it. */
export function AddStoryForm({ slug, postId }: { slug: string; postId: string }) {
  const [state, action] = useActionState<FormatState, FormData>(
    addStory.bind(null, slug, postId),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      <div>
        <SubmitButton variant="outline" pendingText="Making the Story…">
          Add a Story
        </SubmitButton>
      </div>
      <FormMessage>{state.error}</FormMessage>
    </form>
  );
}

/** "Post it again": the same pictures with fresh words from Claude, as a draft. */
export function PostAgainForm({
  slug,
  postId,
  label = "Post it again",
}: {
  slug: string;
  postId: string;
  label?: string;
}) {
  const [state, action] = useActionState<FormatState, FormData>(
    postAgain.bind(null, slug, postId),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      <div>
        <SubmitButton variant="outline" size="sm" pendingText="Writing…">
          {label}
        </SubmitButton>
      </div>
      <FormMessage>{state.error}</FormMessage>
    </form>
  );
}
