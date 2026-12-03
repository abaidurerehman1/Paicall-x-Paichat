/**
 * IND-01: /app/onboarding — getting a new business ready in minutes.
 *   1 Business profile → 2 Industry → 3 Goals (and the modules switched on) → 4 Channels to connect →
 *   5 Install the industry pack (AI employees, pipeline, fields, knowledge skeleton, sequence) → 6 Test the first AI employee
 * Each step is saved, so the wizard resumes where it was left; "Skip for now" goes to the dashboard (it can be
 * opened again from Settings → Business).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { CheckCircle2, Circle, Loader2, Rocket, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CURRENCIES, LANGUAGES, MODULES } from "@shared/modules";
import { GOAL_LABEL, GOALS, modulesFor, pick, WIZARD_INDUSTRIES, WIZARD_INDUSTRY_LABEL, type Goal, type Lang, type WizardIndustry } from "@shared/industry-packs";
import { TimezoneSelect } from "@/components/campaigns/TimezoneSelect";

const STEPS = ["profile", "industry", "goals", "channels", "pack", "test"] as const;
const STEP_LABEL: Record<(typeof STEPS)[number], string> = { profile: "Business", industry: "Industry", goals: "Goals", channels: "Channels", pack: "AI team", test: "Try it" };
const CHANNEL_LABEL: Record<string, string> = { phone: "A phone number for AI calls", whatsapp: "WhatsApp Business", email: "Your email sending domain", calendar: "Google / Outlook calendar" };

type State = {
  status: string; step: string; industry: WizardIndustry | null; goals: Goal[]; packKey: string | null; employeeId: string | null;
  workspace: { profile: { legalName: string | null; country: string | null; currency: string; defaultLanguage: string; timezone: string } };
  channels: Array<{ key: string; connected: boolean; link: string }>;
};
type PackInfo = {
  key: string; name: string; description: string; employees: Array<{ name: string; role: string }>; pipelines: Array<{ name: string; stages: string[] }>;
  fields: string[]; knowledge: string[]; sequence: string; templates: string[]; taskTemplates: string[]; automations: Array<{ name: string; description: string }>; installed: unknown;
};

export default function OnboardingPage() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const { data } = useQuery<{ data: State }>({ queryKey: ["/api/onboarding"] });
  const s = data?.data;
  const [step, setStep] = useState<string>("profile");
  useEffect(() => { if (s) setStep(STEPS.includes(s.step as any) ? s.step : "profile"); }, [s?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const lang: Lang = s?.workspace.profile.defaultLanguage === "ar" ? "ar" : "en";

  const save = useMutation({
    mutationFn: async (v: { step: string; data: unknown }) => (await apiRequest("POST", "/api/onboarding/step", v)).json(),
    onSuccess: (r) => { queryClient.setQueryData(["/api/onboarding"], r); queryClient.invalidateQueries({ queryKey: ["/api/module-access"] }); setStep(r.data.step === "done" ? "test" : r.data.step); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const finish = useMutation({
    mutationFn: async (skipped: boolean) => (await apiRequest("POST", "/api/onboarding/finish", { skipped })).json(),
    // The new state goes into the cache first, so the dashboard doesn't send back here from the old "pending" copy.
    onSuccess: (r) => {
      queryClient.setQueryData(["/api/onboarding"], r);
      queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "/api/onboarding" });
      navigate("/app");
    },
  });
  if (!s) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const idx = STEPS.indexOf(step as any);

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6" data-testid="onboarding" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Rocket className="h-6 w-6" />Let's set up your business</h1>
        <Button variant="ghost" size="sm" onClick={() => finish.mutate(true)} data-testid="button-skip-onboarding">Skip for now</Button>
      </div>
      <ol className="flex flex-wrap gap-2 text-sm" data-testid="onboarding-steps">
        {STEPS.map((k, i) => (
          <li key={k} className={`flex items-center gap-1 rounded-full border px-3 py-1 ${i === idx ? "border-primary text-primary" : i < idx ? "text-muted-foreground" : ""}`}>
            {i < idx ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}{i + 1}. {STEP_LABEL[k]}
          </li>
        ))}
      </ol>
      <Card className="p-5">
        {step === "profile" && <ProfileStep s={s} busy={save.isPending} onNext={(d) => save.mutate({ step: "profile", data: d })} />}
        {step === "industry" && <IndustryStep value={s.industry} lang={lang} busy={save.isPending} onNext={(industry) => save.mutate({ step: "industry", data: { industry } })} />}
        {step === "goals" && <GoalsStep s={s} lang={lang} busy={save.isPending} onNext={(goals, modules) => save.mutate({ step: "goals", data: { goals, modules } })} />}
        {step === "channels" && <ChannelsStep s={s} busy={save.isPending} onNext={() => save.mutate({ step: "channels", data: {} })} />}
        {step === "pack" && <PackStep s={s} lang={lang} busy={save.isPending} onNext={(packKey, language) => save.mutate({ step: "pack", data: { packKey, language } })} />}
        {step === "test" && <TestStep s={s} onFinish={() => finish.mutate(false)} busy={finish.isPending} />}
      </Card>
    </div>
  );
}

function ProfileStep({ s, busy, onNext }: { s: State; busy: boolean; onNext: (d: Record<string, unknown>) => void }) {
  const p = s.workspace.profile;
  const [f, setF] = useState({ legalName: p.legalName ?? "", country: p.country ?? "", currency: p.currency, defaultLanguage: p.defaultLanguage, timezone: p.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone });
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Your business</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label>Business name</Label><Input value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} data-testid="ob-name" /></div>
        <div className="space-y-1"><Label>Country (2 letters)</Label><Input maxLength={2} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value.toUpperCase() })} data-testid="ob-country" /></div>
        <div className="space-y-1"><Label>Currency</Label>
          <Select value={f.currency} onValueChange={(v) => setF({ ...f, currency: v })}><SelectTrigger data-testid="ob-currency"><SelectValue /></SelectTrigger>
            <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label>Language of your AI team</Label>
          <Select value={f.defaultLanguage} onValueChange={(v) => setF({ ...f, defaultLanguage: v })}><SelectTrigger data-testid="ob-language"><SelectValue /></SelectTrigger>
            <SelectContent>{LANGUAGES.map((l) => <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1 sm:col-span-2"><Label>Time zone</Label><TimezoneSelect value={f.timezone} onChange={(zone) => setF({ ...f, timezone: zone })} testId="ob-timezone" hint="time" /></div>
      </div>
      <Button onClick={() => onNext({ ...f, country: f.country || null })} disabled={!f.legalName.trim() || busy} data-testid="ob-next">Continue</Button>
    </div>
  );
}

function IndustryStep({ value, lang, busy, onNext }: { value: WizardIndustry | null; lang: Lang; busy: boolean; onNext: (i: WizardIndustry) => void }) {
  const [v, setV] = useState<WizardIndustry | null>(value);
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">What does your business do?</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {WIZARD_INDUSTRIES.map((i) => (
          <button type="button" key={i} onClick={() => setV(i)} className={`rounded-md border p-4 text-left ${v === i ? "border-primary bg-primary/5" : ""}`} data-testid={`ob-industry-${i}`}>
            <div className="font-medium">{pick(WIZARD_INDUSTRY_LABEL[i], lang)}</div>
          </button>
        ))}
      </div>
      <Button onClick={() => v && onNext(v)} disabled={!v || busy} data-testid="ob-next">Continue</Button>
    </div>
  );
}

function GoalsStep({ s, lang, busy, onNext }: { s: State; lang: Lang; busy: boolean; onNext: (g: Goal[], modules: string[]) => void }) {
  const [goals, setGoals] = useState<Goal[]>(s.goals ?? []);
  const suggested = modulesFor(s.industry ?? "other", goals);
  const [modules, setModules] = useState<string[] | null>(null);
  const on = modules ?? suggested;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">What do you want first?</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {GOALS.map((g) => (
          <label key={g} className="flex items-center gap-2 rounded-md border p-3 text-sm">
            <Checkbox checked={goals.includes(g)} onCheckedChange={(c) => { setGoals(c ? [...goals, g] : goals.filter((x) => x !== g)); setModules(null); }} data-testid={`ob-goal-${g}`} />
            {pick(GOAL_LABEL[g], lang)}
          </label>
        ))}
      </div>
      <div>
        <h3 className="mb-1 text-sm font-semibold">Modules switched on</h3>
        <p className="mb-2 text-xs text-muted-foreground">Only these will show in your menu; the rest is switched off. You can change this any time in Settings → Business.</p>
        <div className="flex flex-wrap gap-2" data-testid="ob-modules">
          {MODULES.map((m) => (
            <label key={m.id} className="flex items-center gap-1 rounded border px-2 py-1 text-xs">
              <Checkbox checked={on.includes(m.id)} onCheckedChange={(c) => setModules(c ? [...on, m.id] : on.filter((x) => x !== m.id))} data-testid={`ob-module-${m.id}`} />{m.label}
            </label>
          ))}
        </div>
      </div>
      <Button onClick={() => onNext(goals, on)} disabled={busy} data-testid="ob-next">Continue</Button>
    </div>
  );
}

function ChannelsStep({ s, busy, onNext }: { s: State; busy: boolean; onNext: () => void }) {
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Connect your channels</h2>
      <p className="text-sm text-muted-foreground">Connect what you have now; the rest can wait. Your AI team can already chat on your website without any of these.</p>
      <ul className="space-y-2" data-testid="ob-channels">
        {s.channels.map((c) => (
          <li key={c.key} className="flex items-center justify-between rounded-md border p-3 text-sm">
            <span>{CHANNEL_LABEL[c.key] ?? c.key}</span>
            {c.connected ? <Badge data-testid={`ob-channel-${c.key}`}>Connected</Badge> : <a className="text-primary underline" href={c.link} target="_blank" rel="noreferrer" data-testid={`ob-channel-${c.key}`}>Connect</a>}
          </li>
        ))}
      </ul>
      <Button onClick={onNext} disabled={busy} data-testid="ob-next">Continue</Button>
    </div>
  );
}

function PackStep({ s, lang, busy, onNext }: { s: State; lang: Lang; busy: boolean; onNext: (packKey: string, language: Lang) => void }) {
  const [language, setLanguage] = useState<Lang>(lang);
  const { data } = useQuery<{ data: PackInfo[] }>({ queryKey: [`/api/industry-packs?lang=${language}`] });
  const pack = data?.data.find((p) => p.key === s.packKey) ?? data?.data.find((p) => p.key === "generic");
  if (!pack) return <Loader2 className="h-5 w-5 animate-spin" />;
  return (
    <div className="space-y-4" data-testid="ob-pack">
      <h2 className="text-lg font-semibold">Your AI team: {pack.name}</h2>
      <p className="text-sm text-muted-foreground">{pack.description}</p>
      <ul className="space-y-1 text-sm">
        <li><span className="font-medium">AI employees:</span> {pack.employees.map((e) => `${e.name} (${e.role})`).join(", ")}</li>
        {pack.pipelines.map((p) => <li key={p.name}><span className="font-medium">Pipeline:</span> {p.name}: {p.stages.join(" → ")}</li>)}
        <li><span className="font-medium">Fields:</span> {pack.fields.join(", ")}</li>
        <li><span className="font-medium">Knowledge to fill in:</span> {pack.knowledge.join(", ")}</li>
        <li><span className="font-medium">Follow-up sequence (draft):</span> {pack.sequence}</li>
        {pack.templates.length > 0 && <li><span className="font-medium">Outreach templates (drafts):</span> {pack.templates.join(", ")}</li>}
        {pack.taskTemplates.length > 0 && <li><span className="font-medium">Field-team task templates:</span> {pack.taskTemplates.join(", ")}</li>}
        {pack.automations.map((a) => <li key={a.name}><span className="font-medium">Automation (on):</span> {a.name}. {a.description}</li>)}
      </ul>
      <div className="flex items-center gap-2 text-sm">Language:
        <Select value={language} onValueChange={(v) => setLanguage(v as Lang)}><SelectTrigger className="w-32" data-testid="ob-pack-language"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="en">English</SelectItem><SelectItem value="ar">العربية</SelectItem></SelectContent></Select>
      </div>
      <Button onClick={() => onNext(pack.key, language)} disabled={busy} data-testid="ob-install">{busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Install</Button>
    </div>
  );
}

function TestStep({ s, onFinish, busy }: { s: State; onFinish: () => void; busy: boolean }) {
  const { toast } = useToast();
  const [history, setHistory] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);
  const [text, setText] = useState("");
  const send = useMutation({
    mutationFn: async (h: typeof history) => (await apiRequest("POST", "/api/onboarding/test-chat", { employeeId: s.employeeId, history: h })).json(),
    onSuccess: (r, h) => setHistory([...h, { role: "assistant", text: r.data.reply || "…" }]),
    onError: (e) => toast({ title: "No answer", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="space-y-4" data-testid="ob-test">
      <h2 className="text-lg font-semibold">Try your first AI employee</h2>
      <p className="text-sm text-muted-foreground">Write as a customer would. Nothing is sent to anyone. Fill in your knowledge base later so it can answer with your real details.</p>
      <div className="max-h-72 space-y-2 overflow-y-auto rounded-md border p-3 text-sm" data-testid="ob-chat">
        {history.map((m, i) => <div key={i} className={m.role === "user" ? "text-right" : ""}><span className={`inline-block rounded-md px-3 py-1 ${m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{m.text}</span></div>)}
        {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
      </div>
      {s.employeeId ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; const h = [...history, { role: "user" as const, text }]; setHistory(h); setText(""); send.mutate(h); }}>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Hi, I'm interested…" data-testid="ob-chat-input" />
          <Button type="submit" disabled={send.isPending} data-testid="ob-chat-send"><Send className="h-4 w-4" /></Button>
        </form>
      ) : <p className="text-sm text-muted-foreground">Install the pack first.</p>}
      <Button onClick={onFinish} disabled={busy} data-testid="ob-finish">Finish and go to the dashboard</Button>
    </div>
  );
}
