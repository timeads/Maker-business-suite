"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui/submit-button";
import { syncMoneyNow, type ConnectionState } from "../connections/actions";

/**
 * "Sync now" on Money: reads the shop and the books without a trip to
 * Connections. The note sits on one line beside the button: when each was
 * last read, then what the press did.
 */
export function MoneySyncButton({ slug, lastRead }: { slug: string; lastRead: string | null }) {
  const [state, action] = useActionState<ConnectionState, FormData>(
    syncMoneyNow.bind(null, slug),
    {},
  );
  return (
    <form action={action} className="flex items-center gap-3">
      {state.error ? (
        <span role="alert" className="text-meta text-brick max-w-72 text-right">
          {state.error}
        </span>
      ) : state.message ? (
        <span className="text-meta text-muted-foreground max-w-72 text-right">{state.message}</span>
      ) : (
        lastRead && (
          <span className="text-meta text-muted-foreground hidden whitespace-nowrap sm:inline">
            {lastRead}
          </span>
        )
      )}
      <SubmitButton variant="outline" size="sm" pendingText="Starting…">
        Sync now
      </SubmitButton>
    </form>
  );
}
