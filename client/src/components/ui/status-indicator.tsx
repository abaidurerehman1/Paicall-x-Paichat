import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

const dotVariants = cva("inline-block shrink-0 rounded-full", {
  variants: {
    tone: {
      success: "bg-success",
      warning: "bg-warning",
      error: "bg-destructive",
      info: "bg-info",
      neutral: "bg-muted-foreground",
    },
    size: {
      sm: "h-1.5 w-1.5",
      md: "h-2 w-2",
      lg: "h-2.5 w-2.5",
    },
    pulse: {
      true: "animate-pulse",
      false: "",
    },
  },
  defaultVariants: {
    tone: "neutral",
    size: "md",
    pulse: false,
  },
});

export interface StatusIndicatorProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof dotVariants> {
  /** Optional label rendered beside the dot. */
  label?: React.ReactNode;
  labelClassName?: string;
}

/** Small colored dot + optional label — used for call/campaign/agent status across the app. */
export function StatusIndicator({
  tone,
  size,
  pulse,
  label,
  className,
  labelClassName,
  ...props
}: StatusIndicatorProps) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5", className)}
      {...props}
    >
      <span className={dotVariants({ tone, size, pulse })} />
      {label && (
        <span className={cn("text-sm text-foreground", labelClassName)}>
          {label}
        </span>
      )}
    </span>
  );
}
