/**
 * AGT-01: /app/ai-employees — every AI employee as a card (channels, status, last activity), and one form to create
 * or edit an employee: who it is, its instructions, knowledge and tools, and the channels it works on. Saving writes
 * the same instructions and knowledge to every channel. Existing agents and chatbots appear here too.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Bot, Briefcase, History, Globe, Loader2, Mail, MessageCircle, MessageSquare, Pencil, Phone, Plus, Smartphone, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  EMPLOYEE_CHANNEL_LABEL, EMPLOYEE_TOOL_LABEL, EMPLOYEE_TOOLS, OPENAI_VOICES, PHONE_PROVIDER_LABEL, PHONE_PROVIDERS,
  type ChannelSettings, type EmployeeChannel, type EmployeeTool,
} from "@shared/ai-employees";
import { EMPTY_PLAYBOOK, isEmptyPlaybook, type Playbook } from "@shared/playbook";
import { PlaybookEditor } from "@/components/ai-employees/PlaybookEditor";

type Employee = {
  id: string; name: string; role: string | null; department: string | null; objectives: string | null; instructions: string; tone: string | null;
  languages: string[]; knowledgeIds: string[]; tools: EmployeeTool[]; status: "active" | "paused"; origin: string;
  channels: ChannelSettings; activeChannels: EmployeeChannel[];
  links: { agentId: string | null; agentType: string | null; chatbotId: string | null; incomingAgentId: string | null; phoneNumbers: number };
  lastActivityAt: string | null;
  playbook: Playbook;
};
type Form = Omit<Employee, "id" | "origin" | "activeChannels" | "links" | "lastActivityAt">;

const KEY = "/api/ai-employees";
const ICON: Record<EmployeeChannel, typeof Phone> = { phone: Phone, web_chat: Globe, whatsapp: MessageCircle, sms: Smartphone, email: Mail, messenger: MessageSquare };
const EMPTY: Form = {
  name: "", role: null, department: null, objectives: null, instructions: "", tone: null, languages: ["en"], knowledgeIds: [], tools: [], status: "active", playbook: EMPTY_PLAYBOOK,
  channels: {
    phone: { enabled: true, provider: "twilio_openai", voice: "alloy", firstMessage: null, transferNumber: null },
    web_chat: { enabled: true, welcomeMessage: null }, whatsapp: { enabled: false }, sms: { enabled: false }, email: { enabled: false }, messenger: { enabled: false },
  },
};
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(ai-employees|agents|chat-platform\/chatbots)/.test(String(q.queryKey[0])) });

function ago(v: string | null) {
  if (!v) return "No activity yet";
  const m = Math.round((Date.now() - new Date(v).getTime()) / 60_000);
  if (m < 60) return `Active ${Math.max(m, 1)} min ago`;
  if (m < 48 * 60) return `Active ${Math.round(m / 60)} h ago`;
  return `Active ${new Date(v).toLocaleDateString()}`;
}

export default function AiEmployeesPage() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Employee[] }>({ queryKey: [KEY], staleTime: 0, refetchInterval: 30_000 });
  const [editing, setEditing] = useState<Employee | "new" | null>(null);
  const [historyFor, setHistoryFor] = useState<Employee | null>(null);
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${KEY}/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Employee deleted" }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });
  const items = data?.data ?? [];

  return (
    <div className="space-y-6" data-testid="ai-employees-page">
      <PageHeader
        title="AI Employees"
        description="One employee, every channel: the same instructions, knowledge and tools on the phone, website chat, WhatsApp, SMS, email and Messenger."
        icon={Briefcase}
        actions={<Button onClick={() => setEditing("new")} data-testid="button-new-employee"><Plus className="mr-2 h-4 w-4" />New employee</Button>}
      />
      {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /> : !items.length ? (
        <EmptyState icon={Briefcase} title="No AI employees yet" description="Create one, e.g. a receptionist who answers calls and website chats with the same knowledge." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="list-employees">
          {items.map((e) => (
            <Card key={e.id} className="flex flex-col gap-3 p-4" data-testid={`employee-${e.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold" data-testid="employee-name">{e.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{[e.role, e.department].filter(Boolean).join(" · ") || (e.links.agentType === "flow" ? "Flow agent" : "AI employee")}</div>
                </div>
                <Badge variant={e.status === "active" ? "default" : "outline"}>{e.status === "active" ? "Active" : "Paused"}</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5" data-testid="employee-channels">
                {e.activeChannels.length ? e.activeChannels.map((c) => {
                  const I = ICON[c];
                  return <Badge key={c} variant="secondary" className="gap-1" data-testid={`channel-${c}`}><I className="h-3 w-3" />{EMPLOYEE_CHANNEL_LABEL[c]}</Badge>;
                }) : <span className="text-xs text-muted-foreground">No channel on</span>}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>{ago(e.lastActivityAt)}</span>
                {e.links.agentId && <span>{e.links.phoneNumbers ? `${e.links.phoneNumbers} number${e.links.phoneNumbers === 1 ? "" : "s"}` : "No phone number yet"}</span>}
                {e.knowledgeIds.length > 0 && <span>{e.knowledgeIds.length} knowledge doc{e.knowledgeIds.length === 1 ? "" : "s"}</span>}
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditing(e)} data-testid="button-edit-employee"><Pencil className="mr-1 h-4 w-4" />Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => setHistoryFor(e)} data-testid="button-employee-versions"><History className="mr-1 h-4 w-4" />Versions</Button>
                {e.links.agentId && <Button size="sm" variant="ghost" asChild><Link href={`/app/agents/${e.links.agentId}/voice-playground`}><Phone className="mr-1 h-4 w-4" />Test call</Link></Button>}
                {e.links.chatbotId && <Button size="sm" variant="ghost" asChild><Link href={`/app/chat/chatbots/chat/${e.links.chatbotId}`}><Bot className="mr-1 h-4 w-4" />Test chat</Link></Button>}
                <Button size="icon" variant="ghost" className="ml-auto" aria-label="Delete" onClick={() => {
                  if (confirm(`Delete ${e.name}? Its phone agent and chatbot are deleted too.`)) remove.mutate(e.id);
                }}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <EmployeeDialog employee={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {historyFor && <VersionsDialog employee={historyFor} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}

function EmployeeDialog({ employee, onClose }: { employee: Employee | null; onClose: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState<Form>(() => (employee ? { ...employee } : EMPTY));
  useEffect(() => { if (employee) setF({ ...employee }); }, [employee]);
  const { data: kbRaw } = useQuery<{ data: Array<{ id: string; name: string; kind: string }> }>({ queryKey: ["/api/knowledge-library"] });
  const kb = kbRaw?.data ?? [];
  const [showPlaybook, setShowPlaybook] = useState(() => !isEmptyPlaybook(employee?.playbook));
  const phoneExists = Boolean(employee?.links.agentId);
  const isFlow = employee?.links.agentType === "flow";
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const setCh = <K extends EmployeeChannel>(k: K, p: Partial<ChannelSettings[K]>) => setF((x) => ({ ...x, channels: { ...x.channels, [k]: { ...x.channels[k], ...p } } }));
  const save = useMutation({
    mutationFn: async () => {
      const body = { ...f, languages: f.languages.filter(Boolean), playbook: cleanPlaybook(f.playbook) };
      return (await apiRequest(employee ? "PATCH" : "POST", employee ? `${KEY}/${employee.id}` : KEY, body)).json();
    },
    onSuccess: () => { refresh(); toast({ title: employee ? "Saved on every channel" : "Employee created" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const languages = useMemo(() => f.languages.join(", "), [f.languages]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto" data-testid="employee-dialog">
        <DialogHeader>
          <DialogTitle>{employee ? `Edit ${employee.name}` : "New AI employee"}</DialogTitle>
          <DialogDescription>Instructions, knowledge and tools apply to every channel this employee works on.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 text-sm">
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Name</Label><Input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Sara" data-testid="input-employee-name" /></div>
            <div className="space-y-1"><Label>Role</Label><Input value={f.role ?? ""} onChange={(e) => set({ role: e.target.value || null })} placeholder="Leasing consultant" data-testid="input-employee-role" /></div>
            <div className="space-y-1"><Label>Department</Label><Input value={f.department ?? ""} onChange={(e) => set({ department: e.target.value || null })} placeholder="Sales" /></div>
            <div className="space-y-1"><Label>Tone</Label><Input value={f.tone ?? ""} onChange={(e) => set({ tone: e.target.value || null })} placeholder="Warm and concise" /></div>
            <div className="space-y-1 sm:col-span-2"><Label>Languages (codes, e.g. en, ar)</Label>
              <Input value={languages} onChange={(e) => set({ languages: e.target.value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean) })} data-testid="input-employee-languages" /></div>
            <div className="space-y-1 sm:col-span-2"><Label>Objectives</Label><Textarea rows={2} value={f.objectives ?? ""} onChange={(e) => set({ objectives: e.target.value || null })} placeholder="Qualify enquiries and book viewings" /></div>
            <div className="space-y-1 sm:col-span-2"><Label>Instructions</Label>
              <Textarea rows={8} value={f.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="How to greet, what to ask, what never to promise…" data-testid="input-employee-instructions" /></div>
          </section>

          <section className="space-y-2">
            <div className="font-medium">Knowledge</div>
            {!kb.length ? <p className="text-xs text-muted-foreground">Add documents in the <Link href="/app/knowledge" className="underline">Knowledge library</Link> first.</p> : (
              <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2" data-testid="employee-knowledge">
                {kb.map((k) => (
                  <label key={k.id} className="flex items-center gap-2 truncate">
                    <Checkbox checked={f.knowledgeIds.includes(k.id)} onCheckedChange={(v) => set({ knowledgeIds: v ? [...f.knowledgeIds, k.id] : f.knowledgeIds.filter((x) => x !== k.id) })} />
                    <span className="truncate">{k.name || "Document"}</span>
                  </label>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">The same documents answer on every channel, calls included. Manage them in <Link href="/app/knowledge" className="underline">Knowledge library</Link>.</p>
          </section>

          <section className="space-y-2">
            <label className="flex items-center gap-2 font-medium">
              <Switch checked={showPlaybook} onCheckedChange={setShowPlaybook} data-testid="switch-playbook" />Playbook (questions, objections, escalation): build the agent without writing a prompt
            </label>
            {showPlaybook && <PlaybookEditor value={f.playbook} onChange={(playbook) => set({ playbook })} />}
          </section>

          <section className="space-y-2">
            <div className="font-medium">Tools</div>
            <div className="grid gap-1 sm:grid-cols-2" data-testid="employee-tools">
              {EMPLOYEE_TOOLS.map((t) => (
                <label key={t} className="flex items-center gap-2">
                  <Checkbox checked={f.tools.includes(t)} onCheckedChange={(v) => set({ tools: v ? [...f.tools, t] : f.tools.filter((x) => x !== t) })} data-testid={`tool-${t}`} />
                  {EMPLOYEE_TOOL_LABEL[t]}
                </label>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <div className="font-medium">Channels</div>
            <div className="space-y-3 rounded-md border p-3" data-testid="channel-phone">
              <label className="flex items-center gap-2"><Switch checked={f.channels.phone.enabled} onCheckedChange={(v) => setCh("phone", { enabled: v })} data-testid="switch-channel-phone" /><Phone className="h-4 w-4" />Phone</label>
              {f.channels.phone.enabled && !isFlow && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Select value={f.channels.phone.provider} disabled={phoneExists} onValueChange={(v) => setCh("phone", { provider: v as any, voice: v === "twilio" ? null : "alloy" })}>
                    <SelectTrigger data-testid="select-phone-provider"><SelectValue /></SelectTrigger>
                    <SelectContent>{PHONE_PROVIDERS.map((p) => <SelectItem key={p} value={p}>{PHONE_PROVIDER_LABEL[p]}</SelectItem>)}</SelectContent>
                  </Select>
                  {f.channels.phone.provider === "twilio" ? (
                    <Input value={f.channels.phone.voice ?? ""} onChange={(e) => setCh("phone", { voice: e.target.value || null })} placeholder="ElevenLabs voice id" />
                  ) : (
                    <Select value={f.channels.phone.voice ?? "alloy"} onValueChange={(v) => setCh("phone", { voice: v })}>
                      <SelectTrigger data-testid="select-phone-voice"><SelectValue /></SelectTrigger>
                      <SelectContent>{OPENAI_VOICES.map((v) => <SelectItem key={v} value={v} className="capitalize">{v}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                  <Input className="sm:col-span-2" value={f.channels.phone.firstMessage ?? ""} onChange={(e) => setCh("phone", { firstMessage: e.target.value || null })} placeholder="First thing said on a call" />
                  {f.tools.includes("transfer_call") && (
                    <Input value={f.channels.phone.transferNumber ?? ""} onChange={(e) => setCh("phone", { transferNumber: e.target.value || null })} placeholder="Transfer to +971…" data-testid="input-transfer-number" />
                  )}
                  <p className="text-xs text-muted-foreground sm:col-span-2">Assign a phone number to it in Phone numbers / Incoming connections.</p>
                </div>
              )}
              {isFlow && <p className="text-xs text-muted-foreground">A flow agent follows its flow; edit it in the Flow builder.</p>}
            </div>
            <div className="space-y-2 rounded-md border p-3" data-testid="channel-web_chat">
              <label className="flex items-center gap-2"><Switch checked={f.channels.web_chat.enabled} onCheckedChange={(v) => setCh("web_chat", { enabled: v })} data-testid="switch-channel-web_chat" /><Globe className="h-4 w-4" />Website chat</label>
              {f.channels.web_chat.enabled && <Input value={f.channels.web_chat.welcomeMessage ?? ""} onChange={(e) => setCh("web_chat", { welcomeMessage: e.target.value || null })} placeholder="Hi! How can I help?" />}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["whatsapp", "sms", "email", "messenger"] as const).map((c) => {
                const I = ICON[c];
                return (
                  <label key={c} className="flex items-center gap-2 rounded-md border p-3" data-testid={`channel-${c}`}>
                    <Switch checked={f.channels[c].enabled} onCheckedChange={(v) => setCh(c, { enabled: v })} data-testid={`switch-channel-${c}`} /><I className="h-4 w-4" />{EMPLOYEE_CHANNEL_LABEL[c]}
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">WhatsApp, SMS, email and Messenger answer with this employee's chat brain; the channel must be connected in Settings → Messaging. Only one employee answers each of them.</p>
          </section>
          <label className="flex items-center gap-2"><Switch checked={f.status === "active"} onCheckedChange={(v) => set({ status: v ? "active" : "paused" })} />Active</label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !f.name.trim()} data-testid="button-save-employee">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{employee ? "Save on every channel" : "Create employee"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Drops empty rows the form left (an empty "Never" line, a question not filled in). */
function cleanPlaybook(p: Playbook): Playbook {
  const t = (s: string | null) => (s && s.trim() ? s.trim() : null);
  return {
    objective: t(p.objective), openingLine: t(p.openingLine), closing: t(p.closing),
    questions: p.questions.filter((q) => q.question.trim()).map((q) => ({ ...q, options: q.options.filter((o) => o.trim()) })),
    objections: p.objections.filter((o) => o.objection.trim() || o.response.trim()),
    dos: p.dos.filter((d) => d.trim()), donts: p.donts.filter((d) => d.trim()),
    escalations: p.escalations,
  };
}

type Version = { version: number; note: string | null; createdAt: string; questions: number; instructions: string };

function VersionsDialog({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Version[] }>({ queryKey: [`${KEY}/${employee.id}/versions`], staleTime: 0 });
  const rollback = useMutation({
    mutationFn: async (version: number) => (await apiRequest("POST", `${KEY}/${employee.id}/versions/${version}/rollback`)).json(),
    onSuccess: (_r, version) => { refresh(); queryClient.invalidateQueries({ queryKey: [`${KEY}/${employee.id}/versions`] }); toast({ title: `Back to version ${version} on every channel` }); },
    onError: (e) => toast({ title: "Not rolled back", description: errText(e), variant: "destructive" }),
  });
  const versions = data?.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto" data-testid="versions-dialog">
        <DialogHeader>
          <DialogTitle>Versions of {employee.name}</DialogTitle>
          <DialogDescription>Every save of the instructions and playbook. Rolling back writes that version to every channel (and is saved as a new version).</DialogDescription>
        </DialogHeader>
        <div className="divide-y text-sm">
          {versions.map((v, i) => (
            <div key={v.version} className="flex items-start justify-between gap-3 py-2" data-testid={`version-${v.version}`}>
              <div className="min-w-0">
                <div className="font-medium">Version {v.version}{i === 0 ? " (current)" : ""}</div>
                <div className="text-xs text-muted-foreground">{new Date(v.createdAt).toLocaleString()}{v.note ? ` · ${v.note}` : ""} · {v.questions} playbook question{v.questions === 1 ? "" : "s"}</div>
                <div className="truncate text-xs text-muted-foreground">{v.instructions || "—"}</div>
              </div>
              {i > 0 && <Button size="sm" variant="outline" onClick={() => rollback.mutate(v.version)} disabled={rollback.isPending} data-testid="button-rollback">Roll back</Button>}
            </div>
          ))}
          {!versions.length && <p className="py-2 text-muted-foreground">No saved versions yet; one is kept on every save.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
