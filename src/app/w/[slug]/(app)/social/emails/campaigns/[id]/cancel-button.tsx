"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { cancelCampaign } from "../actions";

export function CancelCampaign({
  slug,
  id,
  scheduled,
}: {
  slug: string;
  id: string;
  scheduled: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <span className="flex flex-col items-end gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => {
          const ask = scheduled
            ? "Cancel this campaign? Nobody will get it."
            : "Cancel this draft?";
          if (!window.confirm(ask)) return;
          setError("");
          start(async () => {
            const answer = await cancelCampaign(slug, id);
            if (answer.error) setError(answer.error);
            else router.refresh();
          });
        }}
      >
        {pending ? "Canceling…" : "Cancel campaign"}
      </Button>
      <FormMessage>{error}</FormMessage>
    </span>
  );
}
