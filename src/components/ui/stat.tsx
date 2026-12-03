import { cn } from "@/lib/utils";

/**
 * A key figure: a short label, the number, and a line under it. One look
 * everywhere (Money, Stock, Bookings, the help desk, Shipping): the label
 * small and umber, the number 24px bold with even figures, the note small.
 * `tone` colours the number only when it carries news (late, short, good),
 * and `badge` puts a status beside the label, always with words.
 */
export type StatTone = "bad" | "warn" | "good" | "muted";

const TONE: Record<StatTone, string> = {
  bad: "text-brick",
  warn: "text-ochre-text",
  good: "text-mint-ink",
  muted: "text-muted-foreground",
};

export function Stat({
  label,
  value,
  note,
  tone,
  badge,
  plain = false,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: StatTone | null;
  badge?: React.ReactNode;
  /** No box around it: for a figure that sits inside a card on its own. */
  plain?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1",
        !plain && "border-border bg-card rounded-lg border px-4 py-3",
        className,
      )}
    >
      <dt className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-label text-text-2">{label}</span>
        {badge}
      </dt>
      <dd className={cn("text-figure tabular-nums", tone && TONE[tone])}>{value}</dd>
      {note && <dd className="text-meta text-muted-foreground">{note}</dd>}
    </div>
  );
}

/**
 * A row of key figures. Two across on a phone, up to `cols` on a wide
 * screen; the figures are a description list, so a screen reader reads each
 * label with its number.
 */
export function StatGrid({
  children,
  cols = 4,
  className,
}: {
  children: React.ReactNode;
  cols?: 2 | 3 | 4 | 5 | 6;
  className?: string;
}) {
  const wide = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-3",
    4: "sm:grid-cols-2 lg:grid-cols-4",
    5: "sm:grid-cols-3 lg:grid-cols-5",
    6: "sm:grid-cols-3 lg:grid-cols-6",
  }[cols];
  return <dl className={cn("grid grid-cols-2 gap-3", wide, className)}>{children}</dl>;
}
