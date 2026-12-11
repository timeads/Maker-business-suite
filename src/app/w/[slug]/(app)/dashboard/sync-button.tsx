"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui/submit-button";
import { syncMoneyNow, type ConnectionState } from "../connections/actions";

const small = "max-w-64 text-right text-meta";

/** "Sync now" on Money: reads the shop and the books without a trip to Connections. */
export function MoneySyncButton({ slug, lastRead }: { slug: string; lastRead: string | null }) {
  const [state, action] = useActionState<ConnectionState, FormData>(
    syncMoneyNow.bind(null, slug),
    {},
  );
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <SubmitButton variant="outline" size="sm" pendingText="Starting…">
        Sync now
      </SubmitButton>
      {state.error ? (
        <span role="alert" className={`text-brick ${small}`}>
          {state.error}
        </span>
      ) : state.message ? (
        <span className={`text-muted-foreground ${small}`}>{state.message}</span>
      ) : (
        lastRead && <span className={`text-muted-foreground ${small}`}>{lastRead}</span>
      )}
    </form>
  );
}
