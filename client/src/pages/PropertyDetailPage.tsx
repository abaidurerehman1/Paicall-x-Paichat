/**
 * HHO-02: /app/properties/:id (or /new). Everything about one property that staff and the
 * guest-messaging AI need: address, access and Wi-Fi (stored encrypted), check-in / out,
 * house rules, appliances, photos, emergency contacts and owner. Existing properties also show
 * their iCal links (HHO-04), upcoming bookings and what the AI is told.
 */
import { CustomFieldsEditor } from "@/components/custom-fields/CustomFields";
import { useEffect, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, ChevronLeft, Home, Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { IcalFeeds } from "@/components/holiday-homes/IcalFeeds";
import { ReservationTable } from "@/components/holiday-homes/ReservationTable";
import { ACCESS_METHOD, HH, STATUS, todayLocal, type Appliance, type EmergencyContact, type Owner, type Photo, type Property, type Reservation } from "@/components/holiday-homes/shared";
import { EntityTasks } from "@/components/tasks/TaskParts";
import { SmartLockCard } from "@/components/holiday-homes/SmartLockCard";
import { SuppliesCard } from "@/components/holiday-homes/SuppliesCard";
import { TimezoneSelect } from "@/components/campaigns/TimezoneSelect";

type Form = Record<string, string>;
const TEXT_FIELDS = [
  "name", "ownerId", "addressLine", "city", "country", "postalCode", "timezone", "bedrooms", "bathrooms", "maxGuests", "latitude", "longitude",
  "accessMethod", "accessDetails", "wifiName", "wifiPassword", "checkInTime", "checkOutTime", "checkInInstructions", "checkOutInstructions",
  "parking", "houseRules", "notes",
] as const;
const NUMBER_FIELDS = new Set(["bedrooms", "bathrooms", "maxGuests", "latitude", "longitude"]);

function toForm(p?: Property): Form {
  const f: Record<string, string> = {};
  for (const k of TEXT_FIELDS) f[k] = p && (p as any)[k] !== null && (p as any)[k] !== undefined ? String((p as any)[k]) : "";
  return f as Form;
}

function toPayload(f: Form, lists: { appliances: Appliance[]; photos: Photo[]; emergencyContacts: EmergencyContact[] }) {
  const out: Record<string, unknown> = {};
  for (const k of TEXT_FIELDS) {
    const v = (f[k] ?? "").trim();
    out[k] = v === "" ? null : NUMBER_FIELDS.has(k) ? Number(v) : k === "country" ? v.toUpperCase() : v;
  }
  out.name = (f.name ?? "").trim();
  const clean = <T extends Record<string, any>>(rows: T[], key: keyof T) =>
    rows.filter((r) => String(r[key] ?? "").trim()).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? (v.trim() || null) : v])));
  out.appliances = clean(lists.appliances, "name");
  out.photos = clean(lists.photos, "url");
  out.emergencyContacts = clean(lists.emergencyContacts, "name");
  return out;
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Editable rows (appliances, photos, emergency contacts). */
function Rows<T extends Record<string, any>>({ rows, setRows, columns, empty, addLabel, testId }: {
  rows: T[]; setRows: (r: T[]) => void; columns: { key: keyof T & string; label: string; type?: string; width?: string }[];
  empty: T; addLabel: string; testId: string;
}) {
  return (
    <div className="space-y-2" data-testid={testId}>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          {columns.map((c) => (
            <div key={c.key} className={c.width ?? "flex-1 min-w-[140px]"}>
              {i === 0 && <Label className="text-xs text-muted-foreground">{c.label}</Label>}
              <Input type={c.type ?? "text"} value={r[c.key] ?? ""} aria-label={c.label}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [c.key]: e.target.value } : x)))} />
            </div>
          ))}
          <Button type="button" variant="ghost" size="icon" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { ...empty }])}><Plus className="h-4 w-4 mr-1" />{addLabel}</Button>
    </div>
  );
}

export default function PropertyDetailPage() {
  const [, params] = useRoute("/app/properties/:id");
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const id = params?.id ?? "new";
  const isNew = id === "new";
  const { data, isLoading } = useQuery<{ data: Property }>({ queryKey: [`${HH}/properties/${id}`], enabled: !isNew, staleTime: 0 });
  const { data: owners } = useQuery<{ data: Owner[] }>({ queryKey: [`${HH}/owners`] });
  const { data: upcoming } = useQuery<{ data: Reservation[] }>({ queryKey: [`${HH}/reservations?propertyId=${id}&from=${todayLocal()}&limit=20`], enabled: !isNew });
  const [form, setForm] = useState<Form>(toForm());
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [knowledge, setKnowledge] = useState<string | null>(null);
  const p = data?.data;

  useEffect(() => {
    if (!p) return;
    setForm(toForm(p));
    setAppliances(p.appliances);
    setPhotos(p.photos);
    setContacts(p.emergencyContacts);
  }, [p?.id, p?.updatedAt]);

  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }) as Form);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) });

  const save = useMutation({
    mutationFn: async () => {
      const body = toPayload(form, { appliances, photos, emergencyContacts: contacts });
      return (await apiRequest(isNew ? "POST" : "PATCH", isNew ? `${HH}/properties` : `${HH}/properties/${id}`, body)).json();
    },
    onSuccess: (r: { data: Property }) => {
      refresh();
      toast({ title: isNew ? "Property added" : "Saved" });
      if (isNew) setLocation(`/app/properties/${r.data.id}`);
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const setStatus = useMutation({
    mutationFn: async (status: string) => (await apiRequest("POST", `${HH}/properties/${id}/status`, { status })).json(),
    onSuccess: () => { refresh(); toast({ title: "Status updated" }); },
    onError: (e) => toast({ title: "Not updated", description: errText(e), variant: "destructive" }),
  });
  const archive = useMutation({
    mutationFn: async (archived: boolean) => (await apiRequest("POST", `${HH}/properties/${id}/archive`, { archived })).json(),
    onSuccess: (_r, archived) => { refresh(); toast({ title: archived ? "Property archived" : "Property restored" }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const showKnowledge = useMutation({
    mutationFn: async () => (await apiRequest("GET", `${HH}/properties/${id}/knowledge?access=1`)).json(),
    onSuccess: (r: { data: { text: string } }) => setKnowledge(r.data.text),
    onError: (e) => toast({ title: "Could not load", description: errText(e), variant: "destructive" }),
  });

  if (!isNew && isLoading) return <div className="py-16 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-6">
      <Link href="/app/properties" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Properties</Link>
      <PageHeader
        icon={Home}
        title={isNew ? "New property" : p?.name ?? "Property"}
        description={isNew ? "Add the details your team and the guest-messaging AI need." : [p?.city, p?.ownerName && `Owner: ${p.ownerName}`].filter(Boolean).join(" · ") || undefined}
        actions={!isNew && p ? (
          <div className="flex flex-wrap items-center gap-2">
            {p.sources.map((s) => <Badge key={s} variant="outline">Synced from {s === "hostaway" ? "Hostaway" : s}</Badge>)}
            <Select value={p.status} onValueChange={(v) => setStatus.mutate(v)}>
              <SelectTrigger className="w-[170px]" data-testid="select-property-status"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(STATUS).map(([k, s]) => <SelectItem key={k} value={k}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="outline" onClick={() => archive.mutate(!p.archivedAt)} data-testid="button-archive-property">
              <Archive className="h-4 w-4 mr-2" />{p.archivedAt ? "Restore" : "Archive"}
            </Button>
          </div>
        ) : undefined}
      />

      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Card className="p-4 space-y-4">
          <h2 className="font-semibold">Property</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={form.name} onChange={set("name")} required data-testid="input-property-name" /></Field>
            <Field label="Owner">
              <Select value={form.ownerId || "none"} onValueChange={(v) => setForm((f) => ({ ...f, ownerId: v === "none" ? "" : v }) as Form)}>
                <SelectTrigger data-testid="select-property-owner"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No owner</SelectItem>
                  {(owners?.data ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Address"><Input value={form.addressLine} onChange={set("addressLine")} data-testid="input-property-address" /></Field>
            <Field label="City"><Input value={form.city} onChange={set("city")} data-testid="input-property-city" /></Field>
            <Field label="Country" hint="2-letter code, e.g. AE"><Input value={form.country} onChange={set("country")} maxLength={2} /></Field>
            <Field label="Postal code"><Input value={form.postalCode} onChange={set("postalCode")} /></Field>
            <Field label="Time zone" hint="Used for check-in times and status"><TimezoneSelect value={form.timezone} onChange={(zone) => setForm((f) => ({ ...f, timezone: zone }) as Form)} testId="select-property-timezone" hint="time" /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Latitude"><Input type="number" step="any" value={form.latitude} onChange={set("latitude")} /></Field>
              <Field label="Longitude"><Input type="number" step="any" value={form.longitude} onChange={set("longitude")} /></Field>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:col-span-2">
              <Field label="Bedrooms"><Input type="number" min={0} value={form.bedrooms} onChange={set("bedrooms")} data-testid="input-property-bedrooms" /></Field>
              <Field label="Bathrooms"><Input type="number" min={0} step="0.5" value={form.bathrooms} onChange={set("bathrooms")} /></Field>
              <Field label="Max guests"><Input type="number" min={1} value={form.maxGuests} onChange={set("maxGuests")} data-testid="input-property-guests" /></Field>
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-4">
          <div>
            <h2 className="font-semibold">Access and Wi-Fi</h2>
            <p className="text-sm text-muted-foreground">Stored encrypted. The AI shares codes only with a guest whose confirmed stay starts soon.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Access method">
              <Select value={form.accessMethod || "none"} onValueChange={(v) => setForm((f) => ({ ...f, accessMethod: v === "none" ? "" : v }) as Form)}>
                <SelectTrigger data-testid="select-access-method"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not set</SelectItem>
                  {Object.entries(ACCESS_METHOD).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Codes / where the key is"><Input value={form.accessDetails} onChange={set("accessDetails")} autoComplete="off" data-testid="input-access-details" /></Field>
            <Field label="Wi-Fi network"><Input value={form.wifiName} onChange={set("wifiName")} data-testid="input-wifi-name" /></Field>
            <Field label="Wi-Fi password"><Input value={form.wifiPassword} onChange={set("wifiPassword")} autoComplete="off" data-testid="input-wifi-password" /></Field>
          </div>
        </Card>

        <Card className="p-4 space-y-4">
          <h2 className="font-semibold">Check-in, check-out and rules</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Check-in from"><Input type="time" value={form.checkInTime} onChange={set("checkInTime")} data-testid="input-checkin-time" /></Field>
            <Field label="Check-out by"><Input type="time" value={form.checkOutTime} onChange={set("checkOutTime")} data-testid="input-checkout-time" /></Field>
            <Field label="Check-in instructions"><Textarea rows={3} value={form.checkInInstructions} onChange={set("checkInInstructions")} /></Field>
            <Field label="Check-out instructions"><Textarea rows={3} value={form.checkOutInstructions} onChange={set("checkOutInstructions")} /></Field>
            <Field label="Parking"><Textarea rows={2} value={form.parking} onChange={set("parking")} /></Field>
            <Field label="House rules"><Textarea rows={2} value={form.houseRules} onChange={set("houseRules")} data-testid="input-house-rules" /></Field>
          </div>
        </Card>

        {!isNew && p && <CustomFieldsEditor entity="property" recordId={p.id} />}
        <Card className="p-4 space-y-4">
          <h2 className="font-semibold">Appliances</h2>
          <Rows rows={appliances} setRows={setAppliances} empty={{ name: "" }} addLabel="Add appliance" testId="rows-appliances"
            columns={[{ key: "name", label: "Appliance" }, { key: "brand", label: "Brand" }, { key: "model", label: "Model" }, { key: "warrantyUntil", label: "Warranty until", type: "date", width: "w-[160px]" }]} />
        </Card>

        <Card className="p-4 space-y-4">
          <h2 className="font-semibold">Photos</h2>
          <Rows rows={photos} setRows={setPhotos} empty={{ url: "" }} addLabel="Add photo link" testId="rows-photos"
            columns={[{ key: "url", label: "Image link (https://…)" }, { key: "caption", label: "Caption" }]} />
        </Card>

        <Card className="p-4 space-y-4">
          <h2 className="font-semibold">Emergency contacts</h2>
          <Rows rows={contacts} setRows={setContacts} empty={{ name: "" }} addLabel="Add contact" testId="rows-emergency"
            columns={[{ key: "name", label: "Name" }, { key: "role", label: "Role (plumber, building…)" }, { key: "phone", label: "Phone" }]} />
        </Card>

        <Card className="p-4 space-y-2">
          <h2 className="font-semibold">Internal notes</h2>
          <Textarea rows={3} value={form.notes} onChange={set("notes")} placeholder="Only your team sees these." />
        </Card>

        <div className="flex flex-wrap justify-end gap-2">
          {!isNew && <Button type="button" variant="outline" onClick={() => showKnowledge.mutate()} disabled={showKnowledge.isPending} data-testid="button-show-knowledge">What the AI knows</Button>}
          <Button type="submit" disabled={save.isPending || !form.name.trim()} data-testid="button-save-property">
            {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{isNew ? "Add property" : "Save"}
          </Button>
        </div>
      </form>

      {!isNew && p && (
        <>
          <IcalFeeds propertyId={p.id} />
          <SmartLockCard propertyId={p.id} />
          <SuppliesCard propertyId={p.id} />
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Upcoming bookings</h2>
              <Link href={`/app/reservations?property=${p.id}`} className="text-sm underline">All reservations</Link>
            </div>
            <ReservationTable rows={upcoming?.data ?? []} hideProperty empty="No upcoming bookings." />
          </Card>
          <EntityTasks link={{ propertyId: p.id }} title="Tasks" defaultType="cleaning" description="Turnover cleans, visits and other work at this property." />
        </>
      )}

      <Dialog open={knowledge !== null} onOpenChange={(o) => !o && setKnowledge(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>What the guest-messaging AI knows</DialogTitle>
            <DialogDescription>Shown with access codes, as for a guest who checks in soon. Other guests get the same without codes.</DialogDescription>
          </DialogHeader>
          <pre className="whitespace-pre-wrap text-sm bg-muted rounded-md p-3 max-h-[60vh] overflow-y-auto" data-testid="text-knowledge">{knowledge}</pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
