/**
 * PRO-02 / PRO-03 / PRO-04 / PRO-06: /app/prospecting/searches/:id — one search.
 *   header     the brief, the criteria, each source's progress (found, new, merged, opted out, refused, calls, credits);
 *              Run again / Stop / Import a file / Edit
 *   Review     the prospects it found (PRO-02 review screen)
 *   Campaign   the AI's draft: tailored agent and call script, proposal, the sequence's messages, channels and the daily
 *              volume; create the agent (from one of yours) and the prospect campaign; running campaigns and Stop
 *   Usage      calls and credits per source for this search (PRO-04)
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { ArrowLeft, Binoculars, Bot, Loader2, Megaphone, Pencil, Play, RefreshCw, Sparkles, StopCircle, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText, uploadCsv } from "@/components/calling/api";
import { ProspectReview, refreshProspects } from "@/components/prospecting/ProspectReview";
import { CriteriaForm } from "@/components/prospecting/NewSearch";
import { ResearchPanel } from "@/components/prospecting/ResearchPanel";
import { CAMPAIGN_STATUS } from "./MessagingCampaignsPage";
import { CHANNELS, type BriefIntent, type Channel, type ProspectCriteria, type ProspectDraft } from "@shared/prospecting";

type SourceProgress = { status: string; found: number; added: number; merged: number; suppressed: number; refused: number; calls: number; credits: number; error?: string; refusedReason?: string; file?: string };
type SearchView = {
  id: string; name: string; brief: string | null; criteria: ProspectCriteria; description: string; intent: BriefIntent; draft: ProspectDraft | null; draftBy: string | null;
  sourceKeys: string[]; status: string; progress: Record<string, SourceProgress>; error: string | null; startedAt: string | null; finishedAt: string | null;
  counts: Record<string, number>; total: number;
  campaigns: Array<{ id: string; name: string; status: string; dailyCap: number | null; enrolled: number }>;
  usage: Array<{ sourceKey: string; sourceName: string; action: string; calls: number; results: number; credits: number }>;
};

export const SEARCH_STATUS: Record<string, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  draft: { label: "Not run", variant: "outline" }, queued: { label: "Waiting to run", variant: "secondary" }, running: { label: "Searching…", variant: "secondary" },
  completed: { label: "Done", variant: "default" }, failed: { label: "Failed", variant: "destructive" }, cancelled: { label: "Stopped", variant: "outline" },
};
const CHANNEL_LABEL: Record<Channel, string> = { email: "Email (day 0 and day 7)", whatsapp: "WhatsApp (day 1)", sms: "SMS (day 1)", call: "AI call (day 3)" };

export default function ProspectSearchPage() {
  const { id } = useParams<{ id: string }>();
  const qs = new URLSearchParams(useSearch());
  const key = `/api/prospecting/searches/${id}`;
  const { data, isLoading } = useQuery<{ data: SearchView }>({
    queryKey: [key], refetchInterval: (q) => (["queued", "running"].includes((q.state.data as any)?.data?.status) ? 2000 : false),
  });
  const s = data?.data;
  const [tab, setTab] = useState(qs.get("tab") ?? "review");
  const wasRunning = useRef(false);
  useEffect(() => {
    if (!s) return;
    if (["queued", "running"].includes(s.status)) wasRunning.current = true;
    else if (wasRunning.current) { wasRunning.current = false; refreshProspects(); }
  }, [s?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (isLoading || !s) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  return (
    <div className="space-y-6 p-6" data-testid="prospect-search-page">
      <Link href="/app/prospecting"><Button variant="ghost" size="sm"><ArrowLeft className="mr-1 h-4 w-4" />Searches</Button></Link>
      <PageHeader title={s.name} icon={Binoculars}
        description={<span className="flex flex-wrap items-center gap-2"><Badge variant={SEARCH_STATUS[s.status]?.variant ?? "outline"} data-testid="search-status">{SEARCH_STATUS[s.status]?.label ?? s.status}</Badge><span data-testid="search-description">{s.description}</span></span>}
        actions={<SearchActions s={s} />} />
      {s.brief && <p className="text-sm text-muted-foreground">Brief: "{s.brief}"</p>}
      <Progress s={s} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="review" data-testid="tab-review">Review ({s.total})</TabsTrigger>
          <TabsTrigger value="research" data-testid="tab-research">Web research</TabsTrigger>
          <TabsTrigger value="campaign" data-testid="tab-campaign">Campaign</TabsTrigger>
          <TabsTrigger value="usage" data-testid="tab-usage">Usage</TabsTrigger>
        </TabsList>
        <TabsContent value="review"><ProspectReview searchId={s.id} openProspectId={qs.get("prospect")} /></TabsContent>
        <TabsContent value="research"><ResearchPanel searchId={s.id} /></TabsContent>
        <TabsContent value="campaign"><CampaignTab s={s} /></TabsContent>
        <TabsContent value="usage"><UsageTab s={s} /></TabsContent>
      </Tabs>
    </div>
  );
}

function SearchActions({ s }: { s: SearchView }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<ProspectCriteria | null>(null);
  const act = useMutation({
    mutationFn: async (path: string) => (await apiRequest("POST", `/api/prospecting/searches/${s.id}/${path}`)).json(),
    onSuccess: () => refreshProspects(),
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: async (criteria: ProspectCriteria) => (await apiRequest("PUT", `/api/prospecting/searches/${s.id}`, { criteria })).json(),
    onSuccess: () => { setEditing(null); refreshProspects(); toast({ title: "Saved", description: "Run the search again to find more with the new criteria." }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const importFile = useMutation({
    mutationFn: (file: File) => uploadCsv<{ data: { added: number; merged: number; suppressed: number; skipped: number; errors: string[] } }>(`/api/prospecting/searches/${s.id}/import`, file),
    onSuccess: ({ data: r }) => {
      refreshProspects();
      toast({ title: `${r.added} new prospect${r.added === 1 ? "" : "s"}`, description: [r.merged && `${r.merged} matched existing ones (merged)`, r.suppressed && `${r.suppressed} opted out`, r.skipped && `${r.skipped} skipped`, ...r.errors.slice(0, 2)].filter(Boolean).join(". ") || undefined });
    },
    onError: (e) => toast({ title: "Import failed", description: errText(e), variant: "destructive" }),
  });
  const running = ["queued", "running"].includes(s.status);
  return (
    <div className="flex flex-wrap gap-2">
      <input ref={fileRef} type="file" accept=".csv,.xlsx,text/csv" className="hidden" data-testid="input-search-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile.mutate(f); e.target.value = ""; }} />
      <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importFile.isPending} data-testid="button-search-import">{importFile.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Import a file</Button>
      {!running && <Button variant="outline" onClick={() => setEditing(s.criteria)} data-testid="button-edit-criteria"><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
      {running
        ? <Button variant="outline" onClick={() => act.mutate("cancel")} data-testid="button-stop-search"><StopCircle className="mr-1 h-4 w-4" />Stop</Button>
        : s.sourceKeys.some((k) => k !== "user_import") && <Button onClick={() => act.mutate("run")} data-testid="button-rerun-search">{s.status === "draft" ? <Play className="mr-1 h-4 w-4" /> : <RefreshCw className="mr-1 h-4 w-4" />}{s.status === "draft" ? "Search" : "Search again"}</Button>}
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader><DialogTitle>Edit the criteria</DialogTitle></DialogHeader>
            <CriteriaForm value={editing} onChange={setEditing} />
            <DialogFooter><Button onClick={() => save.mutate(editing)} disabled={save.isPending} data-testid="button-save-criteria">Save</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Progress({ s }: { s: SearchView }) {
  const entries = Object.entries(s.progress);
  if (!entries.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="search-progress">
      {entries.map(([k, p]) => (
        <div key={k} className="rounded-md border p-3 text-sm" data-testid={`progress-${k}`}>
          <div className="flex items-center justify-between font-medium">{k.replace(/_/g, " ")}<Badge variant={p.status === "error" ? "destructive" : p.status === "done" ? "default" : "secondary"}>{p.status}</Badge></div>
          <div className="mt-1 text-xs text-muted-foreground">
            {p.found} found · {p.added} new · {p.merged} already known (merged){p.suppressed ? ` · ${p.suppressed} opted out` : ""}{p.refused ? ` · ${p.refused} refused` : ""}
            {p.calls ? ` · ${p.calls} calls` : ""}{p.credits ? ` · ${p.credits} credits` : ""}{p.file ? ` · ${p.file}` : ""}
          </div>
          {p.error && <div className="mt-1 text-xs text-destructive" data-testid={`progress-error-${k}`}>{p.error}</div>}
          {p.refusedReason && <div className="mt-1 text-xs text-muted-foreground">Refused: {p.refusedReason}</div>}
        </div>
      ))}
    </div>
  );
}

// ── Campaign (PRO-03 draft → PRO-06 campaign) ────────────────────────────────────────

function CampaignTab({ s }: { s: SearchView }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [d, setD] = useState<ProspectDraft | null>(s.draft);
  useEffect(() => setD(s.draft), [s.draft]);
  const [callCampaignId, setCallCampaignId] = useState("");
  const [whatsappTemplate, setWhatsappTemplate] = useState("");
  const [agentFrom, setAgentFrom] = useState(false);
  const { data: callCampaigns } = useQuery<any>({ queryKey: ["/api/campaigns"], enabled: !!d?.channels.includes("call") });
  const generate = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/prospecting/searches/${s.id}/draft`)).json(),
    onSuccess: () => refreshProspects(), onError: (e) => toast({ title: "No draft", description: errText(e), variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `/api/prospecting/searches/${s.id}/draft`, d)).json(),
    onSuccess: () => { refreshProspects(); toast({ title: "Draft saved" }); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/prospecting/searches/${s.id}/campaign`, { draft: d, callCampaignId: callCampaignId || null, whatsappTemplate: whatsappTemplate || null })).json(),
    onSuccess: (r) => { refreshProspects(); navigate(`/app/messaging-campaigns/${r.data.campaignId}`); },
    onError: (e) => toast({ title: "Not created", description: errText(e), variant: "destructive" }),
  });
  const pause = useMutation({
    mutationFn: async (cid: string) => (await apiRequest("POST", `/api/messaging-campaigns/${cid}/pause`)).json(),
    onSuccess: () => { refreshProspects(); toast({ title: "Stopped", description: "Every pending step is on hold; resume from the campaign." }); },
    onError: (e) => toast({ title: "Not stopped", description: errText(e), variant: "destructive" }),
  });
  const set = (patch: Partial<ProspectDraft>) => d && setD({ ...d, ...patch });
  const calls = Array.isArray(callCampaigns) ? callCampaigns : callCampaigns?.data ?? [];
  return (
    <div className="space-y-4" data-testid="campaign-tab">
      {s.campaigns.length > 0 && (
        <DataCard title="Campaigns for these prospects">
          <ul className="space-y-2 text-sm" data-testid="search-campaigns">
            {s.campaigns.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/app/messaging-campaigns/${c.id}`} className="font-medium underline">{c.name}</Link>
                <Badge variant={CAMPAIGN_STATUS[c.status]?.variant ?? "outline"}>{CAMPAIGN_STATUS[c.status]?.label ?? c.status}</Badge>
                <span className="text-muted-foreground">{c.enrolled} started · up to {c.dailyCap ?? "—"} a day</span>
                {c.status === "running" && <Button size="sm" variant="destructive" onClick={() => pause.mutate(c.id)} disabled={pause.isPending} data-testid={`button-stop-campaign-${c.id}`}><StopCircle className="mr-1 h-4 w-4" />Stop</Button>}
              </li>
            ))}
          </ul>
        </DataCard>
      )}
      {!d ? (
        <DataCard title="Prepare the campaign" description="The AI drafts a tailored calling agent and script, a short proposal, the messages of the sequence (Day 0 email → Day 1 WhatsApp or SMS → Day 3 AI call → Day 7 last email) and a daily volume. You review and edit everything; nothing is sent until you approve the prospects and launch the campaign.">
          <Button onClick={() => generate.mutate()} disabled={generate.isPending} data-testid="button-generate-draft">{generate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}Prepare with AI</Button>
        </DataCard>
      ) : (
        <>
          <DataCard title="Goal and proposal" description={s.draftBy === "ai" ? "Drafted by AI from your brief and brand voice: check it." : "Drafted from your brief (AI unavailable): edit it."}
            actions={<Button size="sm" variant="outline" onClick={() => generate.mutate()} disabled={generate.isPending} data-testid="button-regenerate-draft"><Sparkles className="mr-1 h-4 w-4" />Draft again</Button>}>
            <div className="grid gap-3 md:grid-cols-2" data-testid="draft-editor">
              <div className="space-y-1"><Label>Objective</Label><Input value={d.objective} onChange={(e) => set({ objective: e.target.value })} data-testid="draft-objective" /></div>
              <div className="space-y-1"><Label>Offer</Label><Input value={d.offer} onChange={(e) => set({ offer: e.target.value })} data-testid="draft-offer" /></div>
              <div className="space-y-1 md:col-span-2"><Label>Proposal</Label><Textarea rows={4} value={d.proposal} onChange={(e) => set({ proposal: e.target.value })} data-testid="draft-proposal" /></div>
            </div>
          </DataCard>
          <DataCard title="AI calling agent" description="Used by the AI call step. Create it as a new agent, copying the voice, phone and engine settings of one of your agents."
            actions={<Button size="sm" variant="outline" onClick={() => setAgentFrom(true)} data-testid="button-create-agent"><Bot className="mr-1 h-4 w-4" />Create this agent</Button>}>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1"><Label>Name</Label><Input value={d.agent.name} onChange={(e) => set({ agent: { ...d.agent, name: e.target.value } })} data-testid="draft-agent-name" /></div>
              <div className="space-y-1"><Label>First sentence</Label><Input value={d.agent.firstMessage} onChange={(e) => set({ agent: { ...d.agent, firstMessage: e.target.value } })} data-testid="draft-agent-first" /></div>
              <div className="space-y-1 md:col-span-2"><Label>Persona</Label><Textarea rows={2} value={d.agent.persona} onChange={(e) => set({ agent: { ...d.agent, persona: e.target.value } })} data-testid="draft-agent-persona" /></div>
              <div className="space-y-1 md:col-span-2"><Label>Call script</Label><Textarea rows={6} value={d.agent.script} onChange={(e) => set({ agent: { ...d.agent, script: e.target.value } })} data-testid="draft-agent-script" /></div>
            </div>
          </DataCard>
          <DataCard title="Sequence" description="Personalised per prospect: their name, company, listing, area and price, plus an opening line the AI writes for each one ({{contact.customFields.intro}}).">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-4">
                {CHANNELS.map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={d.channels.includes(c)} onCheckedChange={(v) => set({ channels: v ? [...d.channels.filter((x) => !(c === "sms" && x === "whatsapp") && !(c === "whatsapp" && x === "sms")), c] : d.channels.filter((x) => x !== c) })} data-testid={`draft-channel-${c}`} />
                    {CHANNEL_LABEL[c]}
                  </label>
                ))}
              </div>
              {d.channels.includes("email") && (
                <div className="grid gap-2 md:grid-cols-2">
                  <div className="space-y-1"><Label>Day 0 email: subject</Label><Input value={d.messages.firstEmail.subject} onChange={(e) => set({ messages: { ...d.messages, firstEmail: { ...d.messages.firstEmail, subject: e.target.value } } })} data-testid="draft-email1-subject" /></div>
                  <div className="space-y-1"><Label>Day 7 email: subject</Label><Input value={d.messages.finalEmail.subject} onChange={(e) => set({ messages: { ...d.messages, finalEmail: { ...d.messages.finalEmail, subject: e.target.value } } })} /></div>
                  <Textarea rows={7} value={d.messages.firstEmail.body} onChange={(e) => set({ messages: { ...d.messages, firstEmail: { ...d.messages.firstEmail, body: e.target.value } } })} data-testid="draft-email1-body" />
                  <Textarea rows={7} value={d.messages.finalEmail.body} onChange={(e) => set({ messages: { ...d.messages, finalEmail: { ...d.messages.finalEmail, body: e.target.value } } })} />
                </div>
              )}
              {(d.channels.includes("sms") || d.channels.includes("whatsapp")) && (
                <div className="space-y-1"><Label>Day 1 {d.channels.includes("whatsapp") ? "WhatsApp (as a template suggestion; WhatsApp needs a Meta-approved template)" : "SMS"}</Label>
                  <Textarea rows={2} value={d.messages.followUp} onChange={(e) => set({ messages: { ...d.messages, followUp: e.target.value } })} data-testid="draft-followup" /></div>
              )}
              <div className="flex flex-wrap items-end gap-4">
                <div className="space-y-1"><Label>New prospects a day</Label><Input type="number" min={1} max={1000} className="w-32" value={d.dailyCap} onChange={(e) => set({ dailyCap: Number(e.target.value) || 1 })} data-testid="draft-daily-cap" /></div>
                {d.channels.includes("whatsapp") && <div className="space-y-1"><Label>WhatsApp template name</Label><Input className="w-56" value={whatsappTemplate} onChange={(e) => setWhatsappTemplate(e.target.value)} placeholder="approved template" data-testid="draft-wa-template" /></div>}
                {d.channels.includes("call") && (
                  <div className="space-y-1"><Label>Call campaign (its agent and number make the call)</Label>
                    <Select value={callCampaignId} onValueChange={setCallCampaignId}>
                      <SelectTrigger className="w-64" data-testid="draft-call-campaign"><SelectValue placeholder="Choose later in the builder" /></SelectTrigger>
                      <SelectContent>{calls.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>
          </DataCard>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-draft">Save draft</Button>
            <Button onClick={() => create.mutate()} disabled={create.isPending || !d.channels.length} data-testid="button-create-campaign">
              {create.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Megaphone className="mr-1 h-4 w-4" />}Create the campaign
            </Button>
            <span className="self-center text-xs text-muted-foreground">Opens in the campaign builder: preview each message, run the checks, then launch for approval.</span>
          </div>
          {agentFrom && <CreateAgentDialog draft={d} proposal={d.proposal} onClose={() => setAgentFrom(false)} />}
        </>
      )}
    </div>
  );
}

/** Creates the draft agent as a new agent, copying the technical settings (engine, voice, phone, language) of one of the user's agents. */
function CreateAgentDialog({ draft, proposal, onClose }: { draft: ProspectDraft; proposal: string; onClose: () => void }) {
  const { toast } = useToast();
  const { data: agents } = useQuery<any[]>({ queryKey: ["/api/agents"] });
  const [baseId, setBaseId] = useState("");
  const create = useMutation({
    mutationFn: async () => {
      const b = (agents ?? []).find((a) => a.id === baseId);
      if (!b) throw new Error("Choose the agent to copy settings from");
      const prompt = `${draft.agent.persona}\n\nWhat we offer: ${draft.offer}\n\nProposal:\n${proposal}\n\nCall script:\n${draft.agent.script}\n\nRules: say early that you are an AI assistant calling for the business. Never invent prices or promises. If the person isn't interested or asks not to be called, thank them and end the call.`;
      const body: Record<string, unknown> = {
        type: b.type, name: draft.agent.name, systemPrompt: prompt, firstMessage: draft.agent.firstMessage, personality: draft.agent.persona.slice(0, 500),
        voiceTone: b.voiceTone ?? "professional", language: b.language, llmModel: b.llmModel, temperature: b.temperature, elevenLabsVoiceId: b.elevenLabsVoiceId,
        telephonyProvider: b.telephonyProvider, openaiVoice: b.openaiVoice, knowledgeBaseIds: b.knowledgeBaseIds ?? [], appointmentBookingEnabled: b.appointmentBookingEnabled,
        endConversationEnabled: true, detectLanguageEnabled: b.detectLanguageEnabled, voiceStability: b.voiceStability, voiceSimilarityBoost: b.voiceSimilarityBoost, voiceSpeed: b.voiceSpeed,
        sipPhoneNumberId: b.sipPhoneNumberId ?? null, sipTrunkId: b.sipTrunkId ?? null,
      };
      return (await apiRequest("POST", "/api/agents", body)).json();
    },
    onSuccess: (r) => { toast({ title: "Agent created", description: `"${r.name ?? draft.agent.name}": use it in a call campaign for the AI call step.` }); onClose(); },
    onError: (e) => toast({ title: "Agent not created", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Create "{draft.agent.name}"</DialogTitle></DialogHeader>
        <div className="space-y-2">
          <Label>Copy voice, engine and phone settings from</Label>
          <Select value={baseId} onValueChange={setBaseId}>
            <SelectTrigger data-testid="select-base-agent"><SelectValue placeholder="Choose one of your agents" /></SelectTrigger>
            <SelectContent>{(agents ?? []).map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">The new agent gets the draft's persona, script, proposal and first sentence. Test it in the Agent sandbox before using it.</p>
        </div>
        <DialogFooter><Button onClick={() => create.mutate()} disabled={!baseId || create.isPending} data-testid="button-confirm-agent">Create agent</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UsageTab({ s }: { s: SearchView }) {
  return (
    <DataCard title="Usage" description="API calls and credits this search used, per source (charged to your credit balance).">
      {!s.usage.length ? <p className="text-sm text-muted-foreground">Nothing used yet.</p> : (
        <table className="w-full text-sm" data-testid="search-usage">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Source</th><th className="p-2">For</th><th className="p-2 text-right">Calls</th><th className="p-2 text-right">New prospects</th><th className="p-2 text-right">Credits</th></tr></thead>
          <tbody className="divide-y">{s.usage.map((u, i) => <tr key={i}><td className="p-2">{u.sourceName}</td><td className="p-2">{u.action}</td><td className="p-2 text-right">{u.calls}</td><td className="p-2 text-right">{u.results}</td><td className="p-2 text-right">{u.credits}</td></tr>)}</tbody>
        </table>
      )}
    </DataCard>
  );
}
