/**
 * The frame around the list's public pages (confirm, unsubscribe, thanks).
 * These are for a business's customers, outside any workspace, so always light.
 */
export function ListShell({
  workspaceName,
  children,
}: {
  workspaceName?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-background text-foreground min-h-dvh" data-theme="light">
      <main className="mx-auto flex max-w-xl flex-col gap-5 px-4 py-10 sm:py-16">
        {workspaceName && (
          <p className="text-muted-foreground text-sm font-medium">{workspaceName}</p>
        )}
        {children}
        <p className="text-muted-foreground pt-4 text-xs">Email by Maker Business Suite</p>
      </main>
    </div>
  );
}

export function ListHeading({ children }: { children: React.ReactNode }) {
  return <h1 className="text-3xl font-semibold tracking-tight">{children}</h1>;
}

export function ListText({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

/** Said whenever EMAIL_LINK_SECRET (or the database) isn't there. */
export function NotWorking() {
  return (
    <ListShell>
      <ListHeading>This link isn&apos;t working right now</ListHeading>
      <ListText>Sorry about that. Please try again in a little while.</ListText>
    </ListShell>
  );
}

export function NotFoundLink() {
  return (
    <ListShell>
      <ListHeading>We couldn&apos;t find this link</ListHeading>
      <ListText>
        It may have been copied only in part. Try tapping it again from the email.
      </ListText>
    </ListShell>
  );
}
