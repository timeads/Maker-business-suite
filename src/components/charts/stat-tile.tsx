import { Stat } from "@/components/ui/stat";

/** A headline number: when the data is one value, the number is the chart. */
export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <dl className="contents">
      <Stat plain label={label} value={value} note={note} />
    </dl>
  );
}
