import { sendsNow, type MichaelsSettings } from "@/lib/michaels/config";

const when = (iso: string, timeZone: string) =>
  `${new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso))}`;

/** On every Michaels page: whether we only watch, or send stock and prices. */
export function WatchingBanner({
  settings,
  timeZone,
}: {
  settings?: Pick<MichaelsSettings, "enabled" | "mode" | "live_from">;
  timeZone?: string;
}) {
  const zone = timeZone ?? "America/New_York";
  if (settings && sendsNow({ ...settings } as MichaelsSettings, new Date())) {
    return (
      <p className="bg-mint-soft text-mint-ink rounded-md px-3 py-2 text-sm font-medium">
        Live — sending stock and prices to Michaels since {when(settings.live_from!, zone)}. Orders
        are still only watched, and nothing in your shop is changed.
      </p>
    );
  }
  if (settings?.enabled && settings.mode === "live" && settings.live_from) {
    return (
      <p className="bg-ochre-soft text-ochre-text rounded-md px-3 py-2 text-sm font-medium">
        Goes live {when(settings.live_from, zone)}: from then on we send stock and prices to
        Michaels. Until then we only watch, and nothing is sent.
      </p>
    );
  }
  return (
    <p className="bg-teal-soft text-teal-soft-ink rounded-md px-3 py-2 text-sm font-medium">
      Watching only — nothing is sent. We read your Michaels account and work out what would change.
      Nothing on Michaels and nothing in your shop is touched.
    </p>
  );
}
