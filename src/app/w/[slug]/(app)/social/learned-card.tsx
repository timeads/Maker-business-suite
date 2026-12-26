import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MIN_VIDEOS, type Finding, type WhatWorks } from "@/lib/social/reel/learn";
import { timesWords } from "@/lib/social/results";

/** Social → Videos: what the brand's videos from apps show so far. Counted by code, never guessed. */
export function LearnedCard({
  brands,
}: {
  brands: { id: string; name: string; learn: boolean; works: WhatWorks }[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>What works</CardTitle>
        <CardDescription>
          Each video against its account&rsquo;s own usual at the same age, 2 days and then 7.
          Views, saves and shares count for more than likes.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-border flex flex-col divide-y text-sm">
        {brands.map(({ id, name, learn, works }) => (
          <section key={id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
            {brands.length > 1 && <h3 className="font-semibold">{name}</h3>}
            {works.videos < MIN_VIDEOS ? (
              <p>
                {works.videos} of {MIN_VIDEOS} videos have results to compare. Until then everything
                takes turns.
              </p>
            ) : works.better.length + works.worse.length === 0 ? (
              <p>Nothing stands out yet, over {works.videos} videos.</p>
            ) : (
              <>
                <Findings title="Did well" tone="good" found={works.better} />
                <Findings title="Did less well" tone="waiting" found={works.worse} />
                <p className="text-muted-foreground text-xs">
                  Over {works.videos} videos. These are small numbers, so take them as a hint.
                </p>
              </>
            )}
            {!learn && (
              <p className="text-muted-foreground text-xs">
                Learning is switched off, so this doesn&rsquo;t change what Claude makes.
              </p>
            )}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}

function Findings({
  title,
  tone,
  found,
}: {
  title: string;
  tone: "good" | "waiting";
  found: Finding[];
}) {
  if (found.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="font-semibold">{title}</h4>
      <ul className="flex flex-col gap-1.5">
        {found.map((f) => (
          <li key={f.what} className="flex flex-wrap items-center gap-2">
            <Badge tone={tone}>{timesWords(f.times)}</Badge>
            <span>{f.what.charAt(0).toUpperCase() + f.what.slice(1)}</span>
            <span className="text-muted-foreground">{f.videos} videos</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
