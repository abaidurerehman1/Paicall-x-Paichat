import * as React from "react";
import { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon?: LucideIcon;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Optional call-to-action (e.g. a "Create" button). */
  action?: React.ReactNode;
  className?: string;
  testId?: string;
}

/**
 * Standard empty / zero-data state. Centered icon chip, title, supporting
 * copy and an optional action — used in place of ad-hoc "no data" blocks.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
  testId,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-border/70 px-6 py-12 text-center",
        className
      )}
      data-testid={testId}
    >
      {Icon && (
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-soft-blue text-primary">
          <Icon className="h-6 w-6" />
        </span>
      )}
      <h3 className="text-card-title text-foreground">{title}</h3>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
