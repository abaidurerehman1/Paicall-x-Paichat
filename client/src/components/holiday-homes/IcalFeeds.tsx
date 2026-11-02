/**
 * HHO-04: a property's iCal links (Airbnb, Booking.com, Vrbo …). Each link is read when added and
 * every 15 minutes after; bookings that disappear from it are cancelled here.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CHANNEL, HH, type IcalFeed } from "./shared";

const when = (v: string | null) => (v ? new Date(v).toLocaleString() : "never");

export function IcalFeeds({ propertyId }: { propertyId: string }) {
  const { toast } = useToast();
  const key = `${HH}/properties/${propertyId}/ical`;
  const { data, isLoading } = useQuery<{ data: IcalFeed[] }>({ queryKey: [key], refetchInterval: 60_000 });
  const [channel, setChannel] = useState("airbnb");
  const [url, setUrl] = useState("");
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) });

  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", key, { channel, url })).json(),
    onSuccess: (r: { data: IcalFeed }) => {
      setUrl("");
      refresh();
      if (r.data.lastStatus === "failed") toast({ title: "Link added, but it could not be read", description: r.data.lastError ?? undefined, variant: "destructive" });
      else toast({ title: "iCal link added", description: `${r.data.eventCount} booking${r.data.eventCount === 1 ? "" : "s"} or blocked period${r.data.eventCount === 1 ? "" : "s"} found.` });
    },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const pull = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `${HH}/ical/${id}/refresh`)).json(),
    onSuccess: (r: { data: IcalFeed }) => { refresh(); toast({ title: r.data.lastStatus === "ok" ? "Calendar read" : "Could not read the calendar", description: r.data.lastError ?? undefined, variant: r.data.lastStatus === "ok" ? undefined : "destructive" }); },
    onError: (e) => toast({ title: "Failed", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${HH}/ical/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "iCal link removed", description: "Its upcoming bookings were removed from the calendar." }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });

  const feeds = data?.data ?? [];
  return (
    <Card className="p-4 space-y-4" data-testid="card-ical">
      <div>
        <h2 className="font-semibold">Calendar links (iCal)</h2>
        <p className="text-sm text-muted-foreground">
          For channels not connected through a PMS. Paste the calendar export link (Airbnb: Listing → Availability → Connect calendars → Export).
          Read every 15 minutes; iCal has dates only, no guest names.
        </p>
      </div>
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : feeds.length > 0 && (
        <div className="space-y-2">
          {feeds.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3" data-testid={`ical-feed-${f.id}`}>
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{CHANNEL[f.channel] ?? f.channel}</span>
                  <Badge variant={f.lastStatus === "failed" ? "destructive" : f.lastStatus === "ok" ? "default" : "secondary"}>
                    {f.lastStatus === "failed" ? "Not working" : f.lastStatus === "ok" ? `${f.eventCount} found` : "Waiting"}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground truncate">{f.urlHint} · read {when(f.lastPolledAt)}</div>
                {f.lastError && <div className="text-xs text-destructive">{f.lastError}</div>}
              </div>
              <Button size="sm" variant="outline" onClick={() => pull.mutate(f.id)} disabled={pull.isPending} data-testid={`button-ical-refresh-${f.id}`}>
                {pull.isPending && pull.variables === f.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              </Button>
              <Button size="sm" variant="ghost" className="text-destructive" aria-label="Remove link" onClick={() => remove.mutate(f.id)} data-testid={`button-ical-remove-${f.id}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (url.trim()) add.mutate(); }}>
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger className="w-[150px]" data-testid="select-ical-channel"><SelectValue /></SelectTrigger>
          <SelectContent>{["airbnb", "booking_com", "vrbo", "other"].map((c) => <SelectItem key={c} value={c}>{CHANNEL[c]}</SelectItem>)}</SelectContent>
        </Select>
        <Input className="flex-1 min-w-[240px]" placeholder="https://www.airbnb.com/calendar/ical/….ics" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="input-ical-url" />
        <Button type="submit" disabled={!url.trim() || add.isPending} data-testid="button-ical-add">
          {add.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}Add link
        </Button>
      </form>
    </Card>
  );
}
