import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Said where "Show in the header", "In the header" and "Words in the header"
 * used to be, while the workspace arranges its header itself
 * (docs/website-menu.md, "Header options elsewhere").
 */
export function OwnMenuNote({ slug, className }: { slug: string; className?: string }) {
  return (
    <p className={cn("text-meta text-muted-foreground", className)}>
      Your header uses your own menu. Change it in{" "}
      <Link href={`/w/${slug}/website/menu`} className="text-link font-semibold hover:underline">
        Website → Menu
      </Link>
      .
    </p>
  );
}
