import * as React from "react";
import { ArrowUp, ArrowDown, LucideIcon } from "lucide-react";
import { AreaChart, Area, ResponsiveContainer } from "recharts";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export type StatAccent =
  | "indigo"
  | "emerald"
  | "blue"
  | "violet"
  | "amber"
  | "cyan"
  | "rose"
  | "slate";

/** Subtle tinted icon chip per metric — neutral card, gentle identity. */
const accentChip: Record<StatAccent, string> = {
  indigo: "bg-soft-blue text-primary",
  emerald: "bg-success/10 text-success",
  blue: "bg-soft-blue text-primary",
  violet: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  amber: "bg-warning/10 text-warning",
  cyan: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
  rose: "bg-destructive/10 text-destructive",
  slate: "bg-muted text-muted-foreground",
};

interface StatCardProps {
  label: React.ReactNode;
  value: React.ReactNode;
  icon?: LucideIcon;
  accent?: StatAccent;
  /** Small supporting line below the value (e.g. "all time"). */
  hint?: React.ReactNode;
  /** Optional trend chip; positive renders green, negative red. */
  trend?: number;
  /** Optional series (e.g. last 7 days) rendered as a small area sparkline. */
  sparklineData?: number[];
  onClick?: () => void;
  className?: string;
  testId?: string;
  /** Optional testId for the value element (preserves existing test hooks). */
  valueTestId?: string;
}

export function StatCard({
  label,
  value,
  icon: Icon,
  accent = "indigo",
  hint,
  trend,
  sparklineData,
  onClick,
  className,
  testId,
  valueTestId,
}: StatCardProps) {
  const interactive = typeof onClick === "function";
  const showTrend = typeof trend === "number" && trend !== 0;
  const trendUp = (trend ?? 0) > 0;
  const showSparkline = (sparklineData?.length ?? 0) > 1;
  const sparkPoints = sparklineData?.map((v) => ({ v })) ?? [];
  const sparkId = React.useId();

  return (
    <Card
      className={cn(
        "p-5",
        interactive && "cursor-pointer hover-elevate",
        className
      )}
      onClick={onClick}
      data-testid={testId}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {Icon && (
          <span
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
              accentChip[accent]
            )}
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
        )}
      </div>
      <div className="mt-3 flex items-start justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span
            className="text-kpi tracking-tight tabular-nums text-foreground"
            data-testid={valueTestId ?? "text-stat-value"}
          >
            {value}
          </span>
          {showTrend && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 text-xs font-medium",
                trendUp ? "text-success" : "text-destructive"
              )}
            >
              {trendUp ? (
                <ArrowUp className="h-3 w-3" />
              ) : (
                <ArrowDown className="h-3 w-3" />
              )}
              {Math.abs(trend as number)}%
            </span>
          )}
        </div>
        {showSparkline && (
          <div className="h-8 w-16 shrink-0" data-testid="stat-sparkline">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={sparkPoints} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id={sparkId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <Area
                  type="monotone"
                  dataKey="v"
                  stroke="hsl(var(--primary))"
                  strokeWidth={1.5}
                  fill={`url(#${sparkId})`}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}
