import { cn } from "@/lib/utils";

/**
 * One look for every list of rows: a quiet header (12px, semibold, muted,
 * a hairline under it), rows split by a lighter hairline, numbers on the
 * right with even figures. `TableScroll` lets a wide table slide sideways on
 * a phone inside its card instead of pushing the page; `sticky` on the first
 * cell of each row keeps the name in view while it slides.
 */

export function TableScroll({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("-mx-1 overflow-x-auto px-1", className)} {...props} />;
}

export function Table({ className, ...props }: React.ComponentProps<"table">) {
  return <table className={cn("w-full border-collapse text-sm", className)} {...props} />;
}

type Cell = { numeric?: boolean; sticky?: boolean };

const stickyCell = "sticky left-0 z-[1] bg-card";

export function Th({ className, numeric, sticky, ...props }: React.ComponentProps<"th"> & Cell) {
  return (
    <th
      scope="col"
      className={cn(
        "text-label text-muted-foreground border-border border-b pr-3 pb-2 text-left align-bottom last:pr-0",
        numeric && "text-right",
        sticky && stickyCell,
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, numeric, sticky, ...props }: React.ComponentProps<"td"> & Cell) {
  return (
    <td
      className={cn(
        "border-border/60 border-b py-2 pr-3 align-top last:pr-0",
        numeric && "text-right tabular-nums",
        sticky && stickyCell,
        className,
      )}
      {...props}
    />
  );
}
