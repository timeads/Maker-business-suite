"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import type { HelpdeskState } from "@/app/w/[slug]/helpdesk/actions";
import { rotateChatIdentitySecret } from "@/app/w/[slug]/helpdesk/chat-settings-actions";

/** Makes the secret the theme signs signed-in customers with (or a new one). */
export function ChatIdentityForm({ slug, hasSecret }: { slug: string; hasSecret: boolean }) {
  const [state, action] = useActionState<HelpdeskState, FormData>(
    rotateChatIdentitySecret.bind(null, slug),
    {},
  );
  return (
    <form
      action={action}
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        if (
          hasSecret &&
          !window.confirm(
            "Make a new secret? The one in your theme stops working straight away, so signed-in customers won't be recognized until you paste the new snippet.",
          )
        ) {
          event.preventDefault();
        }
      }}
    >
      <SubmitButton variant="outline" size="sm" className="w-fit" pendingText="Making it…">
        {hasSecret ? "Make a new secret" : "Make the secret"}
      </SubmitButton>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </form>
  );
}
