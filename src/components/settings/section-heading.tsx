import { PageHeader } from "@/components/ui/page-header";

/**
 * The top of one screen inside workspace Settings. The screen's own name is
 * the page's title (its h1), with "Settings" small above it, and a way back
 * to the tool it belongs to so someone mid-task isn't lost.
 */
export function SectionHeading({
  title,
  description,
  back,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** The tool these settings belong to. */
  back?: { href: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <PageHeader
      eyebrow="Settings"
      title={title}
      description={description}
      back={back ? { href: back.href, label: `Back to ${back.label}` } : undefined}
    >
      {children}
    </PageHeader>
  );
}
