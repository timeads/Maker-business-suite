import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LinkPageView } from "@/components/social/link-page-view";
import { getPublicLinkPage } from "@/lib/social/links-server";

export const metadata: Metadata = { title: "Links", robots: { index: false } };

/** A business's page of links, for the one link a social profile allows. */
export default async function PublicLinksPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!process.env.SUPABASE_SECRET_KEY) notFound();
  const found = await getPublicLinkPage(slug);
  if (!found) notFound();
  const { name, page, items, logoUrl, photos } = found;

  return (
    <main>
      <LinkPageView
        name={name}
        intro={page.intro}
        logoUrl={logoUrl}
        items={items}
        photos={photos}
        design={page.design}
        hrefFor={(id) => `/links/${slug}/go/${id}`}
      />
    </main>
  );
}
