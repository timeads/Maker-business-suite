import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * A part of a long page, under its own h2: "People", "Manage this date".
 * Sections sit further apart than the cards inside them, so the eye finds
 * where one part ends. Cards inside a section take `<CardTitle as="h3">`.
 */
export function Section({
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Beside the heading, right-aligned. Outlined or ghost: the page's filled button lives elsewhere. */
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn("flex scroll-mt-4 flex-col gap-4 pt-2", className)}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id={headingId} className="text-title text-balance">
            {title}
          </h2>
          {description && (
            <p className="text-muted-foreground font-read mt-0.5 max-w-[72ch] text-sm text-pretty">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
