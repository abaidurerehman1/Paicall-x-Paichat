/**
 * HHO-02: /app/properties. The portfolio (status at a glance), owners and their fee terms, and
 * the guest-messaging AI settings (HHO-03). A property opens on /app/properties/:id.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BedDouble, Home, Loader2, Pencil, Plus, Trash2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH, STATUS, type Owner, type Property } from "@/components/holiday-homes/shared";
import { OwnerPortalDialog, OwnerStatementDialog } from "@/components/holiday-homes/OwnerTools";
import { ConciergeTab } from "@/components/holiday-homes/ConciergeTab";
import { useAssignees } from "@/components/tasks/TaskParts";
import { assigneeKey, parseAssigneeKey, personLabel } from "@/components/tasks/api";
import { isIntegrationShown } from "@/lib/hidden-integrations";

function PropertiesTab() {
  const [archived, setArchived] = useState(false);
  const { data, isLoading } = useQuery<{ data: Property[] }>({ queryKey: [`${HH}/properties${archived ? "?archived=1" : ""}`], staleTime: 0, refetchInterval: 60_000 });
  const rows = data?.data ?? [];
  const counts = rows.reduce<Record<string, number>>((m, p) => { if (!p.archivedAt) m[p.status] = (m[p.status] ?? 0) + 1; return m; }, {});
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {Object.entries(STATUS).filter(([k]) => counts[k]).map(([k, s]) => <Badge key={k} variant={s.tone}>{counts[k]} {s.label.toLowerCase()}</Badge>)}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <Switch checked={archived} onCheckedChange={setArchived} data-testid="switch-show-archived" /> Show archived
        </label>
      </div>
      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <EmptyState icon={Home} title="No properties yet" description={isIntegrationShown("hostaway") ? "Add a property, or connect Hostaway in Integrations to import your listings." : "Add your first property."}
          action={<Button asChild><Link href="/app/properties/new"><Plus className="h-4 w-4 mr-2" />Add property</Link></Button>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <Link key={p.id} href={`/app/properties/${p.id}`}>
              <Card className="p-4 space-y-2 cursor-pointer hover:border-primary/50 transition-colors h-full" data-testid={`card-property-${p.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-semibold truncate">{p.name}</h3>
                    <p className="text-sm text-muted-foreground truncate">{[p.addressLine, p.city].filter(Boolean).join(", ") || "No address yet"}</p>
                  </div>
                  <Badge variant={p.archivedAt ? "outline" : STATUS[p.status]?.tone ?? "secondary"} data-testid={`status-property-${p.id}`}>
                    {p.archivedAt ? "Archived" : STATUS[p.status]?.label ?? p.status}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {p.bedrooms !== null && <span className="inline-flex items-center gap-1"><BedDouble className="h-3 w-3" />{p.bedrooms} bedroom{p.bedrooms === 1 ? "" : "s"}</span>}
                  {p.maxGuests !== null && <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" />{p.maxGuests} guests</span>}
                  {p.ownerName && <span>Owner: {p.ownerName}</span>}
                  {p.sources.includes("hostaway") && <span>Hostaway</span>}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

const FEE_TYPE: Record<string, string> = { percentage: "% of revenue", fixed_per_booking: "Fixed per booking", fixed_monthly: "Fixed per month" };
const emptyOwner = { name: "", email: "", phone: "", feeType: "percentage", feeValue: "20", feeBasis: "net", notes: "", statementEmail: false };

function OwnersTab() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Owner[] }>({ queryKey: [`${HH}/owners`], staleTime: 0 });
  const [editing, setEditing] = useState<{ id: string | null; form: typeof emptyOwner } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) });
  const save = useMutation({
    mutationFn: async () => {
      const f = editing!.form;
      const body = { name: f.name, email: f.email.trim() || null, phone: f.phone.trim() || null, feeType: f.feeType, feeValue: Number(f.feeValue) || 0, feeBasis: f.feeBasis, notes: f.notes.trim() || null, statementEmail: Boolean(f.email.trim()) && f.statementEmail };
      return (await apiRequest(editing!.id ? "PUT" : "POST", editing!.id ? `${HH}/owners/${editing!.id}` : `${HH}/owners`, body)).json();
    },
    onSuccess: () => { refresh(); setEditing(null); toast({ title: "Owner saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${HH}/owners/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Owner removed", description: "Their properties now have no owner." }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const f = editing?.form;
  const setF = (k: keyof typeof emptyOwner, v: string | boolean) => setEditing((e) => e && { ...e, form: { ...e.form, [k]: v } });
  const [portal, setPortal] = useState<Owner | null>(null);
  const [statement, setStatement] = useState<Owner | null>(null);
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Owners</h2>
          <p className="text-sm text-muted-foreground">Owners are added to Contacts too. Their fee terms are used for owner statements.</p>
        </div>
        <Button onClick={() => setEditing({ id: null, form: { ...emptyOwner } })} data-testid="button-add-owner"><Plus className="h-4 w-4 mr-2" />Add owner</Button>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !(data?.data.length) ? (
        <p className="text-sm text-muted-foreground">No owners yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Contact</TableHead><TableHead>Fee</TableHead><TableHead>Properties</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {data!.data.map((o) => (
                <TableRow key={o.id} data-testid={`row-owner-${o.id}`}>
                  <TableCell className="font-medium">{o.name}</TableCell>
                  <TableCell className="text-sm">{[o.email, o.phone].filter(Boolean).join(" · ") || "—"}</TableCell>
                  <TableCell className="text-sm">{o.feeType === "percentage" ? `${o.feeValue}% of ${o.feeBasis}` : `${o.feeValue} ${FEE_TYPE[o.feeType].toLowerCase()}`}</TableCell>
                  <TableCell>{o.propertyCount}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => setStatement(o)} data-testid={`button-statement-${o.id}`}>Statement</Button>
                    <Button size="sm" variant="ghost" onClick={() => setPortal(o)} data-testid={`button-portal-${o.id}`}>Portal</Button>
                    <Button size="icon" variant="ghost" aria-label="Edit owner" onClick={() => setEditing({ id: o.id, form: { name: o.name, email: o.email ?? "", phone: o.phone ?? "", feeType: o.feeType, feeValue: String(o.feeValue), feeBasis: o.feeBasis, notes: o.notes ?? "", statementEmail: o.statementEmail } })}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" aria-label="Remove owner" className="text-destructive" onClick={() => remove.mutate(o.id)}><Trash2 className="h-4 w-4" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing?.id ? "Edit owner" : "Add owner"}</DialogTitle></DialogHeader>
          {f && (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <div className="space-y-1.5 sm:col-span-2"><Label>Name</Label><Input value={f.name} onChange={(e) => setF("name", e.target.value)} required data-testid="input-owner-name" /></div>
              <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={f.email} onChange={(e) => setF("email", e.target.value)} data-testid="input-owner-email" /></div>
              <div className="space-y-1.5"><Label>Phone</Label><Input value={f.phone} onChange={(e) => setF("phone", e.target.value)} /></div>
              <div className="space-y-1.5">
                <Label>Management fee</Label>
                <Select value={f.feeType} onValueChange={(v) => setF("feeType", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(FEE_TYPE).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>{f.feeType === "percentage" ? "Percent" : "Amount"}</Label><Input type="number" min={0} step="0.01" value={f.feeValue} onChange={(e) => setF("feeValue", e.target.value)} data-testid="input-owner-fee" /></div>
              {f.feeType === "percentage" && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Calculated on</Label>
                  <Select value={f.feeBasis} onValueChange={(v) => setF("feeBasis", v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="net">Net revenue (after channel fees)</SelectItem><SelectItem value="gross">Gross revenue</SelectItem></SelectContent>
                  </Select>
                </div>
              )}
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <Switch checked={f.statementEmail} onCheckedChange={(v) => setF("statementEmail", v)} disabled={!f.email} data-testid="switch-statement-email" />
                Email them their statement (PDF) every month
              </label>
              <DialogFooter className="sm:col-span-2">
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                <Button type="submit" disabled={save.isPending || !f.name.trim()} data-testid="button-save-owner">{save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {portal && <OwnerPortalDialog owner={portal} onClose={() => setPortal(null)} />}
      {statement && <OwnerStatementDialog owner={statement} onClose={() => setStatement(null)} />}
    </Card>
  );
}

type TeamPerson = { type: "user" | "team_member" | "staff"; id: string };
type HhSettings = {
  aiGuestReplies: { enabled: boolean; chatbotId: string | null }; shareAccessDays: number; issueTriage: { enabled: boolean; replyToGuest: boolean };
  turnoverTasks: {
    enabled: boolean; assignee: TeamPerson | null; autoAssign: boolean; checklist: string[];
    photosRequired: number; inspection: { required: boolean; assignee: TeamPerson | null }; alertBeforeCheckInMinutes: number;
  };
};

function GuestAiTab() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: HhSettings }>({ queryKey: [`${HH}/settings`] });
  const { data: botsRaw } = useQuery<any>({ queryKey: ["/api/chat-platform/chatbots"] });
  const bots: Array<{ id: string; name: string }> = (Array.isArray(botsRaw) ? botsRaw : botsRaw?.data ?? []).map((b: any) => ({ id: String(b.id), name: String(b.name) }));
  const [enabled, setEnabled] = useState(false);
  const [chatbotId, setChatbotId] = useState("");
  const [days, setDays] = useState("1");
  const [triage, setTriage] = useState({ enabled: true, replyToGuest: true });
  useEffect(() => {
    if (!data?.data) return;
    setEnabled(data.data.aiGuestReplies.enabled);
    setChatbotId(data.data.aiGuestReplies.chatbotId ?? "");
    setDays(String(data.data.shareAccessDays));
    setTriage(data.data.issueTriage);
  }, [data?.data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${HH}/settings`, { aiGuestReplies: { enabled, chatbotId: chatbotId || null }, shareAccessDays: Number(days), issueTriage: triage })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${HH}/settings`] }); toast({ title: enabled ? "The AI now answers booking guests" : "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="p-4 space-y-4 max-w-2xl">
      <div>
        <h2 className="font-semibold">AI replies to booking guests</h2>
        <p className="text-sm text-muted-foreground">
          Messages from Airbnb, Booking.com and Vrbo guests arrive in the Inbox through your PMS{isIntegrationShown("hostaway") ? " (Hostaway)" : ""}. The AI answers from the chatbot's
          knowledge plus the booking and the property's details. Handover rules apply, and staff can take over at any time.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={enabled} onCheckedChange={setEnabled} data-testid="switch-guest-ai" /> Let the AI answer guests</label>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Chatbot</Label>
          <Select value={chatbotId || "none"} onValueChange={(v) => setChatbotId(v === "none" ? "" : v)}>
            <SelectTrigger data-testid="select-guest-chatbot"><SelectValue placeholder="Choose a chatbot" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Choose a chatbot</SelectItem>
              {bots.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Share door codes and Wi-Fi from</Label>
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger data-testid="select-share-days"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Check-in day</SelectItem>
              {[1, 2, 3, 7].map((d) => <SelectItem key={d} value={String(d)}>{d} day{d === 1 ? "" : "s"} before check-in</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-2 border-t pt-4">
        <h3 className="font-medium">Problems guests report</h3>
        <p className="text-sm text-muted-foreground">
          When a guest writes that something is broken, a maintenance ticket is opened and emergencies (water leak, gas, locked out at night …) alert you at once.
          For Wi-Fi and AC the guest first gets troubleshooting steps.
        </p>
        <label className="flex items-center gap-2 text-sm"><Switch checked={triage.enabled} onCheckedChange={(v) => setTriage((t) => ({ ...t, enabled: v }))} data-testid="switch-issue-triage" /> Open tickets from guests' messages</label>
        <label className="flex items-center gap-2 text-sm"><Switch checked={triage.replyToGuest} disabled={!triage.enabled} onCheckedChange={(v) => setTriage((t) => ({ ...t, replyToGuest: v }))} data-testid="switch-issue-reply" /> Answer the guest (troubleshooting, "reported", status updates)</label>
      </div>
      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending || (enabled && !chatbotId)} data-testid="button-save-guest-ai">
          {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
        </Button>
      </div>
    </Card>
  );
}

/** OPS-01: a turnover-clean task for every checkout, for the chosen cleaner, with this checklist. */
function TurnoversTab() {
  const { toast } = useToast();
  const people = useAssignees();
  const { data } = useQuery<{ data: HhSettings }>({ queryKey: [`${HH}/settings`] });
  const [enabled, setEnabled] = useState(true);
  const [cleaner, setCleaner] = useState("");
  const [autoAssign, setAutoAssign] = useState(false);
  const [checklist, setChecklist] = useState("");
  const [photos, setPhotos] = useState("2");
  const [inspect, setInspect] = useState(true);
  const [inspector, setInspector] = useState("");
  const [alertHours, setAlertHours] = useState("3");
  useEffect(() => {
    if (!data?.data) return;
    const t = data.data.turnoverTasks;
    setEnabled(t.enabled);
    setCleaner(assigneeKey(t.assignee));
    setAutoAssign(t.autoAssign);
    setChecklist(t.checklist.join("\n"));
    setPhotos(String(t.photosRequired));
    setInspect(t.inspection.required);
    setInspector(assigneeKey(t.inspection.assignee));
    setAlertHours(String(t.alertBeforeCheckInMinutes / 60));
  }, [data?.data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${HH}/settings`, {
      turnoverTasks: {
        enabled, assignee: parseAssigneeKey(cleaner), autoAssign, checklist: checklist.split("\n").map((x) => x.trim()).filter(Boolean),
        photosRequired: Math.max(0, Math.min(10, Math.round(Number(photos) || 0))),
        inspection: { required: inspect, assignee: parseAssigneeKey(inspector) },
        alertBeforeCheckInMinutes: Math.max(0, Math.min(1440, Math.round((Number(alertHours) || 0) * 60))),
      },
    })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${HH}/settings`] }); toast({ title: "Turnover settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="p-4 space-y-4 max-w-2xl">
      <div>
        <h2 className="font-semibold">Turnover cleans</h2>
        <p className="text-sm text-muted-foreground">
          Every booking gets a cleaning task in Tasks, due at the property's check-out time. If the booking moves the task moves too, and if it is
          cancelled the task is cancelled, unless the clean has already started.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={enabled} onCheckedChange={setEnabled} data-testid="switch-turnover-tasks" /> Create a turnover task for every checkout</label>
      <div className="space-y-1.5">
        <Label>Give them to</Label>
        <Select value={cleaner || "none"} onValueChange={(v) => setCleaner(v === "none" ? "" : v)}>
          <SelectTrigger className="max-w-sm" data-testid="select-turnover-cleaner"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Nobody fixed</SelectItem>
            {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{personLabel(p)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={autoAssign} disabled={Boolean(cleaner)} onCheckedChange={setAutoAssign} data-testid="switch-turnover-auto" />
        Otherwise give each one to the best available cleaner (cleaning skill, covers the area, working and not on leave)
      </label>
      <div className="space-y-1.5">
        <Label>Checklist (one item per line)</Label>
        <Textarea rows={7} value={checklist} onChange={(e) => setChecklist(e.target.value)} data-testid="input-turnover-checklist" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Photos the cleaner must send before Done</Label>
          <Input type="number" min={0} max={10} value={photos} onChange={(e) => setPhotos(e.target.value)} className="max-w-[120px]" data-testid="input-turnover-photos" />
          <p className="text-xs text-muted-foreground">On WhatsApp or the staff app. 0 = none. The office can still complete it by hand.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Alert me if not done this many hours before check-in</Label>
          <Input type="number" min={0} max={24} step="0.5" value={alertHours} onChange={(e) => setAlertHours(e.target.value)} className="max-w-[120px]" data-testid="input-turnover-alert" />
          <p className="text-xs text-muted-foreground">With a suggested backup cleaner you can hand it to in one tap on WhatsApp. 0 = off.</p>
        </div>
      </div>
      <div className="space-y-2 rounded-md border p-3">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={inspect} onCheckedChange={setInspect} data-testid="switch-turnover-inspection" />
          Inspect after each clean: the property turns "Ready" only once the inspection is done
        </label>
        {inspect && (
          <div className="space-y-1.5">
            <Label>Inspector</Label>
            <Select value={inspector || "auto"} onValueChange={(v) => setInspector(v === "auto" ? "" : v)}>
              <SelectTrigger className="max-w-sm" data-testid="select-turnover-inspector"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Best available inspector, else me</SelectItem>
                {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{personLabel(p)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-turnovers">
          {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
        </Button>
      </div>
    </Card>
  );
}

export default function PropertiesPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        icon={Home}
        title="Properties"
        description="Your holiday homes, their status, owners and the details guests ask about."
        actions={<Button asChild data-testid="button-new-property"><Link href="/app/properties/new"><Plus className="h-4 w-4 mr-2" />Add property</Link></Button>}
      />
      <Tabs defaultValue={new URLSearchParams(window.location.search).get("tab") ?? "properties"}>
        <TabsList>
          <TabsTrigger value="properties">Properties</TabsTrigger>
          <TabsTrigger value="owners" data-testid="tab-owners">Owners</TabsTrigger>
          <TabsTrigger value="ai" data-testid="tab-guest-ai">Guest messages</TabsTrigger>
          <TabsTrigger value="concierge" data-testid="tab-concierge">Concierge</TabsTrigger>
          <TabsTrigger value="turnovers" data-testid="tab-turnovers">Turnovers</TabsTrigger>
        </TabsList>
        <TabsContent value="properties" className="mt-4"><PropertiesTab /></TabsContent>
        <TabsContent value="owners" className="mt-4"><OwnersTab /></TabsContent>
        <TabsContent value="ai" className="mt-4"><GuestAiTab /></TabsContent>
        <TabsContent value="concierge" className="mt-4"><ConciergeTab /></TabsContent>
        <TabsContent value="turnovers" className="mt-4"><TurnoversTab /></TabsContent>
      </Tabs>
    </div>
  );
}
