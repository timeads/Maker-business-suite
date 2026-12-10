"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { removeShipmentByHand } from "./by-hand-actions";

/** On a shipment made by hand: what it is, and a way to take it away while nothing has gone. */
export function ByHandNote({
  slug,
  id,
  removable,
}: {
  slug: string;
  id: string;
  removable: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, startRemove] = useTransition();
  return (
    <div className="bg-note flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3.5 py-2.5 text-sm">
      <span className="min-w-0 flex-1">
        Made by hand, not a shop order. Nothing about it goes to your shop, and it doesn&apos;t
        count as a sale.
      </span>
      {removable && !asking && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(true)}>
          Remove this shipment
        </Button>
      )}
      {removable && asking && (
        <span className="flex items-center gap-2">
          <Button
            type="button"
            variant="dark"
            size="sm"
            disabled={removing}
            onClick={() =>
              startRemove(async () => {
                const result = await removeShipmentByHand(slug, id).catch((thrown) => {
                  if (thrown && typeof thrown === "object" && "digest" in thrown) throw thrown;
                  return { error: "We couldn't remove that just now. Try again." };
                });
                if (result?.error) setError(result.error);
              })
            }
          >
            {removing ? "Removing…" : "Yes, remove it"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(false)}>
            Keep it
          </Button>
        </span>
      )}
      {error && (
        <p role="alert" className="text-brick w-full">
          {error}
        </p>
      )}
    </div>
  );
}
