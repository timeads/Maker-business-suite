import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";

/** A folded card on the calendar: the way through making a month of posts, with links. */
export function HowToCard({ slug }: { slug: string }) {
  const social = `/w/${slug}/social`;
  const settings = `/w/${slug}/settings/social`;
  const link = (href: string, words: string) => (
    <Link className="text-link" href={href}>
      {words}
    </Link>
  );
  return (
    <Card>
      <CardContent className="py-4">
        <details className="group">
          <summary className="cursor-pointer list-none font-semibold [&::-webkit-details-marker]:hidden">
            <span className="text-muted-foreground mr-2 inline-block transition-transform group-open:rotate-90">
              ›
            </span>
            How to make your posts
          </summary>
          <div className="text-read mt-4 grid gap-6 md:grid-cols-3">
            <section className="flex flex-col gap-2">
              <h3 className="font-display text-title-sm">Once, to set up</h3>
              <ol className="marker:text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5">
                <li>
                  {link(`${social}/plan`, "Content plan")}: your topics, your posting times and what
                  fills each one.
                </li>
                <li>
                  {link(`${settings}/style`, "Style notes")}: how you like captions written. Claude
                  also learns from your edits.
                </li>
                <li>
                  On the content plan, pick your review day and switch on the monthly run, so a
                  month of drafts is waiting for you.
                </li>
              </ol>
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="font-display text-title-sm">Each month, about an hour</h3>
              <ol className="marker:text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5">
                <li>{link(`${social}/projects/sort`, "Sort your photos")} into projects.</li>
                <li>
                  {link(`${social}/month`, "Your month")}: go through the drafts one at a time.
                  Approve, change the words or press &ldquo;Write it again&rdquo;.
                </li>
                <li>
                  Extras as you like: &ldquo;Add a Story&rdquo; beside a post,
                  &ldquo;Duplicate&rdquo; any post at another size, &ldquo;Make a reel&rdquo; on a
                  project, &ldquo;Post it again&rdquo; from {link(`${social}/results`, "Results")}.
                </li>
              </ol>
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="font-display text-title-sm">In between</h3>
              <ul className="marker:text-muted-foreground flex list-disc flex-col gap-1.5 pl-5">
                <li>
                  An idea? &ldquo;Draft from this project&rdquo; on a{" "}
                  {link(`${social}/projects`, "project")}, or {link(`${social}/new`, "a new post")}.
                </li>
                <li>&ldquo;Grade this caption&rdquo; in the composer before you approve.</li>
                <li>
                  Nothing goes out until you approve it. Posts go to the accounts chosen under{" "}
                  {link(`${settings}/accounts`, "Social accounts")}.
                </li>
              </ul>
            </section>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
