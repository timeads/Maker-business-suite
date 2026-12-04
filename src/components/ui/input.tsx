import * as React from "react";
import { cn } from "@/lib/utils";

const fieldClasses =
  "h-10 w-full rounded-full border border-input bg-card px-4 text-sm outline-none max-md:h-11 max-md:text-base transition-colors duration-150 placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-foreground/15 disabled:cursor-not-allowed disabled:opacity-60";

function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(fieldClasses, className)} {...props} />;
}

function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(fieldClasses, "pr-8", className)} {...props} />;
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        fieldClasses,
        "font-read h-auto min-h-24 rounded-lg py-2.5 leading-relaxed max-md:h-auto",
        className,
      )}
      {...props}
    />
  );
}

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      className={cn("text-text-2 text-xs leading-tight font-semibold", className)}
      {...props}
    />
  );
}

export { Input, Label, Select, Textarea };
