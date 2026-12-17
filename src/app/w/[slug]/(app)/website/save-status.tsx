"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SaveState } from "./use-autosave";

/** "Saving…" / "Saved" / what went wrong, beside a form that saves by itself. */
export function SaveStatus({
  state,
  onRetry,
  className,
}: {
  state: SaveState;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <span
      role={state.kind === "error" ? "alert" : "status"}
      aria-live="polite"
      className={cn("text-meta flex min-h-8 flex-wrap items-center gap-2", className)}
    >
      {state.kind === "saving" && <span className="text-muted-foreground">Saving…</span>}
      {state.kind === "saved" && <span className="text-muted-foreground">Saved</span>}
      {state.kind === "error" && (
        <>
          <span className="text-brick">{state.message}</span>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </>
      )}
    </span>
  );
}
