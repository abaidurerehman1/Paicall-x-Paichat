/**
 * A time zone picker (campaign calling windows, the account's time zone, the business profile): every time zone (not a short list that left out e.g.
 * Asia/Karachi), searchable by city, region or offset ("Karachi", "+05"), the person's own zone first, each with
 * its UTC offset, and the current time there so it is clear which clock the start and end times are read on.
 */
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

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

/**
 * `hint`: the line under the picker. "campaign" (default) says the calling window is read in this zone; "time" just
 * shows the time there; false shows nothing. With no value yet, `placeholder` is shown.
 */
export function TimezoneSelect({ value, onChange, testId, hint = "campaign", placeholder = "Select a time zone" }: {
  value: string; onChange: (zone: string) => void; testId?: string; hint?: "campaign" | "time" | false; placeholder?: string;
}) {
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

  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal" data-testid={testId}>
            <span className={`truncate ${value ? "" : "text-muted-foreground"}`}>{value ? label(value) : placeholder}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[280px] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search a city, region or offset (e.g. Karachi, +05)" data-testid={testId ? `${testId}-search` : undefined} />
            <CommandList className="max-h-72">
              <CommandEmpty>No time zone found.</CommandEmpty>
              <CommandGroup>
                {zones.map((z) => (
                  <CommandItem key={z} value={`${label(z)} ${z}`} onSelect={() => { onChange(z); setOpen(false); }}>
                    <Check className={`mr-2 h-4 w-4 ${z === value ? "opacity-100" : "opacity-0"}`} />
                    {label(z)}{z === mine ? " · your time zone" : ""}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && hint && (
        <p className="text-xs text-muted-foreground" data-testid={testId ? `${testId}-now` : undefined}>
          {hint === "campaign" ? `Start and end times are in this time zone. It is ${timeIn(value, now)} there now.` : `It is ${timeIn(value, now)} there now.`}
        </p>
      )}
    </div>
  );
}
