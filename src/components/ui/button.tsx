import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// One filled button per screen, indigo (or the brand's own colour): the thing
// to do next. Everything else is an indigo outline, dark or ghost. All pills.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-full text-sm font-semibold whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-action-hover",
        outline: "border-2 border-foreground bg-transparent text-foreground hover:bg-card",
        dark: "bg-teal text-on-teal hover:bg-teal-2",
        secondary: "bg-secondary text-secondary-foreground hover:bg-sunken",
        ghost: "text-text-2 hover:bg-hover",
        danger: "text-brick hover:bg-brick-soft",
        link: "text-ochre-text underline-offset-2 hover:text-brick hover:underline",
      },
      size: {
        default: "h-10 px-4 max-md:h-11",
        sm: "h-8 px-3 text-xs max-md:h-9",
        lg: "h-12 px-6 text-base",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
