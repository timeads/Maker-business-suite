import Link from "next/link";
import { PanelButton } from "@/components/shell/menu-panel";

/**
 * The top of every workspace page: where you are, one line on what it's for,
 * and what you can do. The title is the page's one h1 and names the place
 * ("Suppliers"); `eyebrow` names what it sits inside ("Settings"), quietly.
 * On a phone the actions drop below the title, so the title and its line
 * keep the full width.
 */
export function PageHeader({
  title,
  description,
  eyebrow,
  back,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** What this place sits inside, shown small above the title. */
  eyebrow?: React.ReactNode;
  back?: { href: string; label: string };
  /** Actions, right-aligned. At most one of them filled. */
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2">
      {back && (
        <Link
          href={back.href}
          className="text-muted-foreground w-fit py-1 text-sm hover:underline max-md:py-2"
        >
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {/* The tool's menu, where the panel isn't beside the page. */}
          <PanelButton className="-mt-0.5" />
          <div className="min-w-0 flex-1">
            {eyebrow && (
              <p className="text-muted-foreground mb-0.5 text-xs font-semibold">{eyebrow}</p>
            )}
            <h1 className="text-2xl leading-tight font-bold tracking-[-0.015em] text-balance">
              {title}
            </h1>
            {description && (
              <p className="text-muted-foreground font-read mt-1 max-w-[72ch] text-sm text-pretty">
                {description}
              </p>
            )}
          </div>
        </div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    </header>
  );
}
