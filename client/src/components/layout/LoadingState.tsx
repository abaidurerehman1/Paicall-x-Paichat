import { Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface LoadingStateProps {
  /** Optional label shown beneath the spinner. */
  label?: string;
  className?: string;
}

/** Centered spinner for page/section loading — replaces ad-hoc spinner blocks. */
export function LoadingState({ label, className }: LoadingStateProps) {
  return (
    <div
      className={cn(
        "flex min-h-[280px] flex-col items-center justify-center gap-3 text-muted-foreground",
        className
      )}
      data-testid="loading-state"
    >
      <Loader2 className="h-7 w-7 animate-spin" />
      {label && <p className="text-sm">{label}</p>}
    </div>
  );
}

interface StatCardSkeletonProps {
  count?: number;
  className?: string;
}

/** Skeleton row matching the StatCard grid, for first-paint loading. */
export function StatCardSkeleton({ count = 5, className }: StatCardSkeletonProps) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5",
        className
      )}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-card-border bg-card p-5"
        >
          <div className="flex items-start justify-between">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-9 w-9 rounded-lg" />
          </div>
          <Skeleton className="mt-4 h-8 w-24" />
          <Skeleton className="mt-2 h-3 w-16" />
        </div>
      ))}
    </div>
  );
}
