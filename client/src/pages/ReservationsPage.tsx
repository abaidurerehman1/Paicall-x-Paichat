/**
 * HHO-02 / HHO-04: /app/reservations. A timeline of every property (bookings and blocked nights
 * from manual entry, Hostaway and iCal links, double bookings flagged) and the list, with manual
 * bookings added and edited here. Synced ones change at their source.
 */
import { useMemo, useState } from "react";
import { useSearch } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { ReservationTable } from "@/components/holiday-homes/ReservationTable";
import { CHANNEL, channelOptions, HH, RES_STATUS, SOURCE, addDays, day, money, todayLocal, type Property, type Reservation } from "@/components/holiday-homes/shared";
import { EntityTasks } from "@/components/tasks/TaskParts";
import { isIntegrationShown } from "@/lib/hidden-integrations";

const DAYS = 21;
const CELL = 44;

const CHANNEL_COLOR: Record<string, string> = {
  airbnb: "bg-rose-500/85 text-white", booking_com: "bg-blue-600/85 text-white", vrbo: "bg-indigo-500/85 text-white",
  direct: "bg-emerald-600/85 text-white", other: "bg-slate-500/85 text-white",
};

function Timeline({ properties, reservations, start, onOpen }: { properties: Property[]; reservations: Reservation[]; start: string; onOpen: (r: Reservation) => void }) {
  const days = Array.from({ length: DAYS }, (_, i) => addDays(start, i));
  const end = addDays(start, DAYS);
  const today = todayLocal();
  const byProperty = useMemo(() => {
    const m = new Map<string, Reservation[]>();
    for (const r of reservations) m.set(r.propertyId, [...(m.get(r.propertyId) ?? []), r]);
    return m;
  }, [reservations]);
  const offset = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
  return (
    <div className="overflow-x-auto rounded-md border" data-testid="timeline">
      <div style={{ minWidth: 180 + DAYS * CELL }}>
        <div className="flex border-b bg-muted/40 text-xs">
          <div className="w-[180px] shrink-0 p-2 font-medium">Property</div>
          {days.map((d) => {
            const dt = new Date(`${d}T00:00:00Z`);
            return (
              <div key={d} style={{ width: CELL }} className={`shrink-0 p-1 text-center ${d === today ? "bg-primary/10 font-semibold" : ""}`}>
                <div className="text-muted-foreground">{dt.toLocaleDateString(undefined, { weekday: "narrow", timeZone: "UTC" })}</div>
                <div>{dt.getUTCDate()}</div>
              </div>
            );
          })}
        </div>
        {properties.map((p) => (
          <div key={p.id} className="flex border-b last:border-b-0 relative" style={{ height: 40 }} data-testid={`timeline-row-${p.id}`}>
            <div className="w-[180px] shrink-0 p-2 text-sm font-medium truncate">{p.name}</div>
            <div className="relative flex-1">
              {(byProperty.get(p.id) ?? []).filter((r) => r.checkIn < end && r.checkOut > start).map((r) => {
                // Bars run from mid check-in day to mid check-out day, like channel calendars.
                const from = Math.max(offset(r.checkIn) + 0.5, 0);
                const to = Math.min(offset(r.checkOut) + 0.5, DAYS);
                const color = r.kind === "block" ? "bg-muted-foreground/30 text-foreground" : CHANNEL_COLOR[r.channel] ?? CHANNEL_COLOR.other;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onOpen(r)}
                    title={`${r.kind === "block" ? "Blocked" : r.guestName ?? "Guest"} · ${day(r.checkIn)} – ${day(r.checkOut)}`}
                    className={`absolute top-1.5 h-7 rounded-md px-2 text-xs truncate text-left ${color} ${r.conflictWithId ? "ring-2 ring-destructive ring-offset-1" : ""}`}
                    style={{ left: from * CELL, width: Math.max((to - from) * CELL - 2, 8) }}
                    data-testid={`bar-reservation-${r.id}`}
                  >
                    {r.conflictWithId && <AlertTriangle className="inline h-3 w-3 mr-1" />}
                    {r.kind === "block" ? "Blocked" : r.guestName ?? CHANNEL[r.channel]}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type Draft = {
  id: string | null; propertyId: string; channel: string; kind: string; status: string; guestName: string; guestEmail: string; guestPhone: string;
  guestsCount: string; checkIn: string; checkOut: string; arrivalTime: string; departureTime: string; totalAmount: string; payoutAmount: string; currency: string; notes: string;
};
const newDraft = (propertyId = ""): Draft => ({
  id: null, propertyId, channel: "direct", kind: "booking", status: "confirmed", guestName: "", guestEmail: "", guestPhone: "", guestsCount: "",
  checkIn: todayLocal(), checkOut: addDays(todayLocal(), 2), arrivalTime: "", departureTime: "", totalAmount: "", payoutAmount: "", currency: "", notes: "",
});
const fromReservation = (r: Reservation): Draft => ({
  id: r.id, propertyId: r.propertyId, channel: r.channel, kind: r.kind, status: r.status, guestName: r.guestName ?? "", guestEmail: r.guestEmail ?? "",
  guestPhone: r.guestPhone ?? "", guestsCount: r.guestsCount === null ? "" : String(r.guestsCount), checkIn: r.checkIn, checkOut: r.checkOut,
  arrivalTime: r.arrivalTime ?? "", departureTime: r.departureTime ?? "",
  totalAmount: r.totalAmount === null ? "" : String(r.totalAmount), payoutAmount: r.payoutAmount === null ? "" : String(r.payoutAmount),
  currency: r.currency ?? "", notes: r.notes ?? "",
});

function ReservationDialog({ open, properties, onClose }: { open: Reservation | "new" | null; properties: Property[]; onClose: () => void }) {
  const { toast } = useToast();
  const existing = open && open !== "new" ? open : null;
  const editable = !existing || existing.source === "manual";
  const [d, setD] = useState<Draft>(() => (existing ? fromReservation(existing) : newDraft(properties[0]?.id)));
  const set = (k: keyof Draft, v: string) => setD((x) => ({ ...x, [k]: v }));
  const payoutTooHigh = d.payoutAmount !== "" && d.totalAmount !== "" && Number(d.payoutAmount) > Number(d.totalAmount);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) });
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        propertyId: d.propertyId, channel: d.channel, kind: d.kind, status: d.status, guestName: d.guestName.trim() || null, guestEmail: d.guestEmail.trim() || null,
        guestPhone: d.guestPhone.trim() || null, guestsCount: d.guestsCount ? Number(d.guestsCount) : null, checkIn: d.checkIn, checkOut: d.checkOut,
        arrivalTime: d.arrivalTime || null, departureTime: d.departureTime || null,
        totalAmount: d.totalAmount ? Number(d.totalAmount) : null, payoutAmount: d.payoutAmount ? Number(d.payoutAmount) : null,
        currency: d.currency.trim() || null, notes: d.notes.trim() || null,
      };
      return (await apiRequest(d.id ? "PATCH" : "POST", d.id ? `${HH}/reservations/${d.id}` : `${HH}/reservations`, body)).json();
    },
    onSuccess: (r: { data: Reservation }) => {
      refresh();
      onClose();
      toast(r.data.conflictWithId
        ? { title: "Saved, but it overlaps another booking", description: "Check the calendar: this property is double booked.", variant: "destructive" }
        : { title: d.id ? "Reservation updated" : "Reservation added" });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const cancel = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/reservations/${d.id}/cancel`)).json(),
    onSuccess: () => { refresh(); onClose(); toast({ title: "Reservation cancelled" }); },
    onError: (e) => toast({ title: "Not cancelled", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{existing ? (existing.kind === "block" ? "Blocked dates" : existing.guestName ?? "Reservation") : "New reservation"}</DialogTitle>
          {existing && (
            <DialogDescription>
              {existing.propertyName} · {CHANNEL[existing.channel] ?? existing.channel} · {SOURCE[existing.source] ?? existing.source}
              {!editable && ` · Change it in ${existing.source === "ical" ? "the channel" : SOURCE[existing.source]}; it updates here automatically.`}
            </DialogDescription>
          )}
        </DialogHeader>
        {existing?.conflictWithId && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm flex gap-2" data-testid="text-conflict">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />Overlaps another booking of this property. Cancel or move one of them.
          </div>
        )}
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <fieldset disabled={!editable} className="contents">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Property</Label>
              <Select value={d.propertyId} onValueChange={(v) => set("propertyId", v)} disabled={!editable}>
                <SelectTrigger data-testid="select-reservation-property"><SelectValue placeholder="Choose a property" /></SelectTrigger>
                <SelectContent>{properties.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label>Check-in</Label><Input type="date" value={d.checkIn} onChange={(e) => set("checkIn", e.target.value)} data-testid="input-check-in" /></div>
            <div className="space-y-1.5"><Label>Check-out</Label><Input type="date" value={d.checkOut} onChange={(e) => set("checkOut", e.target.value)} data-testid="input-check-out" /></div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={d.kind} onValueChange={(v) => set("kind", v)} disabled={!editable}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="booking">Guest booking</SelectItem><SelectItem value="block">Blocked (owner stay, repairs)</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Channel</Label>
              <Select value={d.channel} onValueChange={(v) => set("channel", v)} disabled={!editable}>
                <SelectTrigger data-testid="select-reservation-channel"><SelectValue /></SelectTrigger>
                <SelectContent>{channelOptions(d.channel).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {d.kind === "booking" && (
              <>
                <div className="space-y-1.5"><Label>Guest name</Label><Input value={d.guestName} onChange={(e) => set("guestName", e.target.value)} data-testid="input-guest-name" /></div>
                <div className="space-y-1.5">
                  <Label>Arrival time <span className="text-muted-foreground">(early check-in)</span></Label>
                  <Input type="time" value={d.arrivalTime} onChange={(e) => set("arrivalTime", e.target.value)} disabled={!editable} data-testid="input-arrival-time" />
                </div>
                <div className="space-y-1.5">
                  <Label>Departure time <span className="text-muted-foreground">(late checkout)</span></Label>
                  <Input type="time" value={d.departureTime} onChange={(e) => set("departureTime", e.target.value)} disabled={!editable} data-testid="input-departure-time" />
                </div>
                <div className="space-y-1.5"><Label>Guests</Label><Input type="number" min={0} value={d.guestsCount} onChange={(e) => set("guestsCount", e.target.value)} /></div>
                <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={d.guestEmail} onChange={(e) => set("guestEmail", e.target.value)} /></div>
                <div className="space-y-1.5"><Label>Phone</Label><Input value={d.guestPhone} onChange={(e) => set("guestPhone", e.target.value)} data-testid="input-guest-phone" /></div>
                <div className="space-y-1.5"><Label>Total <span className="text-muted-foreground">(what the guest paid)</span></Label><Input type="number" min={0} step="0.01" value={d.totalAmount} onChange={(e) => set("totalAmount", e.target.value)} data-testid="input-total" /></div>
                <div className="space-y-1.5">
                  <Label>Payout <span className="text-muted-foreground">(what you receive)</span></Label>
                  <Input type="number" min={0} step="0.01" value={d.payoutAmount} onChange={(e) => set("payoutAmount", e.target.value)} placeholder="Same as the total" data-testid="input-payout" />
                  {payoutTooHigh && <p className="text-xs text-destructive">The payout can't be more than the total.</p>}
                </div>
                <div className="space-y-1.5"><Label>Currency</Label><Input maxLength={3} placeholder="AED" value={d.currency} onChange={(e) => set("currency", e.target.value.toUpperCase())} /></div>
                <div className="space-y-1.5">
                  <Label>Status</Label>
                  <Select value={d.status} onValueChange={(v) => set("status", v)} disabled={!editable}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{["confirmed", "pending", "inquiry"].map((s) => <SelectItem key={s} value={s}>{RES_STATUS[s]}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </>
            )}
            <div className="space-y-1.5 sm:col-span-2"><Label>Notes</Label><Textarea rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} /></div>
          </fieldset>
          {existing && !editable && existing.totalAmount !== null && (
            <p className="text-sm sm:col-span-2">Total {money(existing.totalAmount, existing.currency)}{existing.payoutAmount !== null && ` · payout ${money(existing.payoutAmount, existing.currency)}`}</p>
          )}
          {existing && existing.kind === "booking" && (
            <div className="sm:col-span-2"><EntityTasks link={{ reservationId: existing.id }} title="Tasks for this booking" defaultType="turnover" /></div>
          )}
          <DialogFooter className="sm:col-span-2 gap-2">
            {existing && editable && existing.status !== "cancelled" && (
              <Button type="button" variant="outline" className="text-destructive mr-auto" onClick={() => cancel.mutate()} disabled={cancel.isPending} data-testid="button-cancel-reservation">Cancel reservation</Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            {editable && (
              <Button type="submit" disabled={save.isPending || !d.propertyId || payoutTooHigh} data-testid="button-save-reservation">
                {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{existing ? "Save" : "Add reservation"}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function ReservationsPage() {
  const search = useSearch();
  const initialProperty = new URLSearchParams(search).get("property") ?? "all";
  const [propertyId, setPropertyId] = useState(initialProperty);
  const [start, setStart] = useState(() => addDays(todayLocal(), -2));
  const [showCancelled, setShowCancelled] = useState(false);
  const [open, setOpen] = useState<Reservation | "new" | null>(null);
  const { data: props, isLoading: loadingProps } = useQuery<{ data: Property[] }>({ queryKey: [`${HH}/properties`] });
  const properties = (props?.data ?? []).filter((p) => propertyId === "all" || p.id === propertyId);
  const filter = propertyId === "all" ? "" : `&propertyId=${propertyId}`;
  const { data: inRange } = useQuery<{ data: Reservation[] }>({ queryKey: [`${HH}/reservations?from=${start}&to=${addDays(start, DAYS)}${filter}`], refetchInterval: 60_000 });
  const { data: list } = useQuery<{ data: Reservation[] }>({ queryKey: [`${HH}/reservations?from=${addDays(todayLocal(), -1)}${filter}${showCancelled ? "&includeCancelled=1" : ""}`], refetchInterval: 60_000 });
  const conflicts = (list?.data ?? []).filter((r) => r.conflictWithId).length;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={CalendarDays}
        title="Reservations"
        description={`Bookings from every channel in one calendar: added here, ${isIntegrationShown("hostaway") ? "synced from Hostaway, " : ""}or read from iCal links.`}
        actions={<Button onClick={() => setOpen("new")} disabled={!props?.data.length} data-testid="button-new-reservation"><Plus className="h-4 w-4 mr-2" />Add reservation</Button>}
      />
      {conflicts > 0 && (
        <Card className="p-3 border-destructive/40 bg-destructive/5 flex items-center gap-2 text-sm" data-testid="banner-conflicts">
          <AlertTriangle className="h-4 w-4 text-destructive" />{conflicts} upcoming reservation{conflicts === 1 ? "" : "s"} overlap another booking (possible double booking).
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={propertyId} onValueChange={setPropertyId}>
          <SelectTrigger className="w-[220px]" data-testid="select-filter-property"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All properties</SelectItem>
            {(props?.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {loadingProps ? (
        <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : !props?.data.length ? (
        <EmptyState icon={CalendarDays} title="Add a property first" description={isIntegrationShown("hostaway") ? "Reservations belong to a property. Add one, or connect Hostaway to import them." : "Reservations belong to a property. Add one first."} />
      ) : (
        <Tabs defaultValue="calendar">
          <TabsList>
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            <TabsTrigger value="list" data-testid="tab-reservation-list">List</TabsTrigger>
          </TabsList>
          <TabsContent value="calendar" className="mt-4 space-y-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Earlier" onClick={() => setStart(addDays(start, -7))}><ChevronLeft className="h-4 w-4" /></Button>
              <Button variant="outline" size="sm" onClick={() => setStart(addDays(todayLocal(), -2))}>Today</Button>
              <Button variant="outline" size="icon" aria-label="Later" onClick={() => setStart(addDays(start, 7))}><ChevronRight className="h-4 w-4" /></Button>
              <span className="text-sm text-muted-foreground">{day(start)} – {day(addDays(start, DAYS - 1))}</span>
              <div className="ml-auto hidden sm:flex flex-wrap gap-2 text-xs">
                {channelOptions().map(([k, l]) => <span key={k} className="inline-flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm ${CHANNEL_COLOR[k]}`} />{l}</span>)}
                <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-muted-foreground/30" />Blocked</span>
              </div>
            </div>
            <Timeline properties={properties} reservations={inRange?.data ?? []} start={start} onOpen={setOpen} />
          </TabsContent>
          <TabsContent value="list" className="mt-4">
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Current and upcoming</h2>
                <label className="flex items-center gap-2 text-sm text-muted-foreground"><Switch checked={showCancelled} onCheckedChange={setShowCancelled} /> Show cancelled</label>
              </div>
              <ReservationTable rows={list?.data ?? []} empty="No upcoming reservations." onOpen={setOpen} />
            </Card>
          </TabsContent>
        </Tabs>
      )}
      {open && <ReservationDialog key={open === "new" ? "new" : open.id} open={open} properties={props?.data ?? []} onClose={() => setOpen(null)} />}
    </div>
  );
}
