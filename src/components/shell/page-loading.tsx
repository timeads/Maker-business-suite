/**
 * What a workspace page shows the moment it is opened, while the server is
 * still reading its figures: the menu and rail stay put and this fills the
 * page's place, so a click answers at once instead of seeming to do nothing.
 */
export function PageLoading({ full = false }: { full?: boolean }) {
  const bar = "bg-sunken animate-pulse rounded motion-reduce:animate-none";
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex w-full flex-col gap-6 ${full ? "min-w-0 flex-1 p-4 md:p-8" : ""}`}
    >
      <span className="sr-only">Loading…</span>
      <div aria-hidden className="flex flex-col gap-2">
        <div className={`${bar} h-7 w-48`} />
        <div className={`${bar} h-4 w-72 max-w-full`} />
      </div>
      <div aria-hidden className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="border-border bg-card rounded-lg border p-4">
            <div className={`${bar} mb-3 h-3 w-20`} />
            <div className={`${bar} h-6 w-24`} />
          </div>
        ))}
      </div>
      <div aria-hidden className="border-border bg-card flex flex-col gap-3 rounded-lg border p-4">
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <div key={n} className={`${bar} h-4`} style={{ width: `${92 - n * 9}%` }} />
        ))}
      </div>
    </div>
  );
}
