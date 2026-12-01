/**
 * AGT-02: the playbook form inside the AI employee editor — objective, opening line, questions (stored on the lead),
 * objections with approved answers, do / don't, closing, escalation rules — and "Generate from my website / document".
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  ANSWER_TYPE_LABEL, ANSWER_TYPES, answerKey, ESCALATION_ACTION_LABEL, ESCALATION_ACTIONS, ESCALATION_TRIGGER_LABEL, ESCALATION_TRIGGERS,
  type AnswerType, type EscalationAction, type EscalationTrigger, type Playbook,
} from "@shared/playbook";

const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <div className="space-y-2">
    <div><div className="font-medium">{title}</div>{hint && <div className="text-xs text-muted-foreground">{hint}</div>}</div>
    {children}
  </div>
);

function Lines({ values, onChange, placeholder, testId }: { values: string[]; onChange: (v: string[]) => void; placeholder: string; testId: string }) {
  return (
    <div className="space-y-1" data-testid={testId}>
      {values.map((v, i) => (
        <div key={i} className="flex gap-2">
          <Input value={v} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} placeholder={placeholder} />
          <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => onChange(values.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => onChange([...values, ""])}><Plus className="mr-1 h-4 w-4" />Add</Button>
    </div>
  );
}

export function PlaybookEditor({ value, onChange }: { value: Playbook; onChange: (p: Playbook) => void }) {
  const { toast } = useToast();
  const p = value;
  const set = (patch: Partial<Playbook>) => onChange({ ...p, ...patch });
  const [source, setSource] = useState<{ url: string; knowledgeId: string; goal: string }>({ url: "", knowledgeId: "", goal: "" });
  const { data: kb } = useQuery<{ data: Array<{ id: string; name: string }> }>({ queryKey: ["/api/knowledge-library"] });
  const generate = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/ai-employees/playbook/generate", {
      ...(source.knowledgeId ? { knowledgeId: source.knowledgeId } : { url: source.url }), goal: source.goal || undefined,
    })).json(),
    onSuccess: (r: { data: Playbook }) => { onChange(r.data); toast({ title: "Draft playbook ready", description: "Check it, change what you like, then save." }); },
    onError: (e) => toast({ title: "No draft", description: errText(e), variant: "destructive" }),
  });

  return (
    <div className="space-y-5 rounded-md border p-3" data-testid="playbook-editor">
      <div className="space-y-2 rounded-md bg-muted/40 p-2">
        <div className="inline-flex items-center gap-1 text-sm font-medium"><Sparkles className="h-4 w-4" />Generate from my website or brochure</div>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input value={source.url} onChange={(e) => setSource({ ...source, url: e.target.value, knowledgeId: "" })} placeholder="https://yourcompany.com" data-testid="input-playbook-url" />
          <Select value={source.knowledgeId || "none"} onValueChange={(v) => setSource({ ...source, knowledgeId: v === "none" ? "" : v, url: v === "none" ? source.url : "" })}>
            <SelectTrigger><SelectValue placeholder="…or a library document" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">…or a library document</SelectItem>
              {(kb?.data ?? []).map((k) => <SelectItem key={k.id} value={k.id}>{k.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" onClick={() => generate.mutate()} disabled={generate.isPending || (!source.url.trim() && !source.knowledgeId)} data-testid="button-generate-playbook">
            {generate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}Draft
          </Button>
        </div>
        <Input value={source.goal} onChange={(e) => setSource({ ...source, goal: e.target.value })} placeholder="Goal (optional), e.g. book property viewings" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Section title="Objective"><Textarea rows={2} value={p.objective ?? ""} onChange={(e) => set({ objective: e.target.value || null })} placeholder="Book a viewing with qualified buyers" data-testid="input-playbook-objective" /></Section>
        <Section title="Opening line" hint="Also the phone's first sentence when none is set."><Textarea rows={2} value={p.openingLine ?? ""} onChange={(e) => set({ openingLine: e.target.value || null })} placeholder="Hi, it's Sara from Palm Homes…" /></Section>
      </div>

      <Section title="Questions" hint="Asked in this order; each answer is saved on the lead under its field name.">
        <div className="space-y-2" data-testid="playbook-questions">
          {p.questions.map((q, i) => (
            <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[2fr_1fr_1fr_auto_auto] sm:items-center">
              <Input value={q.question} placeholder="What is your budget?" data-testid={`playbook-q-${i}`}
                onChange={(e) => set({ questions: p.questions.map((x, j) => (j === i ? { ...x, question: e.target.value, key: x.key && x.key !== answerKey(x.question) ? x.key : answerKey(e.target.value) } : x)) })} />
              <Input value={q.key} placeholder="field" onChange={(e) => set({ questions: p.questions.map((x, j) => (j === i ? { ...x, key: e.target.value.toLowerCase() } : x)) })} />
              <Select value={q.type} onValueChange={(v) => set({ questions: p.questions.map((x, j) => (j === i ? { ...x, type: v as AnswerType, options: v === "choice" ? (x.options.length ? x.options : ["", ""]) : [] } : x)) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{ANSWER_TYPES.map((t) => <SelectItem key={t} value={t}>{ANSWER_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
              </Select>
              <label className="flex items-center gap-1 text-xs"><Checkbox checked={q.required} onCheckedChange={(v) => set({ questions: p.questions.map((x, j) => (j === i ? { ...x, required: Boolean(v) } : x)) })} />Required</label>
              <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => set({ questions: p.questions.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
              {q.type === "choice" && (
                <Input className="sm:col-span-5" value={q.options.join(", ")} placeholder="Options, separated by commas"
                  onChange={(e) => set({ questions: p.questions.map((x, j) => (j === i ? { ...x, options: e.target.value.split(",").map((o) => o.trim()) } : x)) })} />
              )}
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => set({ questions: [...p.questions, { key: "", question: "", required: true, type: "text", options: [] }] })} data-testid="button-add-question"><Plus className="mr-1 h-4 w-4" />Question</Button>
        </div>
      </Section>

      <Section title="Objections" hint="When the customer says this, the agent answers with your approved response.">
        <div className="space-y-2" data-testid="playbook-objections">
          {p.objections.map((o, i) => (
            <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_2fr_auto]">
              <Input value={o.objection} placeholder="It's too expensive" onChange={(e) => set({ objections: p.objections.map((x, j) => (j === i ? { ...x, objection: e.target.value } : x)) })} data-testid={`playbook-objection-${i}`} />
              <Textarea rows={2} value={o.response} placeholder="Approved response" onChange={(e) => set({ objections: p.objections.map((x, j) => (j === i ? { ...x, response: e.target.value } : x)) })} data-testid={`playbook-response-${i}`} />
              <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => set({ objections: p.objections.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => set({ objections: [...p.objections, { objection: "", response: "" }] })} data-testid="button-add-objection"><Plus className="mr-1 h-4 w-4" />Objection</Button>
        </div>
      </Section>

      <div className="grid gap-3 sm:grid-cols-2">
        <Section title="Always"><Lines values={p.dos} onChange={(v) => set({ dos: v })} placeholder="Confirm the date back" testId="playbook-dos" /></Section>
        <Section title="Never"><Lines values={p.donts} onChange={(v) => set({ donts: v })} placeholder="Promise discounts" testId="playbook-donts" /></Section>
      </div>
      <Section title="Closing / call to action"><Textarea rows={2} value={p.closing ?? ""} onChange={(e) => set({ closing: e.target.value || null })} placeholder="Offer Tuesday or Thursday for a viewing" /></Section>

      <Section title="Escalation rules" hint="Transfer works on calls with a transfer number, and hands chats to your team.">
        {p.escalations.some((e) => e.action === "transfer") && (
          <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="escalation-transfer-note">
            A rule transfers calls: enter the number under Channels → Phone → "Transfer calls to" (only needed while the phone is on).
          </p>
        )}
        <div className="space-y-2" data-testid="playbook-escalations">
          {p.escalations.map((e, i) => (
            <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1.2fr_1fr_1.2fr_auto] sm:items-center">
              <Select value={e.trigger} onValueChange={(v) => set({ escalations: p.escalations.map((x, j) => (j === i ? { ...x, trigger: v as EscalationTrigger, value: null } : x)) })}>
                <SelectTrigger data-testid={`escalation-trigger-${i}`}><SelectValue /></SelectTrigger>
                <SelectContent>{ESCALATION_TRIGGERS.map((t) => <SelectItem key={t} value={t}>{ESCALATION_TRIGGER_LABEL[t]}</SelectItem>)}</SelectContent>
              </Select>
              {e.trigger === "keyword" || e.trigger === "high_value" ? (
                <Input value={e.value ?? ""} placeholder={e.trigger === "keyword" ? "lawyer, complaint" : "5000000"} onChange={(ev) => set({ escalations: p.escalations.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)) })} data-testid={`escalation-value-${i}`} />
              ) : <span />}
              <Select value={e.action} onValueChange={(v) => set({ escalations: p.escalations.map((x, j) => (j === i ? { ...x, action: v as EscalationAction } : x)) })}>
                <SelectTrigger data-testid={`escalation-action-${i}`}><SelectValue /></SelectTrigger>
                <SelectContent>{ESCALATION_ACTIONS.map((a) => <SelectItem key={a} value={a}>{ESCALATION_ACTION_LABEL[a]}</SelectItem>)}</SelectContent>
              </Select>
              <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => set({ escalations: p.escalations.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => set({ escalations: [...p.escalations, { trigger: "asks_for_human", value: null, action: "notify", note: null }] })} data-testid="button-add-escalation"><Plus className="mr-1 h-4 w-4" />Rule</Button>
        </div>
      </Section>
    </div>
  );
}
