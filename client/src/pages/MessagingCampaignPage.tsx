/**
 * CMP-03 / CMP-04 / CMP-06: /app/messaging-campaigns/:id — the campaign builder.
 *   1 Audience        lists and segments to include and leave out, or upload a file into a new list (CAL-03)
 *   2 Messages        objective and offer, the sequence (email, SMS, WhatsApp template, AI call, wait, condition,
 *                     task) with AI-written copy, the send window and stop rules
 *   3 Preview & test  each message exactly as a chosen person gets it; test sends
 *   4 Launch          the checks (blocking ones must pass), the start time, approval
 *   Report            per step and channel, people, attribution (CMP-06)
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "wouter";
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Loader2, Megaphone, Plus, Send, Trash2, Upload, Wand2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/layout/PageHeader";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { useLists, refreshLists } from "@/components/contacts/ContactLists";
import { ImportWizard } from "@/components/contacts/ImportWizard";
import { CAMPAIGN_STATUS, DeleteCampaignButton, useDeleteCampaign } from "./MessagingCampaignsPage";
import { ENGAGEMENT_EVENTS, MESSAGE_STEPS, STOP_RULES, TOKENS, type CampaignStep, type StepType } from "@shared/messaging-campaigns";
import { useConfirm } from "@/components/ui/confirm";

type Campaign = {
  id: string; name: string; status: string; objective: string | null; offer: string | null;
  audience: { include: string[]; exclude: string[] }; steps: CampaignStep[];
  settings: { sendWindow: { start: string; end: string; businessDaysOnly: boolean }; stopOn: string[]; fromPhoneNumberId: string | null };
  scheduleAt: string | null; approvalRequestId: string | null; approvalNote: string | null; enrolled: number; launchedAt: string | null;
  pausedReason: string | null; reviewStatus: string | null;
  prospectSearchId: string | null; dailyCap: number | null;
};
const list = (raw: any): any[] => (Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : []);
const STEP_LABEL: Record<StepType, string> = { email: "Email", sms: "SMS", whatsapp: "WhatsApp", call: "AI call", wait: "Wait", condition: "Condition", task: "Task" };
const STOP_LABEL: Record<string, string> = { replied: "they reply", unsubscribed: "they unsubscribe", booked: "they book an appointment", customer: "they become a customer" };

export default function MessagingCampaignPage() {
  const { id } = useParams<{ id: string }>();
  const key = `/api/messaging-campaigns/${id}`;
  const { data, isLoading } = useQuery<{ data: Campaign }>({ queryKey: [key], refetchInterval: (q) => (["scheduled", "starting", "pending_approval", "running"].includes((q.state.data as any)?.data?.status) ? 5000 : false) });
  const c = data?.data;
  const [tab, setTab] = useState("audience");
  useEffect(() => { if (c && !["draft"].includes(c.status) && tab === "audience") setTab("report"); }, [c?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (isLoading || !c) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const draft = c.status === "draft";
  return (
    <div className="space-y-6 p-6" data-testid="messaging-campaign-page">
      <PageHeader title={c.name} description={<span className="flex items-center gap-2"><Badge variant={CAMPAIGN_STATUS[c.status]?.variant ?? "outline"} data-testid="campaign-status">{CAMPAIGN_STATUS[c.status]?.label ?? c.status}</Badge>{c.enrolled ? `${c.enrolled} people` : null}</span>} icon={Megaphone}
        actions={<StatusActions c={c} />} />
      {c.approvalNote && <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-sm" data-testid="approval-note">{c.approvalNote}</p>}
      {c.pausedReason && c.status === "paused" && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm" data-testid="paused-reason">
          <AlertTriangle className="mr-1 inline h-4 w-4" />Paused automatically: {c.pausedReason}. {c.reviewStatus === "needs_review" ? "An admin reviews it before it can resume." : c.reviewStatus === "cleared" ? "An admin cleared it: you can resume." : c.reviewStatus === "blocked" ? "An admin kept it stopped." : ""}
        </p>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="audience" data-testid="tab-audience">1. Audience</TabsTrigger>
          <TabsTrigger value="messages" data-testid="tab-messages">2. Messages</TabsTrigger>
          <TabsTrigger value="preview" data-testid="tab-preview">3. Preview & test</TabsTrigger>
          <TabsTrigger value="launch" data-testid="tab-launch">4. Launch</TabsTrigger>
          <TabsTrigger value="report" data-testid="tab-report" disabled={!c.launchedAt}>Report</TabsTrigger>
        </TabsList>
        <TabsContent value="audience"><AudienceTab c={c} editable={draft} /></TabsContent>
        <TabsContent value="messages"><MessagesTab c={c} editable={draft} /></TabsContent>
        <TabsContent value="preview"><PreviewTab c={c} /></TabsContent>
        <TabsContent value="launch"><LaunchTab c={c} /></TabsContent>
        <TabsContent value="report">{c.launchedAt && <ReportTab c={c} />}</TabsContent>
      </Tabs>
    </div>
  );
}

const refresh = (id: string) => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`/api/messaging-campaigns/${id}`) || q.queryKey[0] === "/api/messaging-campaigns" });

function useSave(c: Campaign) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (patch: Partial<Campaign>) => (await apiRequest("PUT", `/api/messaging-campaigns/${c.id}`, patch)).json(),
    onSuccess: () => { refresh(c.id); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
}

function StatusActions({ c }: { c: Campaign }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const remove = useDeleteCampaign(() => setLocation("/app/messaging-campaigns"));
  const act = useMutation({
    mutationFn: async (path: string) => (await apiRequest("POST", `/api/messaging-campaigns/${c.id}/${path}`)).json(),
    onSuccess: () => refresh(c.id),
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="flex gap-2">
      {["pending_approval", "scheduled"].includes(c.status) && <Button variant="outline" onClick={() => act.mutate("withdraw")} data-testid="button-withdraw">Back to draft</Button>}
      {c.status === "running" && <Button variant="outline" onClick={() => act.mutate("pause")} data-testid="button-pause">Pause</Button>}
      {c.status === "paused" && <Button onClick={() => act.mutate("resume")} disabled={c.reviewStatus === "needs_review" || c.reviewStatus === "blocked"} data-testid="button-resume">Resume</Button>}
      {!["draft", "completed", "cancelled"].includes(c.status) && <Button variant="ghost" onClick={async () => { if (await confirm({ title: "Cancel the campaign?", description: "Nobody gets further messages.", confirmLabel: "Cancel campaign", cancelLabel: "Keep it", destructive: true })) act.mutate("cancel"); }} data-testid="button-cancel-campaign">Cancel</Button>}
      <DeleteCampaignButton c={c} onAsk={() => remove.ask(c)} busy={remove.deleting === c.id} label="Delete" />
    </div>
  );
}

// ── 1. Audience ──────────────────────────────────────────────────────────────────────

/** PRO-06: a prospect campaign reaches the approved prospects of a search, a daily share at a time. */
function ProspectAudience({ c, editable }: { c: Campaign; editable: boolean }) {
  const { data: summary } = useQuery<{ data: { prospects: { searchName: string | null; approved: number; reachable: number; toReview: number; withEmail: number; withPhone: number; enrolled: number; skipped: number; dailyCap: number | null } } }>({
    queryKey: [`/api/messaging-campaigns/${c.id}/audience`], refetchInterval: c.status === "running" ? 10_000 : false,
  });
  const save = useSave(c);
  const [cap, setCap] = useState(String(c.dailyCap ?? 50));
  const p = summary?.data.prospects;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <DataCard title="Prospects" description="Only prospects you approved in the search's review are contacted; opted-out people and anyone blocked by consent or suppression rules are skipped."
        actions={<Link href={`/app/prospecting/searches/${c.prospectSearchId}`}><Button size="sm" variant="outline" data-testid="link-prospect-search">Review prospects</Button></Link>}>
        {!p ? <Loader2 className="h-4 w-4 animate-spin" /> : (
          <div className="space-y-3 text-sm" data-testid="prospect-audience">
            <p>Search: <span className="font-medium">{p.searchName ?? "—"}</span></p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[["Approved", p.approved], ["Reachable", p.reachable], ["Waiting for review", p.toReview], ["Started", p.enrolled]].map(([l, n]) => (
                <div key={l as string} className="rounded-md border p-2"><div className="text-xs text-muted-foreground">{l}</div><div className="text-lg font-semibold">{(n as number).toLocaleString()}</div></div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{p.withEmail} approved with an email · {p.withPhone} with a phone number{p.skipped ? ` · ${p.skipped} skipped (opted out or no consent)` : ""}</p>
            <div className="flex items-end gap-2">
              <div className="space-y-1"><Label>New prospects a day</Label>
                <Input type="number" min={1} max={1000} className="w-32" value={cap} disabled={!editable} onChange={(e) => setCap(e.target.value)} data-testid="input-daily-cap" /></div>
              {editable && <Button size="sm" onClick={() => save.mutate({ dailyCap: Number(cap) } as any)} disabled={save.isPending} data-testid="button-save-cap">Save</Button>}
            </div>
            <p className="text-xs text-muted-foreground">Each day (your time zone) up to this many new prospects start the sequence; everyone keeps to the send window. Pause stops every pending step at once.</p>
          </div>
        )}
      </DataCard>
      <DataCard title="Audience">
        {!p ? <Loader2 className="h-4 w-4 animate-spin" /> : (
          <div className="space-y-2 text-sm" data-testid="audience-summary">
            <p className="text-2xl font-semibold">{p.reachable.toLocaleString()} <span className="text-sm font-normal text-muted-foreground">prospects to contact</span></p>
            <p>{p.dailyCap ?? "—"} a day → about {p.dailyCap ? Math.ceil(p.reachable / p.dailyCap) : "—"} days</p>
          </div>
        )}
      </DataCard>
    </div>
  );
}

function AudienceTab({ c, editable }: { c: Campaign; editable: boolean }) {
  if (c.prospectSearchId) return <ProspectAudience c={c} editable={editable} />;
  return <ListAudience c={c} editable={editable} />;
}

function ListAudience({ c, editable }: { c: Campaign; editable: boolean }) {
  const { toast } = useToast();
  const { data: lists } = useLists();
  const { data: summary } = useQuery<{ data: { total: number; reachable: Record<string, number | null>; sample: Array<{ id: string; name: string }> } }>({ queryKey: [`/api/messaging-campaigns/${c.id}/audience`] });
  const save = useSave(c);
  const confirm = useConfirm();
  const [importTo, setImportTo] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const toggle = (side: "include" | "exclude", id: string, on: boolean) => {
    const a = { include: c.audience.include.filter((x) => x !== id), exclude: c.audience.exclude.filter((x) => x !== id) };
    if (on) a[side].push(id);
    save.mutate({ audience: a });
  };
  const upload = async () => {
    try {
      // The time keeps several uploads on one day apart.
      const when = new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
      const r = await (await apiRequest("POST", "/api/contact-lists", { name: `${c.name}: upload ${when}`, kind: "static" })).json();
      const list = r.data ?? r;
      await (await apiRequest("PUT", `/api/messaging-campaigns/${c.id}`, { audience: { include: [...c.audience.include, list.id], exclude: c.audience.exclude } })).json();
      refreshLists();
      setImportTo({ id: list.id, name: list.name });
    } catch (e) {
      toast({ title: "Not started", description: errText(e), variant: "destructive" });
    }
  };
  const removeList = async (id: string) => {
    setDeleting(id);
    try {
      await apiRequest("DELETE", `/api/contact-lists/${id}`);
      refreshLists();
      refresh(c.id);
    } catch (e) {
      toast({ title: "Not deleted", description: errText(e), variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  };
  const askRemove = async (l: { id: string; name: string; count: number }) => {
    const ok = await confirm({
      title: `Delete the list "${l.name}"?`,
      description: l.count ? `The ${l.count} people in it stay in your contacts; only the list goes, from every campaign using it.` : "It has nobody in it.",
      confirmLabel: "Delete list",
      destructive: true,
    });
    if (ok) await removeList(l.id);
  };
  // An upload closed (or failed) without importing anyone leaves no empty list behind.
  const closeImport = async () => {
    const created = importTo;
    setImportTo(null);
    if (created) {
      const fresh = await queryClient.fetchQuery<{ data: Array<{ id: string; count: number }> }>({ queryKey: ["/api/contact-lists"], staleTime: 0 }).catch(() => null);
      if (fresh?.data.find((l) => l.id === created.id)?.count === 0) await removeList(created.id);
    }
    refreshLists();
    refresh(c.id);
  };
  const ls = lists?.data ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <DataCard title="Who gets the campaign" description="Choose lists and segments to include and the ones to leave out (e.g. existing clients)."
        actions={editable && <Button size="sm" variant="outline" onClick={upload} data-testid="button-upload-audience"><Upload className="mr-1 h-4 w-4" />Upload a file</Button>}>
        {!ls.length ? <p className="text-sm text-muted-foreground">No lists yet: upload a file, or create lists under Contacts.</p> : (
          <table className="w-full text-sm" data-testid="audience-lists">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">List</th><th className="p-2 text-right">People</th><th className="p-2 text-center">Include</th><th className="p-2 text-center">Leave out</th>{editable && <th className="p-2"><span className="sr-only">Delete</span></th>}</tr></thead>
            <tbody className="divide-y">
              {ls.map((l: any) => (
                <tr key={l.id}>
                  <td className="p-2">{l.name} {l.kind === "segment" && <Badge variant="outline">segment</Badge>}</td>
                  <td className="p-2 text-right">{l.count}</td>
                  <td className="p-2 text-center"><Checkbox disabled={!editable} checked={c.audience.include.includes(l.id)} onCheckedChange={(v) => toggle("include", l.id, !!v)} data-testid={`include-${l.id}`} /></td>
                  <td className="p-2 text-center"><Checkbox disabled={!editable} checked={c.audience.exclude.includes(l.id)} onCheckedChange={(v) => toggle("exclude", l.id, !!v)} data-testid={`exclude-${l.id}`} /></td>
                  {editable && (
                    <td className="p-2 text-right">
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => askRemove(l)}
                        disabled={deleting === l.id} title="Delete list" aria-label={`Delete list ${l.name}`} data-testid={`delete-list-${l.id}`}>
                        {deleting === l.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DataCard>
      <DataCard title="Audience">
        {!summary ? <Loader2 className="h-4 w-4 animate-spin" /> : (
          <div className="space-y-2 text-sm" data-testid="audience-summary">
            <p className="text-2xl font-semibold">{summary.data.total.toLocaleString()} <span className="text-sm font-normal text-muted-foreground">people</span></p>
            {Object.entries(summary.data.reachable).filter(([, n]) => n !== null).map(([ch, n]) => <p key={ch}>{n?.toLocaleString()} reachable by {ch} <span className="text-xs text-muted-foreground">(consent and opt-outs applied)</span></p>)}
          </div>
        )}
      </DataCard>
      {importTo && <ImportWizard target={{ type: "list", id: importTo.id, name: importTo.name }} onClose={closeImport} />}
    </div>
  );
}

// ── 2. Messages ──────────────────────────────────────────────────────────────────────

function MessagesTab({ c, editable }: { c: Campaign; editable: boolean }) {
  const { toast } = useToast();
  const save = useSave(c);
  const [draft, setDraft] = useState(() => ({ objective: c.objective ?? "", offer: c.offer ?? "", steps: c.steps, settings: c.settings }));
  const [subjects, setSubjects] = useState<Record<string, string[]>>({});
  useEffect(() => { setDraft({ objective: c.objective ?? "", offer: c.offer ?? "", steps: c.steps, settings: c.settings }); }, [c.id, c.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data: numbers } = useQuery<any>({ queryKey: ["/api/phone-numbers"], enabled: draft.steps.some((s) => s.type === "sms") });
  const { data: templates } = useQuery<any>({ queryKey: ["/api/messaging/meta-whatsapp/templates"], enabled: draft.steps.some((s) => s.type === "whatsapp"), retry: false });
  const { data: callCampaigns } = useQuery<any>({ queryKey: ["/api/campaigns"], enabled: draft.steps.some((s) => s.type === "call") });
  // CMP-08: saved email designs
  const { data: designs } = useQuery<{ data: { designs: Array<{ id: string; name: string }> } }>({ queryKey: ["/api/email-designs"], enabled: draft.steps.some((s) => s.type === "email") });
  const setStep = (i: number, patch: Partial<CampaignStep>) => setDraft({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i: number, d: number) => { const s = [...draft.steps]; const [x] = s.splice(i, 1); s.splice(i + d, 0, x); setDraft({ ...draft, steps: s }); };
  const add = (type: StepType) => {
    const key = `s${Date.now().toString(36).slice(-5)}`;
    const firstMsg = draft.steps.find((s) => MESSAGE_STEPS.includes(s.type));
    const base: CampaignStep = type === "wait" ? { key, type, days: 2, hours: 0 } : type === "condition" ? { key, type, stepKey: firstMsg?.key, event: "replied", negate: true } : type === "task" ? { key, type, title: "Follow up", dueInHours: 24 } : { key, type };
    setDraft({ ...draft, steps: [...draft.steps, base] });
  };
  const ai = useMutation({
    mutationFn: async (stepKey: string | null) => {
      // Save first so the AI sees the latest objective and offer.
      await apiRequest("PUT", `/api/messaging-campaigns/${c.id}`, draft);
      return (await apiRequest("POST", `/api/messaging-campaigns/${c.id}/copy`, { stepKey })).json();
    },
    onSuccess: (r: { data: { suggestions: Array<{ key: string; subjects?: string[]; subject?: string; body?: string; bodyParams?: string[] }> } }) => {
      let steps = draft.steps;
      for (const s of r.data.suggestions) {
        steps = steps.map((x) => (x.key === s.key ? { ...x, ...(s.subject !== undefined ? { subject: s.subject } : {}), ...(s.body !== undefined ? { body: s.body } : {}), ...(s.bodyParams ? { bodyParams: s.bodyParams } : {}) } : x));
        if (s.subjects) setSubjects((m) => ({ ...m, [s.key]: s.subjects! }));
      }
      setDraft({ ...draft, steps });
      toast({ title: "AI wrote the messages", description: "Edit them as you like, then save." });
    },
    onError: (e) => toast({ title: "AI copy failed", description: errText(e), variant: "destructive" }),
  });
  const msgSteps = draft.steps.filter((s) => MESSAGE_STEPS.includes(s.type));
  return (
    <div className="space-y-4" data-testid="messages-tab">
      <DataCard title="What you are promoting" description="AI uses this (and your brand voice) to write the messages.">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1"><Label>Objective</Label><Textarea rows={2} disabled={!editable} value={draft.objective} onChange={(e) => setDraft({ ...draft, objective: e.target.value })} placeholder="Book viewings of the new villas" data-testid="input-objective" /></div>
          <div className="space-y-1"><Label>Offer</Label><Textarea rows={2} disabled={!editable} value={draft.offer} onChange={(e) => setDraft({ ...draft, offer: e.target.value })} placeholder="3-bed villas in Dubai Hills from AED 2M, 10% down" data-testid="input-offer" /></div>
        </div>
      </DataCard>

      <DataCard title="Sequence" description="Steps run in order for each person. A condition continues only when it's met; otherwise that person's sequence ends."
        actions={editable && msgSteps.length > 0 && <Button size="sm" variant="outline" onClick={() => ai.mutate(null)} disabled={ai.isPending} data-testid="button-ai-all">{ai.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Wand2 className="mr-1 h-4 w-4" />}Write all with AI</Button>}>
        <div className="space-y-3">
          {draft.steps.map((s, i) => (
            <div key={s.key} className="space-y-2 rounded-md border p-3" data-testid={`step-${i}`}>
              <div className="flex items-center gap-2">
                <Badge>{i + 1}</Badge><span className="font-medium">{STEP_LABEL[s.type]}</span>
                {editable && <div className="ml-auto flex gap-1">
                  {MESSAGE_STEPS.includes(s.type) && <Button size="sm" variant="ghost" onClick={() => ai.mutate(s.key)} disabled={ai.isPending} data-testid={`button-ai-${i}`}><Wand2 className="mr-1 h-4 w-4" />AI</Button>}
                  <Button size="icon" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" disabled={i === draft.steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })} aria-label="Remove step"><Trash2 className="h-4 w-4" /></Button>
                </div>}
              </div>
              {s.type === "email" && <>
                <Input disabled={!editable} value={s.subject ?? ""} onChange={(e) => setStep(i, { subject: e.target.value })} placeholder="Subject" data-testid={`input-subject-${i}`} />
                {subjects[s.key]?.length > 1 && <div className="flex flex-wrap gap-1 text-xs">Other subjects: {subjects[s.key].map((x) => <button key={x} type="button" className="rounded border px-2 py-0.5 hover:bg-muted" onClick={() => setStep(i, { subject: x })}>{x}</button>)}</div>}
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Design:</span>
                  <Select disabled={!editable} value={s.designId ?? "none"} onValueChange={(v) => setStep(i, { designId: v === "none" ? undefined : v })}>
                    <SelectTrigger className="h-8 w-64" data-testid={`select-design-${i}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Plain email (text below)</SelectItem>
                      {(designs?.data.designs ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {s.designId ? <Link href={`/app/email-designs/${s.designId}`} className="text-primary underline">Edit the design</Link> : <Link href="/app/email-designs" className="text-xs text-muted-foreground underline">Email designs</Link>}
                </div>
                {!s.designId && <Textarea disabled={!editable} rows={7} value={s.body ?? ""} onChange={(e) => setStep(i, { body: e.target.value })} placeholder="Hi {{contact.firstName|there}}, …" data-testid={`input-body-${i}`} />}
              </>}
              {s.type === "sms" && <Textarea disabled={!editable} rows={3} value={s.body ?? ""} onChange={(e) => setStep(i, { body: e.target.value })} placeholder="Hi {{contact.firstName|there}}, …" data-testid={`input-body-${i}`} />}
              {s.type === "whatsapp" && <>
                <Select disabled={!editable} value={s.templateName ?? ""} onValueChange={(v) => { const t = list(templates).find((x) => x.name === v); setStep(i, { templateName: v, language: t?.language ?? s.language }); }}>
                  <SelectTrigger><SelectValue placeholder="Approved template" /></SelectTrigger>
                  <SelectContent>{list(templates).map((t) => <SelectItem key={`${t.name}-${t.language}`} value={String(t.name)}>{t.name} ({t.language}, {String(t.status).toLowerCase()})</SelectItem>)}</SelectContent>
                </Select>
                <Textarea disabled={!editable} rows={2} value={(s.bodyParams ?? []).join("\n")} onChange={(e) => setStep(i, { bodyParams: e.target.value.split("\n") })} placeholder={"Template variables, one per line: {{1}}, {{2}}…\n{{contact.firstName|there}}"} />
              </>}
              {s.type === "call" && (
                <Select disabled={!editable} value={s.campaignId ?? ""} onValueChange={(v) => setStep(i, { campaignId: v })}>
                  <SelectTrigger><SelectValue placeholder="Call campaign (its agent and number make the call)" /></SelectTrigger>
                  <SelectContent>{list(callCampaigns).map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent>
                </Select>
              )}
              {s.type === "wait" && <div className="flex items-center gap-2 text-sm">
                <Input disabled={!editable} type="number" min={0} max={90} className="w-20" value={s.days ?? 0} onChange={(e) => setStep(i, { days: Number(e.target.value) })} />days
                <Input disabled={!editable} type="number" min={0} max={23} className="w-20" value={s.hours ?? 0} onChange={(e) => setStep(i, { hours: Number(e.target.value) })} />hours
              </div>}
              {s.type === "condition" && <div className="flex flex-wrap items-center gap-2 text-sm">
                Continue only if step
                <Select disabled={!editable} value={s.stepKey ?? ""} onValueChange={(v) => setStep(i, { stepKey: v })}>
                  <SelectTrigger className="w-40"><SelectValue placeholder="step" /></SelectTrigger>
                  <SelectContent>{draft.steps.slice(0, i).filter((x) => MESSAGE_STEPS.includes(x.type)).map((x) => <SelectItem key={x.key} value={x.key}>{draft.steps.indexOf(x) + 1}. {STEP_LABEL[x.type]}</SelectItem>)}</SelectContent>
                </Select>
                was
                <Select disabled={!editable} value={s.negate ? "not" : "yes"} onValueChange={(v) => setStep(i, { negate: v === "not" })}>
                  <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="yes">—</SelectItem><SelectItem value="not">not</SelectItem></SelectContent>
                </Select>
                <Select disabled={!editable} value={s.event ?? "replied"} onValueChange={(v) => setStep(i, { event: v as any })}>
                  <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>{ENGAGEMENT_EVENTS.map((ev) => <SelectItem key={ev} value={ev}>{ev}</SelectItem>)}</SelectContent>
                </Select>
              </div>}
              {s.type === "task" && <div className="flex gap-2"><Input disabled={!editable} value={s.title ?? ""} onChange={(e) => setStep(i, { title: e.target.value })} placeholder="Task for the team" /><Input disabled={!editable} type="number" className="w-28" value={s.dueInHours ?? 24} onChange={(e) => setStep(i, { dueInHours: Number(e.target.value) })} title="Due in hours" /></div>}
            </div>
          ))}
          {editable && <div className="flex flex-wrap gap-2" data-testid="add-steps">
            {(["email", "sms", "whatsapp", "call", "wait", "condition", "task"] as StepType[]).map((t) => <Button key={t} size="sm" variant="outline" onClick={() => add(t)} data-testid={`add-${t}`}><Plus className="mr-1 h-3 w-3" />{STEP_LABEL[t]}</Button>)}
          </div>}
          <p className="text-xs text-muted-foreground">Personalise: {TOKENS.map((t) => `{{${t.token}}}`).join(" · ")}. Add a fallback after a bar: {"{{contact.firstName|there}}"}.</p>
        </div>
      </DataCard>

      <DataCard title="Sending rules">
        <div className="grid gap-4 text-sm md:grid-cols-2">
          <div className="space-y-2">
            <Label>Send window (in each person's time zone)</Label>
            <div className="flex items-center gap-2">
              <Input disabled={!editable} type="time" className="w-32" value={draft.settings.sendWindow.start} onChange={(e) => setDraft({ ...draft, settings: { ...draft.settings, sendWindow: { ...draft.settings.sendWindow, start: e.target.value } } })} data-testid="input-window-start" />to
              <Input disabled={!editable} type="time" className="w-32" value={draft.settings.sendWindow.end} onChange={(e) => setDraft({ ...draft, settings: { ...draft.settings, sendWindow: { ...draft.settings.sendWindow, end: e.target.value } } })} data-testid="input-window-end" />
            </div>
            <label className="flex items-center gap-2"><Switch disabled={!editable} checked={draft.settings.sendWindow.businessDaysOnly} onCheckedChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, sendWindow: { ...draft.settings.sendWindow, businessDaysOnly: v } } })} data-testid="switch-business-days" />Business days only (Mon–Fri)</label>
            {draft.steps.some((s) => s.type === "sms") && (
              <div className="space-y-1"><Label>SMS from</Label>
                <Select disabled={!editable} value={draft.settings.fromPhoneNumberId ?? ""} onValueChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, fromPhoneNumberId: v } })}>
                  <SelectTrigger><SelectValue placeholder="Choose a number" /></SelectTrigger>
                  <SelectContent>{list(numbers).map((n) => <SelectItem key={n.id} value={String(n.id)}>{n.phoneNumber ?? n.phone_number}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <Label>Stop a person's sequence when</Label>
            {STOP_RULES.map((r) => (
              <label key={r} className="flex items-center gap-2"><Checkbox disabled={!editable} checked={draft.settings.stopOn.includes(r)} data-testid={`stop-${r}`}
                onCheckedChange={(v) => setDraft({ ...draft, settings: { ...draft.settings, stopOn: v ? [...draft.settings.stopOn, r] : draft.settings.stopOn.filter((x) => x !== r) } })} />{STOP_LABEL[r]}</label>
            ))}
          </div>
        </div>
      </DataCard>
      {editable && <Button onClick={() => save.mutate(draft as any)} disabled={save.isPending} data-testid="button-save-messages">Save</Button>}
    </div>
  );
}

// ── 3. Preview & test ────────────────────────────────────────────────────────────────

function PreviewTab({ c }: { c: Campaign }) {
  const { toast } = useToast();
  const { data: summary } = useQuery<{ data: { sample: Array<{ id: string; name: string }> } }>({ queryKey: [`/api/messaging-campaigns/${c.id}/audience`] });
  const [contactId, setContactId] = useState<string>("");
  const { data, error, isFetching } = useQuery<{ data: { contact: { name: string; email: string | null; phone: string | null }; messages: any[] } }>({
    queryKey: [`/api/messaging-campaigns/${c.id}/preview${contactId ? `?contactId=${contactId}` : ""}`], retry: false,
  });
  const [to, setTo] = useState<Record<string, string>>({});
  const test = useMutation({
    mutationFn: async (stepKey: string) => (await apiRequest("POST", `/api/messaging-campaigns/${c.id}/test`, { stepKey, to: to[stepKey], contactId: contactId || undefined })).json(),
    onSuccess: (r) => toast({ title: "Test sent", description: r.data.detail }),
    onError: (e) => toast({ title: "Test not sent", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="space-y-4" data-testid="preview-tab">
      <div className="flex items-center gap-2 text-sm">
        Preview for
        <Select value={contactId} onValueChange={setContactId}>
          <SelectTrigger className="w-72" data-testid="select-preview-contact"><SelectValue placeholder={data?.data.contact.name ?? "the first person"} /></SelectTrigger>
          <SelectContent>{(summary?.data.sample ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
      </div>
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {(data?.data.messages ?? []).map((m: any) => {
        const n = c.steps.findIndex((s) => s.key === m.key) + 1;
        return (
          <DataCard key={m.key} title={`${n}. ${STEP_LABEL[m.type as StepType]} to ${m.to ?? "(no address)"}`}>
            <div className="space-y-3 text-sm" data-testid={`preview-${m.key}`}>
              {m.type === "email" && <>
                <p><span className="text-muted-foreground">Subject:</span> <span className="font-medium" data-testid={`preview-subject-${m.key}`}>{m.subject}</span></p>
                <iframe title={`Email ${n}`} sandbox="" srcDoc={m.html} className="h-80 w-full rounded-md border bg-white" data-testid={`preview-html-${m.key}`} />
              </>}
              {m.type === "sms" && <p className="max-w-md whitespace-pre-wrap rounded-lg bg-muted p-3" data-testid={`preview-text-${m.key}`}>{m.text}</p>}
              {m.type === "whatsapp" && <p className="max-w-md whitespace-pre-wrap rounded-lg bg-emerald-500/10 p-3">{m.text ?? `Template ${m.template} with: ${m.params.join(", ")}`}</p>}
              <div className="flex gap-2">
                <Input className="max-w-xs" value={to[m.key] ?? ""} onChange={(e) => setTo({ ...to, [m.key]: e.target.value })} placeholder={m.type === "email" ? "you@company.com" : "+971…"} data-testid={`input-test-${m.key}`} />
                <Button variant="outline" onClick={() => test.mutate(m.key)} disabled={!to[m.key] || test.isPending} data-testid={`button-test-${m.key}`}><Send className="mr-1 h-4 w-4" />Send test</Button>
              </div>
            </div>
          </DataCard>
        );
      })}
    </div>
  );
}

// ── 4. Launch ────────────────────────────────────────────────────────────────────────

function LaunchTab({ c }: { c: Campaign }) {
  const { toast } = useToast();
  const { data, isFetching, refetch } = useQuery<{ data: { ok: boolean; checks: Array<{ key: string; label: string; ok: boolean; blocking: boolean; detail: string }> } }>({ queryKey: [`/api/messaging-campaigns/${c.id}/checks`] });
  const [when, setWhen] = useState("");
  const launch = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/messaging-campaigns/${c.id}/launch`, { scheduleAt: when ? new Date(when).toISOString() : undefined })).json(),
    onSuccess: (r) => { refresh(c.id); toast({ title: r.data.status === "pending_approval" ? "Sent for approval" : "Launched" }); },
    onError: (e) => { refetch(); toast({ title: "Not launched", description: errText(e), variant: "destructive" }); },
  });
  const checks = data?.data.checks ?? [];
  return (
    <div className="space-y-4" data-testid="launch-tab">
      <DataCard title="Checks before launch" actions={<Button size="sm" variant="ghost" onClick={() => refetch()} disabled={isFetching}>{isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Check again"}</Button>}>
        <ul className="space-y-2 text-sm" data-testid="launch-checks">
          {checks.map((x) => (
            <li key={x.key} className="flex gap-2" data-testid={`check-${x.key}`}>
              {x.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : x.blocking ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />}
              <span><span className="font-medium">{x.label}</span>: {x.detail}</span>
            </li>
          ))}
        </ul>
      </DataCard>
      {c.status === "draft" ? (
        <DataCard title="Launch">
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <div className="space-y-1"><Label>Start (empty = as soon as approved)</Label><Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} data-testid="input-schedule" /></div>
            <Button onClick={() => launch.mutate()} disabled={!data?.data.ok || launch.isPending} data-testid="button-launch">{launch.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Launch</Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Launching needs approval (Approvals). Each message still respects the send window, opt-outs, and your plan's sending limits.</p>
        </DataCard>
      ) : (
        <p className="rounded-md bg-muted p-3 text-sm" data-testid="launch-state">
          {c.status === "pending_approval" ? <>Waiting for approval. <Link href="/app/approvals" className="text-primary underline">Open Approvals</Link></> : c.status === "scheduled" ? `Approved: starts ${c.scheduleAt ? new Date(c.scheduleAt).toLocaleString() : "now"}.` : `The campaign is ${CAMPAIGN_STATUS[c.status]?.label.toLowerCase() ?? c.status}.`}
        </p>
      )}
    </div>
  );
}

// ── Report ───────────────────────────────────────────────────────────────────────────

type StepRow = { key: string; label: string; channel: string | null; sent: number; delivered: number; read: number; opened: number; clicked: number; bounced: number; complained: number; failed: number; replied: number; interested: number; unsubscribed: number; appointments: number; deals: number };
const COLS: Array<[keyof StepRow, string]> = [["sent", "Sent"], ["delivered", "Delivered"], ["opened", "Opened"], ["clicked", "Clicked"], ["read", "Read"], ["replied", "Replied"], ["interested", "Interested"], ["unsubscribed", "Unsubscribed"], ["bounced", "Bounced"], ["complained", "Spam"], ["failed", "Failed"], ["appointments", "Appointments"], ["deals", "Deals"]];

function ReportTab({ c }: { c: Campaign }) {
  const { data } = useQuery<{ data: { steps: StepRow[]; channels: Record<string, Omit<StepRow, "key" | "label" | "channel">>; people: { enrolled: number; active: number; finished: number; exited: Record<string, number> }; attributed: { appointments: number; deals: number; dealValue: number }; failures?: Array<{ key: string; label: string; count: number; reason: string }> } }>({ queryKey: [`/api/messaging-campaigns/${c.id}/report`], refetchInterval: 30_000 });
  const r = data?.data;
  const pct = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : "");
  const rows = useMemo(() => (r?.steps ?? []).filter((s) => s.channel), [r]);
  if (!r) return <Loader2 className="h-5 w-5 animate-spin" />;
  return (
    <div className="space-y-4" data-testid="report-tab">
      <div className="grid gap-3 sm:grid-cols-4">
        {[["People", r.people.enrolled], ["Still in the sequence", r.people.active], ["Appointments", r.attributed.appointments], ["Deals won", r.attributed.deals]].map(([l, v]) => (
          <DataCard key={String(l)}><p className="text-xs text-muted-foreground">{l}</p><p className="text-2xl font-semibold" data-testid={`report-${String(l).toLowerCase().replace(/\s+/g, "-")}`}>{Number(v).toLocaleString()}</p></DataCard>
        ))}
      </div>
      {!!r.failures?.length && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm" data-testid="report-failures">
          <p className="mb-2 flex items-center gap-2 font-medium text-destructive"><XCircle className="h-4 w-4" />Some messages were not sent</p>
          <ul className="space-y-1">
            {r.failures.map((f) => <li key={f.key}><span className="font-medium">{f.label}</span>: {f.count} not sent. {f.reason}</li>)}
          </ul>
        </div>
      )}
      <DataCard title="Per step" noPadding>
        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="report-steps">
            <thead className="text-left text-muted-foreground"><tr><th className="p-2">Step</th>{COLS.map(([, l]) => <th key={l} className="p-2 text-right">{l}</th>)}</tr></thead>
            <tbody className="divide-y">
              {rows.map((s) => (
                <tr key={s.key} data-testid={`report-step-${s.key}`}>
                  <td className="p-2 font-medium">{s.label}</td>
                  {COLS.map(([k]) => <td key={k} className="p-2 text-right">{k === "sent" ? s.sent : `${s[k]}${["delivered", "opened", "clicked", "replied"].includes(k) ? pct(Number(s[k]), s.sent) : ""}`}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataCard>
      <DataCard title="Per channel" noPadding>
        <table className="w-full text-xs" data-testid="report-channels">
          <thead className="text-left text-muted-foreground"><tr><th className="p-2">Channel</th>{COLS.map(([, l]) => <th key={l} className="p-2 text-right">{l}</th>)}</tr></thead>
          <tbody className="divide-y">
            {Object.entries(r.channels).map(([ch, t]) => <tr key={ch}><td className="p-2 font-medium">{ch}</td>{COLS.map(([k]) => <td key={k} className="p-2 text-right">{(t as any)[k]}</td>)}</tr>)}
          </tbody>
        </table>
      </DataCard>
      <p className="text-xs text-muted-foreground">
        Left the sequence: {Object.entries(r.people.exited).map(([k, n]) => `${n} ${k}`).join(", ") || "nobody"}. Appointments booked within 7 days and deals won within 30 days of a campaign message count for the campaign (and its last step before).
        {r.attributed.dealValue ? ` Won deal value: ${r.attributed.dealValue.toLocaleString()}.` : ""}
      </p>
    </div>
  );
}
