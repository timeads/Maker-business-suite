import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ReviewState, VideoChecks } from "@/lib/social/reel/checks";
import { FINDING_KINDS } from "@/lib/social/reel/reviewer";
import { CheckAgainForm, MissedForm } from "./reel-forms";

const REVIEW_STATE: Record<ReviewState["state"], { words: string; tone: BadgeTone }> = {
  none: { words: "Not checked yet", tone: "closed" },
  waiting: { words: "Being checked", tone: "waiting" },
  passed: { words: "Nothing found", tone: "good" },
  failed: { words: "Look at this", tone: "bad" },
  broken: { words: "Couldn't be checked", tone: "bad" },
  changed: { words: "Changed since its check", tone: "waiting" },
};

function Row({
  name,
  badge,
  children,
}: {
  name: string;
  badge: { words: string; tone: BadgeTone };
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{name}</span>
        <Badge tone={badge.tone}>{badge.words}</Badge>
      </div>
      {children}
    </li>
  );
}

const Points = ({ lines }: { lines: string[] }) => (
  <ul className="list-disc pl-5">
    {lines.map((line) => (
      <li key={line}>{line}</li>
    ))}
  </ul>
);

/** What the three checks say about a video made from an app. They only tell; a person decides. */
export function VideoChecksCard({
  slug,
  postId,
  checks,
  canAsk,
}: {
  slug: string;
  postId: string;
  checks: VideoChecks;
  /** The post hasn't gone out and the person may change things. */
  canAsk: boolean;
}) {
  const { review, repeat, technical } = checks;
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h3">Checks on this video</CardTitle>
        <CardDescription>
          They point things out; you decide. Claude looks at stills and the words, and can&apos;t
          hear the sound, so have a listen before you post it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-border flex flex-col divide-y">
          <Row
            name="Picture and sound"
            badge={
              technical ? { words: "Passed", tone: "good" } : { words: "Not checked", tone: "bad" }
            }
          />
          <Row name="Claude's look" badge={REVIEW_STATE[review.state]}>
            {review.state === "failed" && (
              <Points lines={review.findings.map((f) => `${FINDING_KINDS[f.kind]}: ${f.what}`)} />
            )}
            {review.state === "broken" && review.problem && <p>{review.problem}</p>}
            {review.state === "changed" && (
              <p>The video or its words changed after they were checked.</p>
            )}
            {review.missed && review.state === "passed" && (
              <p>You said it missed: {review.missed}</p>
            )}
            {canAsk && ["none", "broken", "changed"].includes(review.state) && (
              <CheckAgainForm slug={slug} postId={postId} first={review.state === "none"} />
            )}
            {review.state === "passed" && review.id && !review.missed && canAsk && (
              <MissedForm slug={slug} postId={postId} reviewId={review.id} />
            )}
          </Row>
          <Row
            name="Repeats and each place's rules"
            badge={
              repeat.length === 0
                ? { words: "Nothing found", tone: "good" }
                : { words: "Look at this", tone: "waiting" }
            }
          >
            {repeat.length > 0 && <Points lines={repeat} />}
          </Row>
        </ul>
      </CardContent>
    </Card>
  );
}

/** The same in a few words, for a list. */
export function checksInShort(checks: VideoChecks): { words: string; tone: BadgeTone } {
  const { state, findings, missed } = checks.review;
  if (state === "waiting") return REVIEW_STATE.waiting;
  if (state !== "passed" && state !== "failed") return REVIEW_STATE[state];
  const count =
    findings.length + checks.repeat.length + (missed ? 1 : 0) + (checks.technical ? 0 : 1);
  if (count === 0) return { words: "Passed its checks", tone: "good" };
  return { words: `${count} thing${count === 1 ? "" : "s"} to look at`, tone: "waiting" };
}
