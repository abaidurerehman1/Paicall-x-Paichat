import * as React from "react";
import { DataCard } from "@/components/layout/DataCard";
import { LoadingState } from "@/components/layout/LoadingState";
import { EmptyState } from "@/components/layout/EmptyState";
import { BarChart3 } from "lucide-react";
import { cn } from "@/lib/utils";

interface ChartCardProps {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  isLoading?: boolean;
  isEmpty?: boolean;
  emptyLabel?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Fixed chart height so ResponsiveContainer has a stable box. Default 300px. */
  height?: number;
}

/** DataCard specialized for chart content: consistent height, loading and empty states baked in. */
export function ChartCard({
  title,
  description,
  actions,
  isLoading = false,
  isEmpty = false,
  emptyLabel = "No data available for this period",
  children,
  className,
  height = 300,
}: ChartCardProps) {
  return (
    <DataCard
      title={title}
      description={description}
      actions={actions}
      className={className}
      bodyClassName="p-5"
    >
      <div className={cn("w-full")} style={{ height }}>
        {isLoading ? (
          <LoadingState className="min-h-0 h-full" />
        ) : isEmpty ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState icon={BarChart3} title={emptyLabel} className="border-none py-0" />
          </div>
        ) : (
          children
        )}
      </div>
    </DataCard>
  );
}
