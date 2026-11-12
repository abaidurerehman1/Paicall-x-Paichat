/**
 * /app/contacts/:id (PLT-05): one person, every channel. Identities, details, tags, consent,
 * campaigns, a timeline across calls / chat / WhatsApp / email / CRM / appointments / forms,
 * manual merge (audited), and the person's data export / erasure (PLT-14).
 */
import { CustomFieldsEditor } from "@/components/custom-fields/CustomFields";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useRoute } from "wouter";
import {
  ArrowLeft, Bot, Building2, Calendar, FileText, Loader2, Mail, Megaphone, MessageCircle, MessageSquare,
  Pencil, Phone, PhoneIncoming, PhoneOutgoing, Plus, Search, ShieldCheck, Tag, Trash2, Users, X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatWhen, type PersonListItem } from "@/components/contacts/PeopleList";
import { ContactConversations } from "@/components/conversations/ContactConversations";
import { CallConsentEditor, type CallConsent } from "@/components/calling/CallConsentEditor";
import { MessagingConsentPanel } from "@/components/calling/MessagingConsentPanel";
import { EntityTasks } from "@/components/tasks/TaskParts";
import { PrivacyActions } from "@/components/contacts/PrivacyActions";

type Identity = { id: string; type: string; value: string; isPrimary: boolean; source: string | null };
type Contact = {
  id: string;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  tags: string[];
  consent: Record<string, CallConsent>;
  timezone: string | null;
  source: string | null;
  redirectedFrom: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  identities: Identity[];
  campaigns: { id: string; name: string; status: string; addedAt: string; campaignContactId?: string }[];
  counts: { calls: number; leads: number; chats: number; appointments: number; forms: number };
};
type TimelineEvent = {
  id: string;
  at: string;
  channel: string;
  title: string;
  detail?: string | null;
  status?: string | null;
  direction?: string | null;
  link?: string | null;
  meta?: Record<string, any>;
};
type Merge = { id: string; mergedName: string | null; movedCounts: Record<string, number>; reason: string | null; createdAt: string; mergedByMemberId: string | null };

const CHANNEL_ICON: Record<string, typeof Phone> = {
  call: Phone, chat: MessageSquare, whatsapp: MessageCircle, email: Mail, campaign: Megaphone,
  crm: Building2, appointment: Calendar, form: FileText, contact: Users,
};
const CONSENT_CHANNELS = [
  { id: "call", label: "Calls" },
  { id: "sms", label: "SMS" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "email", label: "Email" },
];

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}

export default function ContactDetail() {
  const [, params] = useRoute("/app/contacts/:id");
  const id = params?.id ?? "";
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const key = `/api/global-contacts/${id}`;
  const { data, isLoading, error } = useQuery<{ data: Contact }>({ queryKey: [key], enabled: Boolean(id) });
  const contact = data?.data;
  const realId = contact?.id ?? id;
  const { data: tl } = useQuery<{ data: TimelineEvent[] }>({ queryKey: [`/api/global-contacts/${realId}/timeline?limit=200`], enabled: Boolean(contact) });
  const { data: merges } = useQuery<{ data: Merge[] }>({ queryKey: [`/api/global-contacts/${realId}/merges`], enabled: Boolean(contact) });
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [newIdentity, setNewIdentity] = useState<{ type: string; value: string }>({ type: "phone", value: "" });
  const [newTag, setNewTag] = useState("");
  const [channelFilter, setChannelFilter] = useState("all");

  const refresh = (targetId = realId) => {
    queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/global-contacts") });
    if (targetId !== id) setLocation(`/app/contacts/${targetId}`);
  };

  const patch = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("PATCH", `/api/global-contacts/${realId}`, body)).json(),
    onSuccess: () => refresh(),
    onError: (e) => toast({ title: "Could not save", description: errorMessage(e), variant: "destructive" }),
  });

  const addIdentity = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/global-contacts/${realId}/identities`, newIdentity)).json(),
    onSuccess: () => {
      setNewIdentity({ type: newIdentity.type, value: "" });
      refresh();
    },
    onError: (e: any) => {
      const other = e?.data?.contactId;
      toast({
        title: "Not added",
        description: errorMessage(e),
        variant: "destructive",
        action: other ? (
          <Button size="sm" variant="outline" onClick={() => setLocation(`/app/contacts/${other}`)}>Open it</Button>
        ) as any : undefined,
      });
    },
  });

  const removeIdentity = useMutation({
    mutationFn: async (identityId: string) => (await apiRequest("DELETE", `/api/global-contacts/${realId}/identities/${identityId}`)).json(),
    onSuccess: () => refresh(),
    onError: (e) => toast({ title: "Could not remove", description: errorMessage(e), variant: "destructive" }),
  });

  const events = tl?.data ?? [];
  const channels = useMemo(() => [...new Set(events.map((e) => e.channel))], [events]);
  const shown = channelFilter === "all" ? events : events.filter((e) => e.channel === channelFilter);

  if (isLoading) return <div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  if (error || !contact) {
    return (
      <div className="space-y-4">
        <Link href="/app/contacts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"><ArrowLeft className="h-4 w-4" /> Contacts</Link>
        <EmptyState icon={Users} title="Contact not found" description={error ? errorMessage(error) : undefined} />
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="contact-detail">
      <Link href="/app/contacts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"><ArrowLeft className="h-4 w-4" /> Contacts</Link>
      <PageHeader
        title={contact.displayName}
        description={[contact.company, contact.source ? `first seen via ${contact.source}` : null].filter(Boolean).join(" · ") || undefined}
        icon={Users}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditing(true)} data-testid="button-edit-contact"><Pencil className="mr-2 h-4 w-4" />Edit</Button>
            <Button variant="outline" onClick={() => setMerging(true)} data-testid="button-merge-contact"><Users className="mr-2 h-4 w-4" />Merge</Button>
            <PrivacyActions contactId={contact.id} name={contact.displayName} />
          </div>
        }
      />
      {contact.redirectedFrom && (
        <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">The contact you opened was merged into this one.</div>
      )}

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-6">
          <EntityTasks link={{ contactId: contact.id }} title="Tasks and follow-ups" defaultType="follow_up" defaultTitle={`Follow up with ${contact.displayName ?? "this contact"}`} />
          <Card className="space-y-3 p-4">
            <h3 className="font-medium">Phones & emails</h3>
            <ul className="space-y-2" data-testid="list-identities">
              {contact.identities.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    {i.type === "phone" ? <Phone className="h-4 w-4 shrink-0 text-muted-foreground" /> : i.type === "email" ? <Mail className="h-4 w-4 shrink-0 text-muted-foreground" /> : <Tag className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    <span className="truncate">{i.value}</span>
                    {i.isPrimary && <Badge variant="secondary">primary</Badge>}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => removeIdentity.mutate(i.id)} aria-label={`Remove ${i.value}`}><X className="h-4 w-4" /></Button>
                </li>
              ))}
              {contact.identities.length === 0 && <li className="text-sm text-muted-foreground">None yet</li>}
            </ul>
            <div className="flex gap-2">
              <Select value={newIdentity.type} onValueChange={(type) => setNewIdentity({ ...newIdentity, type })}>
                <SelectTrigger className="w-[110px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="phone">Phone</SelectItem>
                  <SelectItem value="email">Email</SelectItem>
                  <SelectItem value="instagram">Instagram</SelectItem>
                  <SelectItem value="facebook">Facebook</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
              <Input value={newIdentity.value} onChange={(e) => setNewIdentity({ ...newIdentity, value: e.target.value })} placeholder={newIdentity.type === "email" ? "name@example.com" : newIdentity.type === "phone" ? "+92 300 1234567" : "handle"} data-testid="input-new-identity" />
              <Button size="icon" onClick={() => addIdentity.mutate()} disabled={!newIdentity.value.trim() || addIdentity.isPending} aria-label="Add"><Plus className="h-4 w-4" /></Button>
            </div>
          </Card>

          {contact && <CustomFieldsEditor entity="contact" recordId={contact.id} />}
          <Card className="space-y-3 p-4">
            <h3 className="font-medium">Tags</h3>
            <div className="flex flex-wrap gap-1">
              {contact.tags.map((t) => (
                <Badge key={t} variant="outline" className="gap-1">
                  {t}
                  <button onClick={() => patch.mutate({ tags: contact.tags.filter((x) => x !== t) })} aria-label={`Remove tag ${t}`}><X className="h-3 w-3" /></button>
                </Badge>
              ))}
              {contact.tags.length === 0 && <span className="text-sm text-muted-foreground">No tags</span>}
            </div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newTag.trim()) { patch.mutate({ tags: [...contact.tags, newTag.trim()] }); setNewTag(""); } }}>
              <Input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="Add a tag" data-testid="input-new-tag" />
              <Button size="icon" type="submit" disabled={!newTag.trim()} aria-label="Add tag"><Plus className="h-4 w-4" /></Button>
            </form>
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="inline-flex items-center gap-2 font-medium"><ShieldCheck className="h-4 w-4" />Consent</h3>
            {CONSENT_CHANNELS.map((c) => {
              const v = contact.consent?.[c.id]?.status ?? "unknown";
              return (
                <div key={c.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>{c.label}</span>
                  <Select value={v} onValueChange={(status) => patch.mutate({ consent: { [c.id]: status === "unknown" ? null : { status } } })}>
                    <SelectTrigger className="h-8 w-[130px]" data-testid={`select-consent-${c.id}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unknown">Not recorded</SelectItem>
                      <SelectItem value="granted">Allowed</SelectItem>
                      <SelectItem value="denied">Opted out</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
            <CallConsentEditor consent={contact.consent?.call} timezone={contact.timezone} saving={patch.isPending} onSave={(body) => patch.mutate(body)} />
          </Card>

          <MessagingConsentPanel contactId={contact.id} />

          <Card className="space-y-2 p-4">
            <h3 className="font-medium">Campaigns</h3>
            {contact.campaigns.length === 0 ? (
              <p className="text-sm text-muted-foreground">Not in any campaign</p>
            ) : (
              <ul className="space-y-1 text-sm" data-testid="list-contact-campaigns">
                {contact.campaigns.map((c) => (
                  <li key={c.campaignContactId ?? c.id} className="flex justify-between gap-2">
                    <Link href={`/app/campaigns/${c.id}`} className="truncate hover:underline">{c.name}</Link>
                    <Badge variant="outline">{c.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {(merges?.data?.length ?? 0) > 0 && (
            <Card className="space-y-2 p-4">
              <h3 className="font-medium">Merge history</h3>
              <ul className="space-y-2 text-sm">
                {merges!.data.map((m) => (
                  <li key={m.id}>
                    Merged <span className="font-medium">{m.mergedName || "a contact"}</span> · {formatWhen(m.createdAt)}
                    {m.reason && <div className="text-xs text-muted-foreground">“{m.reason}”</div>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="min-w-0 space-y-6">
        <ContactConversations contactId={contact.id} />
        <Card className="p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">Timeline</h3>
            <div className="flex flex-wrap gap-1">
              {["all", ...channels].map((c) => (
                <Button key={c} size="sm" variant={channelFilter === c ? "default" : "outline"} onClick={() => setChannelFilter(c)} className="h-7 capitalize">{c}</Button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">No activity yet.</p>
          ) : (
            <ol className="relative space-y-4 border-l border-border pl-6" data-testid="list-timeline">
              {shown.map((e) => {
                const Icon = e.channel === "call" ? (e.direction && /^in/i.test(e.direction) ? PhoneIncoming : PhoneOutgoing) : e.channel === "whatsapp" && /AI agent/.test(e.title) ? Bot : CHANNEL_ICON[e.channel] ?? FileText;
                return (
                  <li key={e.id} className="relative" data-testid={`timeline-${e.channel}`}>
                    <span className="absolute -left-[33px] flex h-6 w-6 items-center justify-center rounded-full border border-border bg-background">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium">
                        {e.link ? <Link href={e.link} className="hover:underline">{e.title}</Link> : e.title}
                      </span>
                      <span className="text-xs text-muted-foreground">{new Date(e.at).toLocaleString()}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-2 text-xs text-muted-foreground">
                      {e.status && <Badge variant="outline">{e.status}</Badge>}
                      {e.meta?.duration ? <span>{Math.round(Number(e.meta.duration))}s</span> : null}
                      {e.meta?.messages ? <span>{e.meta.messages} messages</span> : null}
                    </div>
                    {e.detail && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{e.detail}</p>}
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
        </div>
      </div>

      {editing && <EditDialog contact={contact} saving={patch.isPending} onClose={() => setEditing(false)} onSave={(body) => patch.mutate(body, { onSuccess: () => setEditing(false) })} />}
      {merging && <MergeDialog contact={contact} onClose={() => setMerging(false)} onMerged={() => { setMerging(false); refresh(); toast({ title: "Contacts merged" }); }} />}
    </div>
  );
}

function EditDialog({ contact, saving, onClose, onSave }: { contact: Contact; saving: boolean; onClose: () => void; onSave: (b: Record<string, unknown>) => void }) {
  const [firstName, setFirstName] = useState(contact.firstName ?? "");
  const [lastName, setLastName] = useState(contact.lastName ?? "");
  const [displayName, setDisplayName] = useState(contact.displayName ?? "");
  const [company, setCompany] = useState(contact.company ?? "");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit contact</DialogTitle></DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>First name</Label><Input value={firstName} onChange={(e) => setFirstName(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Last name</Label><Input value={lastName} onChange={(e) => setLastName(e.target.value)} /></div>
          </div>
          <div className="space-y-1.5"><Label>Display name</Label><Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} data-testid="input-contact-display-name" /></div>
          <div className="space-y-1.5"><Label>Company</Label><Input value={company} onChange={(e) => setCompany(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave({ firstName, lastName, displayName, company })} disabled={saving} data-testid="button-save-contact">
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MergeDialog({ contact, onClose, onMerged }: { contact: Contact; onClose: () => void; onMerged: () => void }) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [other, setOther] = useState<PersonListItem | null>(null);
  const [reason, setReason] = useState("");
  const q = new URLSearchParams({ limit: "10" });
  if (search.trim()) q.set("search", search.trim());
  const { data } = useQuery<{ data: PersonListItem[] }>({ queryKey: [`/api/global-contacts?${q.toString()}`] });
  const candidates = (data?.data ?? []).filter((p) => p.id !== contact.id);
  const merge = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/global-contacts/${contact.id}/merge`, { mergeContactId: other!.id, reason })).json(),
    onSuccess: onMerged,
    onError: (e) => toast({ title: "Could not merge", description: errorMessage(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Merge into {contact.displayName}</DialogTitle>
          <DialogDescription>
            Pick the duplicate. Its phones, emails, calls, chats, campaigns and history move to {contact.displayName}. The merge is recorded and cannot be undone automatically.
          </DialogDescription>
        </DialogHeader>
        {!other ? (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the duplicate" className="pl-9" data-testid="input-merge-search" />
            </div>
            <ul className="max-h-72 space-y-1 overflow-y-auto">
              {candidates.map((p) => (
                <li key={p.id}>
                  <button className="w-full rounded-md border border-border p-2 text-left text-sm hover:bg-muted/50" onClick={() => setOther(p)} data-testid={`button-merge-pick-${p.id}`}>
                    <div className="font-medium">{p.displayName}</div>
                    <div className="text-xs text-muted-foreground">{p.identities.map((i) => i.value).join(" · ") || "no phone or email"}</div>
                  </button>
                </li>
              ))}
              {candidates.length === 0 && <li className="text-sm text-muted-foreground">No other contacts found</li>}
            </ul>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border border-border p-3">
                <div className="text-xs text-muted-foreground">Keep</div>
                <div className="font-medium">{contact.displayName}</div>
                <div className="text-xs text-muted-foreground">{contact.identities.map((i) => i.value).join(" · ")}</div>
              </div>
              <div className="rounded-md border border-destructive/40 p-3">
                <div className="text-xs text-muted-foreground">Merge in (then hidden)</div>
                <div className="font-medium">{other.displayName}</div>
                <div className="text-xs text-muted-foreground">{other.identities.map((i) => i.value).join(" · ")}</div>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Reason (optional)</Label>
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. same person, new number" data-testid="input-merge-reason" />
            </div>
            <Button variant="ghost" size="sm" onClick={() => setOther(null)}>Choose another</Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => merge.mutate()} disabled={!other || merge.isPending} data-testid="button-confirm-merge">
            {merge.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Merge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
