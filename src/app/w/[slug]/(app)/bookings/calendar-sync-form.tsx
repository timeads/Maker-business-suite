"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { syncCalendarNow } from "./calendar-actions";

/** Asks for the calendar to be brought up to date now rather than in a few minutes. */
export function CalendarSyncForm({ slug }: { slug: string }) {
  const [state, action] = useActionState(syncCalendarNow.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <SubmitButton variant="outline" pendingText="Asking…" className="w-fit">
        Sync now
      </SubmitButton>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </form>
  );
}
