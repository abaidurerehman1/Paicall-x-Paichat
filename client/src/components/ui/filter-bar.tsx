import * as React from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface FilterBarProps {
  /** Left-aligned content — SearchInput, Select filters, etc. */
  children: React.ReactNode;
  /** Right-aligned content — sort control, view toggle, export, etc. */
  actions?: React.ReactNode;
  /** Show a "Clear filters" action when filters are active. */
  onClearFilters?: () => void;
  hasActiveFilters?: boolean;
  className?: string;
}

/** Standard toolbar row above tables/lists: filters on the left, actions on the right. */
export function FilterBar({
  children,
  actions,
  onClearFilters,
  hasActiveFilters,
  className,
}: FilterBarProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-card-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div className="flex flex-1 flex-wrap items-center gap-2">
        {children}
        {hasActiveFilters && onClearFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onClearFilters}
            className="text-muted-foreground"
          >
            <X className="h-3.5 w-3.5" />
            Clear filters
          </Button>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/** Icon used by pages to label a filter trigger button consistently. */
export const FilterIcon = SlidersHorizontal;
