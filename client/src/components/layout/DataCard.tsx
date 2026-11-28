import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface DataCardProps {
  title?: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Remove the default body padding — for content that manages its own spacing (tables, lists). */
  noPadding?: boolean;
}

/** General-purpose content card: optional header with icon/title/actions, and a body slot. */
export function DataCard({
  title,
  description,
  icon: Icon,
  actions,
  children,
  className,
  bodyClassName,
  noPadding = false,
}: DataCardProps) {
  const hasHeader = title || description || actions;
  return (
    <Card className={cn("overflow-hidden", className)}>
      {hasHeader && (
        <div className="flex items-start justify-between gap-3 border-b border-card-border px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {Icon && (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-soft-blue text-primary">
                <Icon className="h-4 w-4" />
              </span>
            )}
            <div className="min-w-0">
              {title && (
                <h3 className="truncate text-card-title text-foreground">{title}</h3>
              )}
              {description && (
                <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
              )}
            </div>
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
          )}
        </div>
      )}
      <div className={cn(!noPadding && "p-5", bodyClassName)}>{children}</div>
    </Card>
  );
}
