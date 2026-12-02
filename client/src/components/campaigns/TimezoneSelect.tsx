/**
 * The time zone a campaign's calling window is set in: every time zone (not a short list that left out e.g.
 * Asia/Karachi), the person's own zone first, each with its UTC offset, and the current time there so it is clear
 * which clock the start and end times are read on.
 */
import { useEffect, useMemo, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** The time zone of this browser (e.g. "Asia/Karachi"), UTC when unknown. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * The zone a new schedule starts in: the account's own zone when it chose one, else this browser's. "UTC" is the
 * sign-up default rather than a choice, so it also falls back to the browser's zone.
 */
export function defaultScheduleTimeZone(accountZone: string | null | undefined): string {
  return accountZone && accountZone !== "UTC" ? accountZone : browserTimeZone();
}

function allTimeZones(): string[] {
  try {
    return (Intl as any).supportedValuesOf("timeZone") as string[];
  } catch {
    return ["UTC", "Asia/Karachi", "Asia/Dubai", "Asia/Kolkata", "Europe/London", "America/New_York", "America/Los_Angeles"];
  }
}

/** "UTC+05:00" for a zone, now. */
export function utcOffset(zone: string, at = new Date()): string {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    return name === "GMT" ? "UTC+00:00" : name.replace("GMT", "UTC");
  } catch {
    return "";
  }
}

/** The current time in a zone, e.g. "1:24 PM". */
export function timeIn(zone: string, at = new Date()): string {
  try {
    return at.toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

const label = (zone: string) => `${zone.replace(/_/g, " ")} (${utcOffset(zone)})`;

export function TimezoneSelect({ value, onChange, testId }: { value: string; onChange: (zone: string) => void; testId?: string }) {
  const mine = browserTimeZone();
  const zones = useMemo(() => {
    const list = allTimeZones();
    // The saved value stays selectable even if this browser doesn't list it.
    return [...new Set([mine, value, ...list].filter(Boolean))];
  }, [mine, value]);

  // The "now" hint refreshes every minute.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="space-y-1">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger data-testid={testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {zones.map((z) => (
            <SelectItem key={z} value={z}>
              {label(z)}{z === mine ? " · your time zone" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground" data-testid={testId ? `${testId}-now` : undefined}>
        Start and end times are in this time zone. It is {timeIn(value, now)} there now.
      </p>
    </div>
  );
}
