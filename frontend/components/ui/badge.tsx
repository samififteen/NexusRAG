import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[11px] font-medium leading-4 transition-colors",
  {
    variants: {
      variant: {
        default: "border-primary/25 bg-primary/10 text-primary",
        secondary: "border-border bg-secondary text-secondary-foreground",
        outline: "border-border bg-transparent text-foreground",
        success: "border-emerald-700/20 bg-emerald-700/8 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-300",
        warning: "border-amber-700/20 bg-amber-700/8 text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-300",
        destructive: "border-red-700/20 bg-red-700/8 text-red-800 dark:border-red-400/25 dark:bg-red-400/10 dark:text-red-300",
        info: "border-sky-700/20 bg-sky-700/8 text-sky-800 dark:border-sky-400/25 dark:bg-sky-400/10 dark:text-sky-300",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
