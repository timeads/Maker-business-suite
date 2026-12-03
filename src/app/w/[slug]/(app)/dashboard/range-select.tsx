"use client";

import { useRouter } from "next/navigation";

/**
 * The range presets as one list, for phones: picking one goes to the same
 * address its button would. The buttons take over from the md width up.
 */
export function RangeSelect({
  here,
  current,
  options,
}: {
  here: string;
  current: string | null;
  options: { value: string; label: string }[];
}) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2 md:hidden">
      <label htmlFor="money-range" className="text-label text-text-2">
        Range
      </label>
      <select
        id="money-range"
        value={current ?? ""}
        onChange={(event) => {
          if (event.target.value) router.push(`${here}?range=${event.target.value}`);
        }}
        className="border-input bg-card h-9 min-w-0 rounded-sm border px-2 text-sm"
      >
        {!current && (
          <option value="" disabled>
            Pick a range…
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
