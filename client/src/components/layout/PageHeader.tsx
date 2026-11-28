import * as React from "react";
import { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Optional leading icon shown in a tinted chip beside the title. */
  icon?: LucideIcon;
  /** Right-aligned actions (buttons, menus). */
  actions?: React.ReactNode;
  /** Optional content rendered below the title row (tabs, filters). */
  children?: React.ReactNode;
  className?: string;
  testId?: string;
}

/**
 * Consistent page heading used across authenticated screens: an aligned
 * title/description block with optional icon and a right-hand action slot
 * that collapses cleanly on small viewports.
 */
export function PageHeader({
  title,
  description,
  icon: Icon,
  actions,
  children,
  className,
  testId,
}: PageHeaderProps) {
  return (
    <div className={cn("mb-6", className)} data-testid={testId}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          {Icon && (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-soft-blue text-primary">
              <Icon className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-page-title text-foreground">
              {title}
            </h1>
            {description && (
              <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
            )}
          </div>
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
        )}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
