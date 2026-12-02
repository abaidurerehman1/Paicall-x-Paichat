/**
 * Warns under a campaign's calling window when its end is at or before its start: an overnight window (often the
 * default 17:00 end left in place after moving the start) or one that never calls. Offers a one-click fix.
 */
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { scheduleWindowWarning } from "@shared/campaign-schedule";

export function ScheduleWindowWarning({ start, end, onSetEnd }: { start: string; end: string; onSetEnd: (end: string) => void }) {
  const warning = scheduleWindowWarning(start, end);
  if (!warning) return null;
  return (
    <Alert className="border-amber-500/30 bg-amber-500/10" data-testid="alert-schedule-window">
      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
      <AlertDescription className="space-y-2">
        <p>
          {warning.kind === "empty"
            ? `Start and end are both ${start}, so this campaign would never call.`
            : `The end time (${end}) is before the start (${start}). Calls would run overnight, from ${start} until ${end} the next day. Is that what you want?`}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => onSetEnd(warning.suggestedEnd)} data-testid="button-schedule-fix-end">
          Set end to {warning.suggestedEnd}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
