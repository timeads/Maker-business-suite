import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AutopilotRun } from "@/lib/social/reel/autopilot";
import { RUN_STATUS } from "./shared";

type Named = { id: string; name: string };

/** Social → Videos: what Claude is making by itself, and how each one went. It only tells. */
export function AutopilotCard({
  base,
  timezone,
  owner,
  brands,
  going,
  paused,
  runs,
}: {
  base: string;
  timezone: string;
  owner: boolean;
  brands: Named[];
  /** The brands it is switched on for, and those of them that stopped by themselves. */
  going: Named[];
  paused: Named[];
  runs: AutopilotRun[];
}) {
  const slot = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>From Claude</CardTitle>
        <CardDescription>
          {going.length > 0
            ? `Claude makes videos for ${going.map((b) => b.name).join(", ")}. The ones that pass their checks wait in Review for your OK.`
            : "Claude can make videos for you, check them, and leave them in Review for your OK. It's switched off."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {paused.length > 0 && (
          <p className="bg-note rounded-sm px-3 py-2">
            Paused for {paused.map((b) => b.name).join(", ")}: two in a row needed a person. An
            owner can start it again by saving its settings.
          </p>
        )}
        {runs.length > 0 && (
          <ul className="divide-border flex flex-col divide-y">
            {runs.slice(0, 10).map((run) => (
              <li key={run.id} className="flex flex-wrap items-center gap-3 py-2">
                <Badge tone={RUN_STATUS[run.status].tone}>{RUN_STATUS[run.status].words}</Badge>
                <span>For {slot.format(new Date(run.slot_at))}</span>
                {brands.length > 1 && (
                  <span className="text-muted-foreground">
                    {brands.find((b) => b.id === run.brand_id)?.name}
                  </span>
                )}
                {run.tries > 1 && (
                  <span className="text-muted-foreground tabular-nums">Try {run.tries}</span>
                )}
                {run.post_id && (
                  <Link href={`${base}/social/${run.post_id}`} className="text-link">
                    Open the draft
                  </Link>
                )}
                {run.problem && <span className="min-w-0 basis-full">{run.problem}</span>}
                {run.reasons.length > 0 && (
                  <details className="basis-full">
                    <summary className="text-link w-fit cursor-pointer">
                      Why it was tried again
                    </summary>
                    <ul className="mt-1 list-disc pl-5">
                      {run.reasons.map((reason, n) => (
                        <li key={n}>{reason}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {owner && (
          <Link href={`${base}/settings/social/videos`} className="text-link w-fit">
            {going.length > 0 ? "Change how often" : "Set it up"}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}
