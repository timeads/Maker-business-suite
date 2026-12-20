"use client";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { CHECK_LABELS, type Grade } from "@/lib/social/grade";

/**
 * What "Grade this caption" found, under the caption box. Read only: "Use
 * this" puts a fix's words into the caption box for the person to keep or
 * change; nothing is saved until they save the post.
 */

const tone = (score: number): BadgeTone => (score >= 8 ? "good" : score >= 6 ? "waiting" : "bad");
const verdict = (score: number) =>
  score >= 9
    ? "Ready to go"
    : score >= 8
      ? "Strong"
      : score >= 7
        ? "Good"
        : score >= 5
          ? "Could be stronger"
          : "Needs work";

export function CaptionGrade({
  grade,
  stale,
  caption,
  onUse,
  onClose,
}: {
  grade: Grade;
  /** The caption has changed since it was graded. */
  stale: boolean;
  caption: string;
  onUse: (current: string, replacement: string) => void;
  onClose: () => void;
}) {
  const failed = grade.checks.filter((check) => !check.pass);
  return (
    <section
      aria-label="Caption grade"
      className="border-border bg-card flex flex-col gap-4 rounded-2xl border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <span className="text-figure tabular-nums">{grade.overall.toFixed(1)}</span>
          <span className="text-muted-foreground text-sm">out of 10</span>
          <Badge tone={tone(grade.overall)}>{verdict(grade.overall)}</Badge>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Hide the grade
        </Button>
      </div>
      {stale && (
        <p className="text-ochre-text text-sm">
          You&apos;ve changed the caption since this grade. Grade it again to see where it stands.
        </p>
      )}
      <p className="text-muted-foreground text-sm">
        {grade.hookKind
          ? `It opens with “${grade.hookKind}”. `
          : "It doesn't open with a clear hook yet. "}
        The opening line counts for half the score.
        {grade.voiceSkipped
          ? " “Sounds like you” is left out until there's a brand voice, house style or earlier posts to compare with."
          : ""}
      </p>

      {grade.fixes.length > 0 && (
        <div className="flex flex-col gap-3">
          <h4 className="text-sm font-semibold">What would help most</h4>
          <ol className="flex flex-col gap-3">
            {grade.fixes.map((fix, index) => {
              const usable = Boolean(
                fix.current && fix.replacement && caption.includes(fix.current),
              );
              return (
                <li key={index} className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">
                    {index + 1}. {fix.title}
                  </span>
                  {fix.current && (
                    <span className="font-read text-muted-foreground">Now: “{fix.current}”</span>
                  )}
                  {fix.why && <span>{fix.why}</span>}
                  <span>{fix.fix}</span>
                  {fix.replacement && <span className="font-read">Try: “{fix.replacement}”</span>}
                  {usable && (
                    <span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onUse(fix.current, fix.replacement)}
                      >
                        Use this
                      </Button>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <TableScroll>
        <Table>
          <thead>
            <tr>
              <Th>What was marked</Th>
              <Th numeric>Score</Th>
              <Th>Note</Th>
            </tr>
          </thead>
          <tbody>
            {grade.scores.map((score) => (
              <tr key={score.id}>
                <Td>
                  {score.label}
                  <span className="text-muted-foreground">
                    {" "}
                    · {Math.round(score.weight * 100)}%
                  </span>
                </Td>
                <Td numeric>{score.score}/10</Td>
                <Td className="text-muted-foreground">{score.note}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </TableScroll>

      <div className="flex flex-col gap-2 text-sm">
        <h4 className="font-semibold">Checks</h4>
        {failed.length === 0 ? (
          <p className="text-muted-foreground">Every check passed.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {failed.map((check) => (
              <li key={check.id} className="flex flex-wrap items-center gap-2">
                <Badge tone="waiting">Worth a look</Badge>
                <span>{CHECK_LABELS[check.id]}</span>
                {check.detail && <span className="text-muted-foreground">{check.detail}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground text-xs">
          Each check that doesn&apos;t pass takes half a point off. They&apos;re what tends to read
          well on social; where your house style says otherwise, follow your house style.
        </p>
      </div>
    </section>
  );
}
