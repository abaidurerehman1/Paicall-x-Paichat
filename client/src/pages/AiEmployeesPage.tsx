/**
 * AGT-01: /app/ai-employees — every AI employee as a card (channels, status, last activity), and one form to create
 * or edit an employee: who it is, its instructions, knowledge and tools, and the channels it works on. Saving writes
 * the same instructions and knowledge to every channel. Existing agents and chatbots appear here too.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, Bot, Briefcase, FileText, History, Globe, Loader2, Mail, MessageCircle, MessageSquare, Pencil, Phone, Plus, Smartphone, Trash2 } from "lucide-react";
import PromptTemplatesLibrary from "@/components/PromptTemplatesLibrary";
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
import { invalidateAgentsAndNumbers } from "@/lib/agent-number-lists";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  EMPLOYEE_CHANNEL_LABEL, EMPLOYEE_CHANNELS, EMPLOYEE_TOOL_LABEL, EMPLOYEE_TOOLS, isElevenLabsEngine, transferNumberMissing, wantsCallTransfer,
  type ChannelSettings, type EmployeeChannel, type EmployeeTool, type PhoneCallSettings,
} from "@shared/ai-employees";
import { DEFAULT_WIDGET } from "@shared/chat-widget";
import { EMPTY_PLAYBOOK, isEmptyPlaybook, type Playbook } from "@shared/playbook";
import { PlaybookEditor } from "@/components/ai-employees/PlaybookEditor";
import {
  CallActionsSection, EngineSection, FirstMessageField, LanguageModelSection, VoiceSection, useCallSettingsOptions, type CallFields,
} from "@/components/agents/CallSettingsSections";
import { AgentPhoneNumbers, connectAgentNumber } from "@/components/agents/AgentPhoneNumbers";
import { ChatAppearanceFields, ChatTemperatureField, type ChatLook } from "@/chat/components/dashboard/ChatLookFields";
import { WidgetSettingsPanel } from "@/chat/components/dashboard/WidgetSettingsPanel";
import { useConfirm } from "@/components/ui/confirm";
import { isProviderSupported } from "@/lib/languages";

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
const MESSAGING = ["whatsapp", "sms", "email", "messenger"] as const;
type MessagingChannel = (typeof MESSAGING)[number];
const ICON: Record<EmployeeChannel, typeof Phone> ={ phone: Phone, web_chat: Globe, whatsapp: MessageCircle, sms: Smartphone, email: Mail, messenger: MessageSquare };
const EMPTY: Form = {
  name: "", role: null, department: null, objectives: null, instructions: "", tone: null, languages: ["en"], knowledgeIds: [], tools: [], status: "active", playbook: EMPTY_PLAYBOOK,
  channels: {
    phone: { enabled: true, provider: "twilio_openai", voice: "alloy", firstMessage: null, transferNumber: null, call: {} },
    web_chat: { enabled: true, welcomeMessage: null, primaryColor: null, leadCapture: null, voiceEnabled: null, temperature: null, widget: null },
    whatsapp: { enabled: false }, sms: { enabled: false }, email: { enabled: false }, messenger: { enabled: false },
  },
};
// An employee owns a phone agent, so saving or deleting one also changes the agent and number pickers.
const refresh = () => Promise.all([
  queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(ai-employees|ai-routing|agents|chat-platform\/chatbots)/.test(String(q.queryKey[0])) }),
  invalidateAgentsAndNumbers(),
]);

// ── The Phone card: the Agents page's call settings, mapped to the employee's phone channel ──────────────

type PhoneChannel = ChannelSettings["phone"];
/** What the Agents page starts a new agent with, for settings the employee hasn't set yet. */
const CALL_DEFAULTS = {
  voiceTone: "professional", personality: "helpful", voiceStability: 0.5, voiceSimilarityBoost: 0.85, voiceSpeed: 1.0, turnTimeout: 1.5,
  expressiveMode: false, temperature: 0.5, detectLanguageEnabled: false, endConversationEnabled: false,
  messagingEmailEnabled: false, messagingEmailTemplate: "", messagingWhatsappEnabled: false, messagingWhatsappTemplate: "", messagingWhatsappVariables: "",
};
/** The call settings the employee saves (booking and transfer come from its tools; voice and greeting from the card). */
const CALL_KEYS = ["language", "llmModel", ...Object.keys(CALL_DEFAULTS)] as Array<keyof PhoneCallSettings>;
/** Fields of the Agents page form that the employee sets elsewhere. */
const OWNED_ELSEWHERE = new Set(["transferEnabled", "transferPhoneNumber", "appointmentBookingEnabled"]);

/** "ur, en ar" → ["ur", "en", "ar"]: codes split by commas or spaces, each once. */
function parseLanguages(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

/** The language a call is spoken in for an employee's language code ("en-GB" → "en"). */
const callLanguageOf = (code: string | undefined) => code?.split("-")[0] ?? "";

/** A call language set before that differs from the employee's first language is a choice made in the Language section. */
function followsLanguages(employee: Employee | null): boolean {
  const chosen = employee?.channels.phone.call?.language;
  return !chosen || chosen === callLanguageOf(employee?.languages[0]);
}

/**
 * Calls are spoken in the employee's first language while `follow` is on and the engine can speak it; otherwise in the
 * language chosen in the Language section.
 */
function callLanguage(phone: PhoneChannel, languages: string[], follow: boolean): string {
  const first = callLanguageOf(languages[0]);
  const followed = follow && isProviderSupported(first, isElevenLabsEngine(phone.provider) ? "elevenlabs" : "openai");
  return (followed ? first : phone.call?.language) || first || "en";
}

function callFieldsOf(phone: PhoneChannel, languages: string[], follow: boolean): CallFields {
  const el = isElevenLabsEngine(phone.provider);
  const set = Object.fromEntries(Object.entries(phone.call ?? {}).filter(([, v]) => v !== undefined && v !== null));
  return {
    ...CALL_DEFAULTS,
    ...set,
    telephonyProvider: phone.provider,
    elevenLabsVoiceId: el ? phone.voice ?? "" : "",
    openaiVoice: el ? "alloy" : phone.voice ?? "alloy",
    language: callLanguage(phone, languages, follow),
    llmModel: phone.call?.llmModel ?? (el ? "gpt-4o-mini" : "gpt-4o-realtime-preview"),
    firstMessage: phone.firstMessage ?? "",
    transferEnabled: false, transferPhoneNumber: "", appointmentBookingEnabled: false,
  };
}

function withCallPatch(phone: PhoneChannel, patch: Partial<CallFields>): PhoneChannel {
  const next: PhoneChannel = { ...phone, call: { ...phone.call } };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "telephonyProvider") {
      // ElevenLabs engines take an ElevenLabs voice id, the others an OpenAI voice name.
      if (isElevenLabsEngine(next.provider) !== isElevenLabsEngine(v as string)) next.voice = isElevenLabsEngine(v as string) ? null : "alloy";
      next.provider = v as PhoneChannel["provider"];
    } else if (k === "elevenLabsVoiceId" || k === "openaiVoice") next.voice = (v as string) || null;
    else if (k === "firstMessage") next.firstMessage = (v as string) || null;
    else if (!OWNED_ELSEWHERE.has(k)) (next.call as Record<string, unknown>)[k] = v;
  }
  return next;
}

/** The Voice section's tone and personality choices. */
const VOICE_TONES = ["professional", "friendly", "casual", "formal"];
const PERSONALITIES = ["helpful", "enthusiastic", "empathetic", "direct"];
/**
 * A template's suggestion ("Friendly, efficient, organized") as one of the section's choices (the first one it names),
 * or nothing, so the dropdown never holds a value it can't show.
 */
function optionPatch<K extends "voiceTone" | "personality">(key: K, suggestion: string | undefined, options: string[]): Partial<Pick<CallFields, K>> {
  const words = String(suggestion ?? "").toLowerCase().match(/[a-z]+/g) ?? [];
  const hit = words.find((w) => options.includes(w));
  return hit ? ({ [key]: hit } as Partial<Pick<CallFields, K>>) : {};
}

/** What the card shows is what the agent gets: every call setting is saved, defaults included. */
function callToSave(phone: PhoneChannel, languages: string[], follow: boolean): PhoneCallSettings {
  const shown = callFieldsOf(phone, languages, follow) as unknown as Record<string, unknown>;
  return Object.fromEntries(CALL_KEYS.map((k) => [k, shown[k]])) as PhoneCallSettings;
}

function ago(v: string | null) {
  if (!v) return "No activity yet";
  const m = Math.round((Date.now() - new Date(v).getTime()) / 60_000);
  if (m < 60) return `Active ${Math.max(m, 1)} min ago`;
  if (m < 48 * 60) return `Active ${Math.round(m / 60)} h ago`;
  return `Active ${new Date(v).toLocaleDateString()}`;
}

export default function AiEmployeesPage() {
  const confirm = useConfirm();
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
                <Button size="icon" variant="ghost" className="ml-auto" aria-label="Delete" onClick={async () => {
                  if (await confirm({ title: `Delete ${e.name}?`, description: "Its phone agent and chatbot are deleted too.", confirmLabel: "Delete", destructive: true })) remove.mutate(e.id);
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
  const confirm = useConfirm();
  const { toast } = useToast();
  const [f, setF] = useState<Form>(() => (employee ? { ...employee } : EMPTY));
  // The Languages box keeps what is typed (a trailing comma or space included); the codes are read from it.
  const [languagesText, setLanguagesText] = useState(() => f.languages.join(", "));
  const [followLanguages, setFollowLanguages] = useState(() => followsLanguages(employee));
  useEffect(() => {
    if (!employee) return;
    setF({ ...employee });
    setLanguagesText(employee.languages.join(", "));
    setFollowLanguages(followsLanguages(employee));
  }, [employee]);
  const { data: kbRaw } = useQuery<{ data: Array<{ id: string; name: string; kind: string }> }>({ queryKey: ["/api/knowledge-library"] });
  const kb = kbRaw?.data ?? [];
  const [showPlaybook, setShowPlaybook] = useState(() => !isEmptyPlaybook(employee?.playbook));
  const phoneExists = Boolean(employee?.links.agentId);
  const isFlow = employee?.links.agentType === "flow";
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const setCh = <K extends EmployeeChannel>(k: K, p: Partial<ChannelSettings[K]>) => setF((x) => ({ ...x, channels: { ...x.channels, [k]: { ...x.channels[k], ...p } } }));
  // The other employees that answer a messaging channel now (several share it, each conversation going to the best fit).
  const { data: all } = useQuery<{ data: Employee[] }>({ queryKey: [KEY] });
  const answeredBy = (c: EmployeeChannel) => all?.data.filter((o) => o.id !== employee?.id && o.channels[c].enabled).map((o) => o.name).join(", ") || null;

  // Phone: the same call settings as the Agents page.
  const callOpts = useCallSettingsOptions(f.channels.phone.provider);
  const callValue = useMemo(() => callFieldsOf(f.channels.phone, f.languages, followLanguages), [f.channels.phone, f.languages, followLanguages]);
  const setCall = (patch: Partial<CallFields>) => {
    // Picking a call language other than the first language stops calls following the Languages box.
    if (patch.language !== undefined) setFollowLanguages(patch.language === callLanguageOf(f.languages[0]));
    setF((x) => ({ ...x, channels: { ...x.channels, phone: withCallPatch(x.channels.phone, patch) } }));
  };
  const typeLanguages = (text: string) => {
    setLanguagesText(text);
    set({ languages: parseLanguages(text) });
  };
  const { data: agentsList } = useQuery<Array<{ id: string; languageVoices?: Array<{ language: string; voiceId: string }> }>>({ queryKey: ["/api/agents"], enabled: phoneExists });
  const agentLanguageVoices = agentsList?.find((a) => a.id === employee?.links.agentId)?.languageVoices ?? [];
  const [pendingNumber, setPendingNumber] = useState<string | null>(null);

  // A prompt template (the Agents page's library) fills the instructions and, as there, the phone's greeting, tone and
  // personality when the template suggests them. Written instructions are only replaced after a confirm.
  const [showTemplates, setShowTemplates] = useState(false);
  const applyTemplate = async (t: { systemPrompt: string; firstMessage?: string; suggestedVoiceTone?: string; suggestedPersonality?: string }) => {
    if (f.instructions.trim() && f.instructions.trim() !== t.systemPrompt.trim()
      && !(await confirm({ title: "Replace the instructions with this template?", description: "What you wrote is replaced.", confirmLabel: "Replace" }))) return;
    setF((x) => ({
      ...x,
      instructions: t.systemPrompt,
      channels: {
        ...x.channels,
        phone: withCallPatch(x.channels.phone, {
          ...(t.firstMessage ? { firstMessage: t.firstMessage } : {}),
          ...optionPatch("voiceTone", t.suggestedVoiceTone, VOICE_TONES),
          ...optionPatch("personality", t.suggestedPersonality, PERSONALITIES),
        }),
      },
    }));
    setShowTemplates(false);
  };

  // Website chat: the same look and behaviour as the chatbot builder.
  const web = f.channels.web_chat;
  const look: ChatLook = {
    welcomeMessage: web.welcomeMessage ?? "", primaryColor: web.primaryColor ?? "#0f766e", isPublic: web.enabled,
    leadCapture: web.leadCapture ?? false, voiceEnabled: web.voiceEnabled ?? false,
  };
  const setLook = (p: Partial<ChatLook>) => setCh("web_chat", {
    ...(p.welcomeMessage !== undefined ? { welcomeMessage: p.welcomeMessage || null } : {}),
    ...(p.primaryColor !== undefined ? { primaryColor: p.primaryColor } : {}),
    ...(p.leadCapture !== undefined ? { leadCapture: p.leadCapture } : {}),
    ...(p.voiceEnabled !== undefined ? { voiceEnabled: p.voiceEnabled } : {}),
  });

  // The playbook that is saved: none when its switch is off (rules hidden from view must not block or change the save).
  const playbook = showPlaybook ? cleanPlaybook(f.playbook) : EMPTY_PLAYBOOK;
  const transferShown = f.channels.phone.enabled && !isFlow && wantsCallTransfer({ tools: f.tools, playbook });
  const transferMissing = transferNumberMissing({ tools: f.tools, playbook, channels: f.channels });
  const { data: connRaw } = useQuery<{ data: Record<MessagingChannel, boolean> }>({ queryKey: [`${KEY}/connections`], staleTime: 30_000 });
  const connected = (c: MessagingChannel) => connRaw?.data?.[c] ?? true; // unknown yet: don't flag it
  // What stops the save, shown above the button (the API checks the same and more).
  const blockers = [
    !f.name.trim() && "Give the employee a name",
    !f.instructions.trim() && !f.objectives?.trim() && !f.role?.trim() && !playbook.objective && !playbook.questions.length && "Write the instructions, or fill in the playbook",
    !employee && !EMPLOYEE_CHANNELS.some((c) => f.channels[c].enabled) && "Switch on at least one channel",
    transferMissing,
    ...MESSAGING.filter((c) => f.channels[c].enabled && !(employee?.channels[c].enabled) && !connected(c))
      .map((c) => `${EMPLOYEE_CHANNEL_LABEL[c]} isn't connected yet: connect it in Settings → Messaging, or switch it off`),
  ].filter(Boolean) as string[];

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        ...f, playbook,
        channels: { ...f.channels, phone: { ...f.channels.phone, call: callToSave(f.channels.phone, f.languages, followLanguages) } },
      };
      return (await apiRequest(employee ? "PATCH" : "POST", employee ? `${KEY}/${employee.id}` : KEY, body)).json() as Promise<{ data: Employee }>;
    },
    onSuccess: async (res) => {
      // A number chosen for a new employee is connected once its phone agent exists.
      const agentId = res?.data?.links?.agentId;
      if (!employee && pendingNumber && agentId) {
        try {
          await connectAgentNumber(f.channels.phone.provider, agentId, pendingNumber);
        } catch (e) {
          toast({ title: "Employee created, number not connected", description: `${errText(e)} — connect it from the Phone card.`, variant: "destructive" });
        }
      }
      refresh();
      toast({ title: employee ? "Saved on every channel" : "Employee created" });
      onClose();
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-3xl flex-col gap-0 overflow-hidden p-0" data-testid="employee-dialog">
        <DialogHeader className="border-b px-6 pb-4 pt-6">
          <DialogTitle>{employee ? `Edit ${employee.name}` : "New AI employee"}</DialogTitle>
          <DialogDescription>Instructions, knowledge and tools apply to every channel this employee works on.</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5 text-sm [scrollbar-color:hsl(var(--muted-foreground)/0.4)_transparent] [scrollbar-width:thin]">
          <FormSection title="Profile" hint="Who the employee is. Used on every channel.">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="employee-name">Name</Label><Input id="employee-name" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Sara" data-testid="input-employee-name" /></div>
              <div className="space-y-1"><Label htmlFor="employee-role">Role</Label><Input id="employee-role" value={f.role ?? ""} onChange={(e) => set({ role: e.target.value || null })} placeholder="Leasing consultant" data-testid="input-employee-role" /></div>
              <div className="space-y-1"><Label htmlFor="employee-department">Department</Label><Input id="employee-department" value={f.department ?? ""} onChange={(e) => set({ department: e.target.value || null })} placeholder="Sales" /></div>
              <div className="space-y-1"><Label htmlFor="employee-tone">Tone</Label><Input id="employee-tone" value={f.tone ?? ""} onChange={(e) => set({ tone: e.target.value || null })} placeholder="Warm and concise" /></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="employee-languages">Languages (codes, e.g. en, ar)</Label>
                <Input id="employee-languages" value={languagesText} onChange={(e) => typeLanguages(e.target.value)} placeholder="en, ar" data-testid="input-employee-languages" />
                <p className="text-xs text-muted-foreground">The languages it replies in. Calls use the first one, unless you pick another in the phone's Language & AI tab.</p></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="employee-objectives">Objectives</Label><Textarea id="employee-objectives" rows={2} value={f.objectives ?? ""} onChange={(e) => set({ objectives: e.target.value || null })} placeholder="Qualify enquiries and book viewings" /></div>
              <div className="space-y-1 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="employee-instructions">Instructions (the prompt for phone and chat)</Label>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setShowTemplates((v) => !v)} data-testid="button-employee-templates">
                    <FileText className="mr-1 h-4 w-4" />{showTemplates ? "Hide prompt templates" : "Use a prompt template"}
                  </Button>
                </div>
                {showTemplates && (
                  <div className="rounded-md border p-3" data-testid="employee-templates">
                    <PromptTemplatesLibrary mode="select" onSelectTemplate={applyTemplate} />
                  </div>
                )}
                <Textarea id="employee-instructions" rows={8} value={f.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="How to greet, what to ask, what never to promise…" data-testid="input-employee-instructions" />
                <p className="text-xs text-muted-foreground">Written to the phone agent and the chatbot, together with the role, objectives, tone, languages and playbook.</p>
              </div>
            </div>
          </FormSection>

          <FormSection title="Knowledge" hint="The same documents answer on every channel, calls included.">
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
            <p className="text-xs text-muted-foreground">Manage them in the <Link href="/app/knowledge" className="underline">Knowledge library</Link>.</p>
          </FormSection>

          <FormSection title="Playbook" hint="Questions, objections and escalation rules: build the agent without writing a prompt.">
            <label className="flex items-center gap-2">
              <Switch checked={showPlaybook} onCheckedChange={setShowPlaybook} data-testid="switch-playbook" />Use a playbook
            </label>
            {!showPlaybook && !isEmptyPlaybook(f.playbook) && (
              <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="playbook-off-note">The playbook is off: it is removed from this employee when you save. Switch it back on to keep it.</p>
            )}
            {showPlaybook && <PlaybookEditor value={f.playbook} onChange={(p) => set({ playbook: p })} />}
          </FormSection>

          <FormSection title="Tools" hint="What the employee may do, on every channel.">
            <div className="grid gap-1 sm:grid-cols-2" data-testid="employee-tools">
              {EMPLOYEE_TOOLS.map((t) => (
                <label key={t} className="flex items-center gap-2">
                  <Checkbox checked={f.tools.includes(t)} onCheckedChange={(v) => set({ tools: v ? [...f.tools, t] : f.tools.filter((x) => x !== t) })} data-testid={`tool-${t}`} />
                  {EMPLOYEE_TOOL_LABEL[t]}
                </label>
              ))}
            </div>
          </FormSection>

          <FormSection title="Channels" hint="Where the employee answers.">
            <div className="space-y-3 rounded-md border p-3" data-testid="channel-phone">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-medium"><Switch checked={f.channels.phone.enabled} onCheckedChange={(v) => setCh("phone", { enabled: v })} data-testid="switch-channel-phone" /><Phone className="h-4 w-4" />Phone</label>
                {employee?.links.agentId && !isFlow && (
                  <Button size="sm" variant="ghost" asChild><Link href={`/app/agents/${employee.links.agentId}/sandbox`}>Test in sandbox</Link></Button>
                )}
              </div>
              {f.channels.phone.enabled && !isFlow && (
                <p className="text-xs text-muted-foreground" data-testid="phone-shared-note">
                  Uses the Instructions, Tools and Playbook above. Always an incoming agent (flow agents are made on the Agents page).
                </p>
              )}
              {transferShown && (
                <div className={`space-y-1 rounded-md border p-3 ${transferMissing ? "border-destructive/60 bg-destructive/5" : ""}`} data-testid="transfer-number-box">
                  <Label htmlFor="employee-transfer">Transfer calls to</Label>
                  <Input id="employee-transfer" type="tel" inputMode="tel" value={f.channels.phone.transferNumber ?? ""}
                    onChange={(e) => setCh("phone", { transferNumber: e.target.value || null })} placeholder="+12025550123"
                    aria-invalid={Boolean(transferMissing)} data-testid="input-transfer-number" />
                  <p className={`text-xs ${transferMissing ? "text-destructive" : "text-muted-foreground"}`}>
                    {f.tools.includes("transfer_call") ? "Needed by the \"Transfer calls\" tool." : "Needed by a playbook escalation rule that transfers calls."} International format, with the country code.
                  </p>
                </div>
              )}
              {f.channels.phone.enabled && !isFlow && (
                <Tabs defaultValue="voice" className="w-full" data-testid="phone-settings">
                  <TabsList className="flex h-auto flex-wrap justify-start">
                    <TabsTrigger value="voice" data-testid="tab-phone-voice">Engine & voice</TabsTrigger>
                    <TabsTrigger value="ai" data-testid="tab-phone-ai">Language & AI</TabsTrigger>
                    <TabsTrigger value="greeting" data-testid="tab-phone-greeting">First message</TabsTrigger>
                    <TabsTrigger value="actions" data-testid="tab-phone-actions">Call actions</TabsTrigger>
                    <TabsTrigger value="number" data-testid="tab-phone-number">Phone number</TabsTrigger>
                  </TabsList>
                  <TabsContent value="voice" className="space-y-6 pt-2">
                    <EngineSection value={callValue} onChange={setCall} opts={callOpts} locked={phoneExists} />
                    <VoiceSection value={callValue} onChange={setCall} opts={callOpts}
                      languageVoices={employee?.links.agentId ? { agentId: employee.links.agentId, initial: agentLanguageVoices } : undefined} />
                  </TabsContent>
                  <TabsContent value="ai" className="pt-2">
                    <LanguageModelSection value={callValue} onChange={setCall} opts={callOpts} />
                  </TabsContent>
                  <TabsContent value="greeting" className="pt-2">
                    <FirstMessageField value={callValue} onChange={setCall} id="employee-first-message" />
                  </TabsContent>
                  <TabsContent value="actions" className="space-y-4 pt-2">
                    <p className="text-xs text-muted-foreground">Booking and call transfer are set with the Tools above (and transfer also by the playbook's escalation rules).</p>
                    <CallActionsSection value={callValue} onChange={setCall} opts={callOpts} include={{ transfer: false, booking: false }} />
                  </TabsContent>
                  <TabsContent value="number" className="pt-2">
                    <AgentPhoneNumbers engine={f.channels.phone.provider} agentId={employee?.links.agentId ?? null} pending={pendingNumber} onPendingChange={setPendingNumber} />
                  </TabsContent>
                </Tabs>
              )}
              {isFlow && <p className="text-xs text-muted-foreground">A flow agent follows its flow; edit it in the Flow builder.</p>}
            </div>
            <div className="space-y-3 rounded-md border p-3" data-testid="channel-web_chat">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-medium"><Switch checked={web.enabled} onCheckedChange={(v) => setCh("web_chat", { enabled: v })} data-testid="switch-channel-web_chat" /><Globe className="h-4 w-4" />Website chat</label>
                {employee?.links.chatbotId && (
                  <Button size="sm" variant="ghost" asChild><Link href="/app/chat/chatbots" data-testid="link-chat-embed">Embed code & sharing</Link></Button>
                )}
              </div>
              {web.enabled && (
                <Tabs defaultValue="appearance" className="w-full" data-testid="chat-settings">
                  <TabsList className="flex h-auto flex-wrap justify-start">
                    <TabsTrigger value="appearance" data-testid="tab-chat-appearance">Appearance</TabsTrigger>
                    <TabsTrigger value="behaviour" data-testid="tab-chat-behaviour">Answers</TabsTrigger>
                    <TabsTrigger value="widget" data-testid="tab-chat-widget">Widget</TabsTrigger>
                  </TabsList>
                  <TabsContent value="appearance" className="pt-2">
                    <ChatAppearanceFields value={look} onChange={setLook} showPublic={false} />
                  </TabsContent>
                  <TabsContent value="behaviour" className="space-y-2 pt-2">
                    <ChatTemperatureField value={web.temperature ?? 0.2} onChange={(v) => setCh("web_chat", { temperature: v })} />
                    <p className="text-xs text-muted-foreground">Low keeps answers close to the knowledge; higher is freer. What it may do is set with the Tools above.</p>
                  </TabsContent>
                  <TabsContent value="widget" className="pt-2">
                    <WidgetSettingsPanel value={web.widget ?? DEFAULT_WIDGET} onChange={(widget) => setCh("web_chat", { widget })} />
                  </TabsContent>
                </Tabs>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {MESSAGING.map((c) => {
                const I = ICON[c];
                const owner = answeredBy(c);
                const on = f.channels[c].enabled;
                const notConnected = !connected(c);
                return (
                  <div key={c} className={`flex flex-col gap-1 rounded-md border p-3 ${on && notConnected ? "border-destructive/60" : ""}`} data-testid={`channel-${c}`}>
                    <label className="flex items-center gap-2 font-medium">
                      <Switch checked={on} onCheckedChange={(v) => setCh(c, { enabled: v })} data-testid={`switch-channel-${c}`} /><I className="h-4 w-4" />{EMPLOYEE_CHANNEL_LABEL[c]}
                      {notConnected && <Badge variant="outline" className="ml-auto text-[10px] font-normal" data-testid={`channel-unconnected-${c}`}>Not connected</Badge>}
                    </label>
                    {notConnected && (
                      <span className="text-xs text-muted-foreground">
                        {c === "sms" ? <>Add a number in <Link href="/app/phone-numbers" className="underline">Phone numbers</Link> first.</>
                          : <>Connect it in <Link href="/app/settings?tab=messaging" className="underline">Settings → Messaging</Link> first.</>}
                      </span>
                    )}
                    {owner && (
                      <span className="text-xs text-muted-foreground" data-testid={`channel-owner-${c}`}>
                        {on ? `Answers together with ${owner}` : `Answered by ${owner}`}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">WhatsApp, SMS, email and Messenger answer with this employee's chat brain. When several employees have a channel on, each conversation goes to the one whose role and documents fit it.</p>
          </FormSection>

          <label className="flex items-center gap-2 font-medium"><Switch checked={f.status === "active"} onCheckedChange={(v) => set({ status: v ? "active" : "paused" })} data-testid="switch-employee-active" />Active</label>
          {f.status === "paused" && <p className="-mt-4 text-xs text-muted-foreground">Paused: no channel answers. The channel switches are kept for when you turn it back on.</p>}
        </div>
        <div className="space-y-3 border-t bg-background px-6 py-4">
          {blockers.length > 0 && (
            <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs" role="alert" data-testid="employee-blockers">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <ul className="space-y-1">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || blockers.length > 0} data-testid="button-save-employee">
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{employee ? "Save on every channel" : "Create employee"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A titled block of the employee form. */
function FormSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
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
