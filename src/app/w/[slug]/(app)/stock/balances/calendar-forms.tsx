"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveBillsCalendar, syncBillsCalendarNow } from "./calendar-actions";

/** Which calendar the bills go on; empty switches it off. */
export function BillsCalendarForm({ slug, calendarId }: { slug: string; calendarId: string }) {
  const [state, action] = useActionState(saveBillsCalendar.bind(null, slug), {});
  return (
    <form action={action} className="flex max-w-xl flex-col gap-2">
      <Label htmlFor="bills-calendar-id">Calendar id</Label>
      <Input
        id="bills-calendar-id"
        name="calendar_id"
        defaultValue={calendarId}
        placeholder="c_…@group.calendar.google.com"
        autoComplete="off"
        spellCheck={false}
      />
      <p className="text-meta text-muted-foreground">
        Leave it empty to stop. Events already on the calendar stay as they are.
      </p>
      <SaveButton pendingText="Saving…" className="w-fit">
        Save
      </SaveButton>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </form>
  );
}

/** Asks for the bills calendar to be brought up to date now rather than within the hour. */
export function BillsCalendarSyncForm({ slug }: { slug: string }) {
  const [state, action] = useActionState(syncBillsCalendarNow.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <SubmitButton variant="outline" pendingText="Asking…" className="w-fit">
        Bring it up to date now
      </SubmitButton>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </form>
  );
}
