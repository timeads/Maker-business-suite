"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { TimePoint } from "./time-chart";

/**
 * Two amounts side by side for each period: what came in and what went out
 * (Shipping), or revenue and net margin (Money's sales chart). An
 * owner-approved exception to the one-series-colour rule (CLAUDE.md, Money
 * view): the first series is the series colour, the second brick, each named
 * in the legend with words, and every figure is in the tooltip and the table.
 * Both series share the periods, the scale and the ticks; a figure below zero
 * hangs below the zero line.
 */
export type PairedSeries = { name: string; total: string; points: TimePoint[] };

const PLOT_HEIGHT = 200;
const AXIS_BAND = 26;
const TOP = 12;
const LEFT = 52;
const COLOURS = ["var(--chart-1)", "var(--tuft-brick)"] as const;

export function PairedColumns({
  first,
  second,
  ticks,
  differences,
  differenceLabel,
  periodHeading = "Period",
}: {
  first: PairedSeries;
  second: PairedSeries;
  ticks: { value: number; label: string }[];
  /** Per period, the first less the second, written out (a margin). */
  differences?: string[];
  differenceLabel?: string;
  periodHeading?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(280, entry.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const periods = first.points;
  const plotWidth = Math.max(40, width - LEFT - 8);
  const [min, max] = [ticks[0].value, ticks[ticks.length - 1].value];
  const y = (value: number) => TOP + PLOT_HEIGHT - ((value - min) / (max - min)) * PLOT_HEIGHT;
  const band = plotWidth / Math.max(1, periods.length);
  const centre = (index: number) => LEFT + band * index + band / 2;
  // Two bars per period with a hair between them and a gap between periods.
  const barWidth = Math.max(1.5, Math.min(14, (band - 3) / 2));
  const labelEvery = Math.max(1, Math.ceil((periods.length * 46) / plotWidth));

  const bar = (value: number | null, left: number, fill: string, dim: boolean, key: string) => {
    if (!value) return null;
    const zero = y(0);
    const end = y(value);
    const height = Math.max(1, Math.abs(zero - end));
    const radius = Math.min(3, height, barWidth / 2);
    const right = left + barWidth;
    // Rounded at the far end from the zero line: the top for a gain, the
    // bottom for a loss, which hangs below the line.
    const path =
      value > 0
        ? `M${left},${zero} V${end + radius} Q${left},${end} ${left + radius},${end} H${right - radius} Q${right},${end} ${right},${end + radius} V${zero} Z`
        : `M${left},${zero} V${zero + height - radius} Q${left},${zero + height} ${left + radius},${zero + height} H${right - radius} Q${right},${zero + height} ${right},${zero + height - radius} V${zero} Z`;
    return <path key={key} d={path} fill={fill} opacity={dim ? 0.4 : 1} />;
  };

  const series = [first, second];

  return (
    <div className="flex flex-col gap-3">
      <ul className="text-meta flex flex-wrap gap-x-5 gap-y-1" aria-label="What the bars show">
        {series.map((one, index) => (
          <li key={one.name} className="flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block size-3 rounded-sm"
              style={{ background: COLOURS[index] }}
            />
            <span className="font-semibold">{one.name}</span>
            <span className="text-muted-foreground tabular-nums">{one.total}</span>
          </li>
        ))}
      </ul>

      <div ref={frame} className="relative" onPointerLeave={() => setActive(null)}>
        <svg
          width={width}
          height={TOP + PLOT_HEIGHT + AXIS_BAND}
          role="group"
          aria-labelledby={titleId}
          className="block max-w-full"
        >
          <title id={titleId}>{`${first.name} and ${second.name}, side by side`}</title>

          {ticks.map(({ value: tick, label }) => (
            <g key={tick}>
              <line
                x1={LEFT}
                x2={LEFT + plotWidth}
                y1={y(tick)}
                y2={y(tick)}
                stroke="var(--chart-grid)"
                strokeWidth={1}
              />
              <text
                x={LEFT - 8}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground text-tiny tabular-nums"
              >
                {label}
              </text>
            </g>
          ))}

          {periods.map((period, index) => {
            const dim = active !== null && active !== index;
            const leftOfFirst = centre(index) - barWidth - 0.5;
            return (
              <g key={period.key}>
                {bar(period.value, leftOfFirst, COLOURS[0], dim, "a")}
                {bar(
                  second.points[index]?.value ?? null,
                  centre(index) + 0.5,
                  COLOURS[1],
                  dim,
                  "b",
                )}
              </g>
            );
          })}

          <line
            x1={LEFT}
            x2={LEFT + plotWidth}
            y1={y(0)}
            y2={y(0)}
            stroke="var(--border)"
            strokeWidth={1}
          />

          {periods.map((period, index) =>
            index % labelEvery === 0 ? (
              <text
                key={period.key}
                x={centre(index)}
                y={TOP + PLOT_HEIGHT + 17}
                textAnchor="middle"
                className="fill-muted-foreground text-tiny"
              >
                {period.label}
              </text>
            ) : null,
          )}

          {/* One hit area per period, as tall as the plot. */}
          {periods.map((period, index) => (
            <rect
              key={period.key}
              x={LEFT + band * index}
              y={TOP}
              width={band}
              height={PLOT_HEIGHT}
              fill="transparent"
              tabIndex={0}
              role="img"
              aria-label={`${period.longLabel}: ${first.name} ${period.text}, ${second.name} ${second.points[index]?.text ?? "—"}${differences ? `, ${differenceLabel ?? "difference"} ${differences[index]}` : ""}`}
              className="outline-none focus-visible:stroke-[var(--ring)] focus-visible:stroke-2"
              onPointerMove={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
            />
          ))}
        </svg>

        {active !== null && periods[active] && (
          <div
            role="status"
            className="border-border bg-card text-meta pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border px-2.5 py-1.5 whitespace-nowrap shadow-md"
            style={{ left: Math.min(Math.max(centre(active), 90), width - 90) }}
          >
            <span className="text-muted-foreground block">{periods[active].longLabel}</span>
            {series.map((one, index) => (
              <span key={one.name} className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-block size-2.5 rounded-sm"
                  style={{ background: COLOURS[index] }}
                />
                {one.name}
                <span className="ml-auto pl-3 font-semibold tabular-nums">
                  {one.points[active]?.text ?? "—"}
                </span>
              </span>
            ))}
            {differences && (
              <span className="border-border mt-1 flex border-t pt-1">
                {differenceLabel ?? "Difference"}
                <span className="ml-auto pl-3 font-semibold tabular-nums">
                  {differences[active]}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      <details className="text-sm">
        <summary className="text-muted-foreground hover:text-foreground text-meta w-fit cursor-pointer">
          View as a table
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-muted-foreground border-border text-meta border-b">
                <th className="py-1 pr-3 font-medium">{periodHeading}</th>
                <th className="py-1 pl-3 text-right font-medium">{first.name}</th>
                <th className="py-1 pl-3 text-right font-medium">{second.name}</th>
                {differences && (
                  <th className="py-1 pl-3 text-right font-medium">
                    {differenceLabel ?? "Difference"}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {periods.map((period, index) => (
                <tr key={period.key} className="border-border border-b last:border-0">
                  <td className="py-1 pr-3 whitespace-nowrap">{period.longLabel}</td>
                  <td className="py-1 pl-3 text-right tabular-nums">{period.text}</td>
                  <td className="py-1 pl-3 text-right tabular-nums">
                    {second.points[index]?.text ?? "—"}
                  </td>
                  {differences && (
                    <td className="py-1 pl-3 text-right tabular-nums">{differences[index]}</td>
                  )}
                </tr>
              ))}
              <tr className="font-medium">
                <td className="py-1 pr-3">Total</td>
                <td className="py-1 pl-3 text-right tabular-nums">{first.total}</td>
                <td className="py-1 pl-3 text-right tabular-nums">{second.total}</td>
                {differences && <td className="py-1 pl-3" />}
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
