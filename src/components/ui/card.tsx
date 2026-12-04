import * as React from "react";
import { cn } from "@/lib/utils";

// Soft white with a sage hairline and round corners; shadows are kept for things that float.
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("border-border bg-card text-card-foreground rounded-xl border", className)}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1 p-4 pb-0 last:pb-4 sm:p-5 sm:pb-0 sm:last:pb-5",
        className,
      )}
      {...props}
    />
  );
}

// An h2 on its own; `as="h3"` inside a <Section>, so heading levels follow the page.
function CardTitle({
  className,
  as: Tag = "h2",
  ...props
}: React.ComponentProps<"h2"> & { as?: "h2" | "h3" | "h4" }) {
  return <Tag className={cn("text-title-sm", className)} {...props} />;
}

// A quiet heading inside a card ("Opening hours", "Who gets it"), above its own group.
function CardSubheading({ className, ...props }: React.ComponentProps<"h4">) {
  return <h4 className={cn("text-sm font-semibold", className)} {...props} />;
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn("text-muted-foreground font-read text-sm text-pretty", className)}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("p-4 sm:p-5", className)} {...props} />;
}

export { Card, CardContent, CardDescription, CardHeader, CardSubheading, CardTitle };
