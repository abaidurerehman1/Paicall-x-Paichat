import * as React from "react";
import { cn } from "@/lib/utils";

interface WaveformProps {
  /** Normalized amplitude values (0–1). Falls back to a generated placeholder pattern when omitted. */
  data?: number[];
  /** Playback progress, 0–1. */
  progress?: number;
  barCount?: number;
  className?: string;
  onSeek?: (progress: number) => void;
}

function placeholderBars(count: number) {
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / count;
    bars.push(0.25 + 0.55 * Math.abs(Math.sin(t * Math.PI * 5.3)) * (0.4 + 0.6 * Math.random()));
  }
  return bars;
}

/** Static/interactive audio waveform bar visualization with a played/unplayed progress split. */
export function Waveform({
  data,
  progress = 0,
  barCount = 64,
  className,
  onSeek,
}: WaveformProps) {
  const bars = React.useMemo(
    () => data && data.length > 0 ? data : placeholderBars(barCount),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, barCount]
  );
  const containerRef = React.useRef<HTMLDivElement>(null);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(ratio);
  };

  const playedCount = Math.round(bars.length * Math.min(1, Math.max(0, progress)));

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      className={cn(
        "flex h-10 items-center gap-[2px]",
        onSeek && "cursor-pointer",
        className
      )}
      role={onSeek ? "slider" : undefined}
      aria-valuenow={onSeek ? Math.round(progress * 100) : undefined}
      aria-valuemin={onSeek ? 0 : undefined}
      aria-valuemax={onSeek ? 100 : undefined}
    >
      {bars.map((amplitude, i) => (
        <span
          key={i}
          className={cn(
            "w-[3px] flex-1 rounded-full transition-colors",
            i < playedCount ? "bg-primary" : "bg-muted-foreground/25"
          )}
          style={{ height: `${Math.max(0.12, amplitude) * 100}%` }}
        />
      ))}
    </div>
  );
}
