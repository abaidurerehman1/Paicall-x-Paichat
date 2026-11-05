/**
 * Lead intake tabs for INB-06 (Qualification: criteria, weights, qualified-from), INB-08 (Alerts: which situations
 * alert the lead's person) and INB-09 (Follow-ups: ready-made no-response sequences), plus the per-rep alert
 * channels / quiet hours and booking calendar shown on each rep card.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CRITERION_TYPES, type Criterion, type QualificationSettings } from "@shared/qualification";
import { ALERT_RULE_LABEL, DEFAULT_PERSON_PREFS, type AlertSettings, type PersonAlertPrefs } from "@shared/lead-alerts";

const API = "/api/inbound";
const NONE = "__none";
const TYPE_LABEL: Record<Criterion["type"], string> = { text: "Text", number: "Number", choice: "Choice", yes_no: "Yes / no" };
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const optNum = (s: string) => (s.trim() === "" ? null : Number(s));

function useSettings<T>(path: string, done: string) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: T }>({ queryKey: [`${API}/${path}`], staleTime: 0 });
  const [draft, setDraft] = useState<T | null>(null);
  const save = useMutation({
    mutationFn: async (body: T) => (await apiRequest("PUT", `${API}/${path}`, body)).json(),
    onSuccess: () => { setDraft(null); queryClient.invalidateQueries({ queryKey: [`${API}/${path}`] }); toast({ title: done }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return { value: draft ?? data?.data ?? null, dirty: draft != null, set: setDraft, discard: () => setDraft(null), save };
}

function SaveBar({ dirty, pending, onSave, onDiscard, testId }: { dirty: boolean; pending: boolean; onSave: () => void; onDiscard: () => void; testId: string }) {
  return (
    <div className="flex justify-end gap-2">
      {dirty && <Button variant="ghost" onClick={onDiscard}>Discard</Button>}
      <Button disabled={!dirty || pending} onClick={onSave} data-testid={testId}>Save</Button>
    </div>
  );
}

// ── INB-06 Qualification ─────────────────────────────────────────────────────────────

function CriterionEditor({ c, onChange, onRemove, index }: { c: Criterion; onChange: (c: Criterion) => void; onRemove: () => void; index: number }) {
  const good = c.good ?? {};
  const bad = c.disqualify ?? {};
  return (
    <Card className="space-y-3 p-3" data-testid={`criterion-${index}`}>
      <div className="grid gap-3 md:grid-cols-4">
        <div className="space-y-1"><Label>Field name</Label><Input value={c.key} placeholder="budget" onChange={(e) => onChange({ ...c, key: e.target.value })} data-testid={`input-criterion-key-${index}`} /></div>
        <div className="space-y-1"><Label>Label</Label><Input value={c.label} placeholder="Budget" onChange={(e) => onChange({ ...c, label: e.target.value })} /></div>
        <div className="space-y-1">
          <Label>Answer type</Label>
          <Select value={c.type} onValueChange={(v) => onChange({ ...c, type: v as Criterion["type"], good: {}, disqualify: {} })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{CRITERION_TYPES.map((t) => <SelectItem key={t} value={t}>{TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label>Points</Label><Input type="number" min={0} max={100} value={c.weight} onChange={(e) => onChange({ ...c, weight: Number(e.target.value) })} /></div>
      </div>
      <div className="space-y-1"><Label>Question the AI asks</Label><Input value={c.question} placeholder="Roughly what budget do you have in mind?" onChange={(e) => onChange({ ...c, question: e.target.value })} /></div>
      {c.type === "choice" && (
        <div className="space-y-1"><Label>Options (comma separated)</Label><Input value={(c.options ?? []).join(", ")} onChange={(e) => onChange({ ...c, options: list(e.target.value) })} /></div>
      )}
      <div className="grid gap-3 md:grid-cols-2 text-sm">
        {c.type === "number" && (<>
          <div className="flex items-center gap-2">Good from <Input className="w-28" value={good.min ?? ""} onChange={(e) => onChange({ ...c, good: { ...good, min: optNum(e.target.value) } })} /> to <Input className="w-28" value={good.max ?? ""} onChange={(e) => onChange({ ...c, good: { ...good, max: optNum(e.target.value) } })} /></div>
          <div className="flex items-center gap-2">Disqualify below <Input className="w-28" value={bad.below ?? ""} onChange={(e) => onChange({ ...c, disqualify: { ...bad, below: optNum(e.target.value) } })} /> or above <Input className="w-28" value={bad.above ?? ""} onChange={(e) => onChange({ ...c, disqualify: { ...bad, above: optNum(e.target.value) } })} /></div>
        </>)}
        {c.type === "choice" && (<>
          <div className="space-y-1"><Label>Good answers</Label><Input value={(good.options ?? []).join(", ")} onChange={(e) => onChange({ ...c, good: { options: list(e.target.value) } })} /></div>
          <div className="space-y-1"><Label>Disqualifying answers</Label><Input value={(bad.options ?? []).join(", ")} onChange={(e) => onChange({ ...c, disqualify: { options: list(e.target.value) } })} /></div>
        </>)}
        {c.type === "yes_no" && (<>
          <label className="flex items-center gap-2"><Switch checked={good.yes !== false} onCheckedChange={(v) => onChange({ ...c, good: { yes: v } })} />"Yes" is a good answer</label>
          <label className="flex items-center gap-2"><Switch checked={bad.no === true} onCheckedChange={(v) => onChange({ ...c, disqualify: { no: v } })} />"No" disqualifies</label>
        </>)}
        {c.type === "text" && <p className="text-muted-foreground md:col-span-2">Any answer earns the points.</p>}
      </div>
      <div className="flex justify-end"><Button variant="ghost" size="sm" onClick={onRemove}><Trash2 className="h-4 w-4 mr-1" />Remove</Button></div>
    </Card>
  );
}

export function QualificationTab() {
  const st = useSettings<QualificationSettings>("qualification", "Qualification saved");
  const s = st.value;
  if (!s) return null;
  const set = (patch: Partial<QualificationSettings>) => st.set({ ...s, ...patch });
  const setCriterion = (i: number, c: Criterion) => set({ criteria: s.criteria.map((x, j) => (j === i ? c : x)) });
  const total = s.criteria.reduce((n, c) => n + (Number(c.weight) || 0), 0);
  return (
    <div className="space-y-4" data-testid="qualification-tab">
      <Card className="space-y-3 p-4">
        <label className="flex items-center gap-2 font-medium"><Switch checked={s.enabled} onCheckedChange={(v) => set({ enabled: v })} data-testid="switch-qualification" />Qualify leads</label>
        <p className="text-sm text-muted-foreground">
          Answers come from form fields with the same name, from conversations (the AI only reads the answer out) and from staff edits on the lead.
          The score and status are computed from these rules: score = points of good answers ÷ all points. A disqualifying answer means disqualified.
          A newly qualified lead is assigned (Routing) and alerts its person (Alerts).
        </p>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <div className="flex items-center gap-2">Qualified from score <Input type="number" min={1} max={100} className="w-24" value={s.qualifiedAt} onChange={(e) => set({ qualifiedAt: Number(e.target.value) })} data-testid="input-qualified-at" /></div>
          <label className="flex items-center gap-2"><Switch checked={s.askInConversations} onCheckedChange={(v) => set({ askInConversations: v })} />The WhatsApp / chat AI asks the open questions</label>
          <span className="text-muted-foreground">{total} points in total</span>
        </div>
      </Card>
      {s.criteria.map((c, i) => <CriterionEditor key={i} index={i} c={c} onChange={(x) => setCriterion(i, x)} onRemove={() => set({ criteria: s.criteria.filter((_, j) => j !== i) })} />)}
      <Button variant="outline" onClick={() => set({ criteria: [...s.criteria, { key: "", label: "", question: "", type: "text", weight: 25 }] })} disabled={s.criteria.length >= 20} data-testid="button-add-criterion"><Plus className="h-4 w-4 mr-1" />Add criterion</Button>
      <SaveBar dirty={st.dirty} pending={st.save.isPending} onSave={() => st.save.mutate(s)} onDiscard={st.discard} testId="button-save-qualification" />
    </div>
  );
}

// ── INB-08 Alerts ────────────────────────────────────────────────────────────────────

export function AlertsTab() {
  const st = useSettings<AlertSettings>("alerts", "Alerts saved");
  const s = st.value;
  if (!s) return null;
  const r = s.rules;
  const rule = <K extends keyof AlertSettings["rules"]>(k: K, patch: Partial<AlertSettings["rules"][K]>) => st.set({ ...s, rules: { ...r, [k]: { ...r[k], ...patch } } });
  const toggle = (k: keyof AlertSettings["rules"]) => (
    <Switch checked={r[k].enabled} onCheckedChange={(v) => rule(k, { enabled: v } as any)} data-testid={`switch-alert-${k}`} />
  );
  return (
    <div className="space-y-4" data-testid="alerts-tab">
      <Card className="space-y-4 p-4">
        <label className="flex items-center gap-2 font-medium"><Switch checked={s.enabled} onCheckedChange={(v) => st.set({ ...s, enabled: v })} data-testid="switch-alerts" />Alert the lead's person</label>
        <p className="text-sm text-muted-foreground">
          The lead's assigned rep (or you, when nobody has it) is alerted within seconds on the channels set on their rep card (Routing). Each situation alerts once a day per lead.
          Quiet hours hold alerts, except urgent ones.
        </p>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-3">{toggle("human_request")}<span className="w-40 font-medium">{ALERT_RULE_LABEL.human_request}</span>
            <label className="flex items-center gap-2"><Switch checked={r.human_request.urgent} onCheckedChange={(v) => rule("human_request", { urgent: v })} />Urgent (ignores quiet hours)</label></div>
          <div className="flex flex-wrap items-center gap-3">{toggle("complaint")}<span className="w-40 font-medium">{ALERT_RULE_LABEL.complaint}</span>
            <label className="flex items-center gap-2"><Switch checked={r.complaint.urgent} onCheckedChange={(v) => rule("complaint", { urgent: v })} />Urgent (ignores quiet hours)</label></div>
          <div className="flex flex-wrap items-center gap-3">{toggle("high_score")}<span className="w-40 font-medium">{ALERT_RULE_LABEL.high_score}</span>
            score from <Input type="number" min={1} max={100} className="w-24" value={r.high_score.min} onChange={(e) => rule("high_score", { min: Number(e.target.value) })} /></div>
          <div className="flex flex-wrap items-center gap-3">{toggle("vip")}<span className="w-40 font-medium">{ALERT_RULE_LABEL.vip}</span>
            contact tag <Input className="w-32" value={r.vip.tag} onChange={(e) => rule("vip", { tag: e.target.value })} /></div>
          <div className="flex flex-wrap items-center gap-3">{toggle("large_deal")}<span className="w-40 font-medium">{ALERT_RULE_LABEL.large_deal}</span>
            value from <Input type="number" min={1} className="w-36" value={r.large_deal.minValue} onChange={(e) => rule("large_deal", { minValue: Number(e.target.value) })} /></div>
          <div className="flex flex-wrap items-center gap-3">{toggle("qualified")}<span className="w-40 font-medium">{ALERT_RULE_LABEL.qualified}</span>
            <span className="text-muted-foreground">when the lead becomes qualified (Qualification)</span></div>
        </div>
      </Card>
      <SaveBar dirty={st.dirty} pending={st.save.isPending} onSave={() => st.save.mutate(s)} onDiscard={st.discard} testId="button-save-alerts" />
    </div>
  );
}

/** On a rep card: how this person is alerted, and the calendar their appointments are booked into. */
export function RepAlertFields({ value, calendarId, onChange }: {
  value: Partial<PersonAlertPrefs> | null; calendarId: string | null;
  onChange: (prefs: PersonAlertPrefs, calendarId: string | null) => void;
}) {
  const p: PersonAlertPrefs = { ...DEFAULT_PERSON_PREFS, ...(value ?? {}), quietHours: { ...DEFAULT_PERSON_PREFS.quietHours, ...(value?.quietHours ?? {}) } };
  const { data: cals } = useQuery<{ data: Array<{ id: string; providerName: string; label: string }> }>({ queryKey: ["/api/scheduling/calendars"] });
  const set = (patch: Partial<PersonAlertPrefs>) => onChange({ ...p, ...patch }, calendarId);
  const channels: Array<[keyof PersonAlertPrefs, string]> = [["inApp", "In app"], ["email", "Email"], ["push", "Push"], ["whatsapp", "WhatsApp"], ["sms", "SMS"]];
  return (
    <div className="grid gap-3 rounded-md border p-3 text-sm md:grid-cols-2" data-testid="rep-alert-fields">
      <div className="space-y-2">
        <Label>Lead alerts by</Label>
        <div className="flex flex-wrap gap-3">
          {channels.map(([k, label]) => <label key={k} className="flex items-center gap-1"><Switch checked={Boolean(p[k])} onCheckedChange={(v) => set({ [k]: v } as Partial<PersonAlertPrefs>)} data-testid={`switch-rep-alert-${k}`} />{label}</label>)}
        </div>
        {(p.whatsapp || p.sms) && <Input placeholder="+447700900123" value={p.phone ?? ""} onChange={(e) => set({ phone: e.target.value || null })} data-testid="input-rep-alert-phone" />}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1"><Switch checked={p.quietHours.enabled} onCheckedChange={(v) => set({ quietHours: { ...p.quietHours, enabled: v } })} data-testid="switch-rep-quiet" />Quiet hours</label>
          <Input type="time" className="w-28" value={p.quietHours.start} onChange={(e) => set({ quietHours: { ...p.quietHours, start: e.target.value } })} />–
          <Input type="time" className="w-28" value={p.quietHours.end} onChange={(e) => set({ quietHours: { ...p.quietHours, end: e.target.value } })} />
        </div>
      </div>
      <div className="space-y-2">
        <Label>Booking calendar</Label>
        <Select value={calendarId ?? NONE} onValueChange={(v) => onChange(p, v === NONE ? null : v)}>
          <SelectTrigger data-testid="select-rep-calendar"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>The account's booking calendar</SelectItem>
            {cals?.data.map((c) => <SelectItem key={c.id} value={c.id}>{c.providerName}: {c.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">The AI offers only times free in this calendar for this rep's leads. Set the default in Appointments → Calendar & reminders.</p>
      </div>
    </div>
  );
}

// ── INB-09 Follow-ups ────────────────────────────────────────────────────────────────

type Step = { afterMinutes: number; text: string; subject?: string; templateName?: string };
type Sequence = { id: string; name: string; status: string };
const SOURCES: Array<[string, string]> = [[NONE, "Every new lead"], ["website_form", "Website form"], ["webhook", "Webhook"], ["api", "API"], ["chat", "Website chat"], ["incoming", "Incoming call / message"], ["campaign", "Campaign"]];
const after = (m: number) => (m % 1440 === 0 ? `${m / 1440} d` : m % 60 === 0 ? `${m / 60} h` : `${m} min`);

export function FollowupsTab() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { sequences: Sequence[]; defaultSteps: Step[] } }>({ queryKey: [`${API}/followups`], staleTime: 0 });
  const { data: numbers } = useQuery<any>({ queryKey: ["/api/phone-numbers"] });
  const [channel, setChannel] = useState<"whatsapp" | "sms" | "email">("email");
  const [source, setSource] = useState(NONE);
  const [fromPhoneNumberId, setFrom] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const current = steps ?? data?.data.defaultSteps ?? [];
  const numberList: Array<{ id: string; phoneNumber?: string; phone_number?: string }> = Array.isArray(numbers) ? numbers : numbers?.data ?? [];
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/followups`, { channel, source: source === NONE ? null : source, fromPhoneNumberId, steps: current })).json(),
    onSuccess: () => { setSteps(null); queryClient.invalidateQueries({ queryKey: [`${API}/followups`] }); toast({ title: "Follow-up sequence is on" }); },
    onError: (e) => { queryClient.invalidateQueries({ queryKey: [`${API}/followups`] }); toast({ title: "Not switched on", description: errText(e), variant: "destructive" }); },
  });
  const setStep = (i: number, patch: Partial<Step>) => setSteps(current.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <div className="space-y-4" data-testid="followups-tab">
      <Card className="space-y-3 p-4">
        <h3 className="font-semibold">Follow up leads who don't reply</h3>
        <p className="text-sm text-muted-foreground">
          A sequence of nudges after a new lead arrives. It stops the moment the lead replies, books or opts out, so nothing more is sent after a reply.
          After the last message the lead is closed with lost reason "no response". It is an automation you can also edit in Automations.
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1"><Label>Channel</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as typeof channel)}>
              <SelectTrigger data-testid="select-followup-channel"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="email">Email</SelectItem><SelectItem value="sms">SMS</SelectItem><SelectItem value="whatsapp">WhatsApp (templates)</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Leads from</Label>
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{SOURCES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {channel === "sms" && (
            <div className="space-y-1"><Label>SMS number</Label>
              <Select value={fromPhoneNumberId ?? ""} onValueChange={(v) => setFrom(v || null)}>
                <SelectTrigger><SelectValue placeholder="Sending number" /></SelectTrigger>
                <SelectContent>{numberList.map((n) => <SelectItem key={n.id} value={n.id}>{n.phoneNumber ?? n.phone_number}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
        </div>
        {current.map((s, i) => (
          <div key={i} className="grid gap-2 rounded-md border p-3 md:grid-cols-[10rem_1fr_auto]" data-testid={`followup-step-${i}`}>
            <div className="space-y-1">
              <Label className="text-xs">{i === current.length - 1 ? "Closing message" : `Message ${i + 1}`} after (minutes)</Label>
              <Input type="number" min={1} value={s.afterMinutes} onChange={(e) => setStep(i, { afterMinutes: Number(e.target.value) })} />
              <span className="text-xs text-muted-foreground">{after(s.afterMinutes)} after the lead came in</span>
            </div>
            <div className="space-y-1">
              {channel === "whatsapp"
                ? <Input placeholder="Approved template name" value={s.templateName ?? ""} onChange={(e) => setStep(i, { templateName: e.target.value })} data-testid={`input-followup-template-${i}`} />
                : <>
                  {channel === "email" && <Input placeholder="Subject" value={s.subject ?? ""} onChange={(e) => setStep(i, { subject: e.target.value })} />}
                  <Textarea rows={2} value={s.text} onChange={(e) => setStep(i, { text: e.target.value })} />
                </>}
            </div>
            <Button variant="ghost" size="sm" disabled={current.length <= 1} onClick={() => setSteps(current.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="outline" size="sm" disabled={current.length >= 8}
            onClick={() => setSteps([...current, { afterMinutes: (current.at(-1)?.afterMinutes ?? 0) + 1440, text: "", subject: "" }])}><Plus className="h-4 w-4 mr-1" />Add message</Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending} data-testid="button-create-followups">Create and switch on</Button>
        </div>
      </Card>
      <Card className="space-y-2 p-4">
        <h3 className="font-semibold">Sequences</h3>
        {!data?.data.sequences.length && <p className="text-sm text-muted-foreground">None yet.</p>}
        {data?.data.sequences.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 text-sm" data-testid={`followup-${a.id}`}>
            <Link href={`/app/automations/${a.id}`} className="text-primary underline">{a.name}</Link>
            <Badge variant={a.status === "active" ? "default" : "outline"}>{a.status}</Badge>
          </div>
        ))}
      </Card>
    </div>
  );
}
