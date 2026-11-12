/**
 * PLT-09: settings forms for the selected trigger or step in the automation builder.
 * Pickers load the account's campaigns, numbers, forms and WhatsApp templates; when a list
 * cannot be loaded the field falls back to typing the value.
 */
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CONDITION_FIELDS, OPS, PLACEHOLDERS, STEPS, TRIGGERS, type StepType, type TriggerType } from "./catalog";
import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_TYPES, TASK_TYPE_LABEL } from "@shared/tasks";

type Opt = { value: string; label: string };
const list = (raw: any): any[] => (Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : []);

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A select over loaded options, or a text box when there is nothing to pick from. */
function Picker({ value, options, onChange, placeholder, testId }: { value: string; options: Opt[]; onChange: (v: string) => void; placeholder: string; testId?: string }) {
  if (!options.length) return <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} />;
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger data-testid={testId}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function TagList({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs">
            {t}<button type="button" onClick={() => onChange(value.filter((x) => x !== t))} aria-label={`Remove ${t}`}><X className="h-3 w-3" /></button>
          </span>
        ))}
      </div>
      <Input
        placeholder={placeholder}
        onKeyDown={(e) => {
          const v = e.currentTarget.value.trim();
          if ((e.key === "Enter" || e.key === ",") && v) {
            e.preventDefault();
            if (!value.includes(v)) onChange([...value, v]);
            e.currentTarget.value = "";
          }
        }}
        data-testid="input-tag"
      />
    </div>
  );
}

const Placeholders = () => <p className="text-xs text-muted-foreground">You can use {PLACEHOLDERS.join(" ")}</p>;

// ── Trigger ──────────────────────────────────────────────────────────────────────────

export function TriggerConfigForm({ value, onChange }: { value: { type: TriggerType; config: any }; onChange: (v: { type: TriggerType; config: any }) => void }) {
  const { data: forms } = useQuery<any>({ queryKey: ["/api/flow-automation/forms"], enabled: value.type === "form_submitted" });
  const { data: pipelines } = useQuery<{ data: Array<{ id: string; name: string; stages: Array<{ id: string; name: string; key: string }> }> }>({ queryKey: ["/api/crm/pipelines"], enabled: value.type === "lead_stage_changed" });
  const set = (patch: Record<string, unknown>) => onChange({ ...value, config: { ...value.config, ...patch } });
  const c = value.config ?? {};
  return (
    <div className="space-y-4" data-testid="trigger-form">
      <h3 className="font-medium">Trigger</h3>
      <Field label="Start when" hint={TRIGGERS[value.type]?.hint}>
        <Select value={value.type} onValueChange={(t) => onChange({ type: t as TriggerType, config: t === "schedule" ? { frequency: "daily", time: "09:00" } : {} })}>
          <SelectTrigger data-testid="select-trigger-type"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(TRIGGERS) as TriggerType[]).map((t) => <SelectItem key={t} value={t}>{TRIGGERS[t].label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {value.type === "lead_created" && (
        <Field label="Only from source (optional)" hint="e.g. manual, campaign, incoming_call. Empty = every new lead.">
          <Input value={c.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined })} />
        </Field>
      )}
      {value.type === "form_submitted" && (
        <Field label="Form (optional)">
          <Picker value={c.formId ?? ""} onChange={(v) => set({ formId: v || undefined })} placeholder="Any form"
            options={list(forms).map((f) => ({ value: String(f.id), label: String(f.name ?? f.id) }))} />
        </Field>
      )}
      {value.type === "message_received" && (
        <Field label="Channel">
          <Select value={c.channel ?? "any"} onValueChange={(v) => set({ channel: v === "any" ? undefined : v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {[["any", "Any channel"], ["whatsapp", "WhatsApp"], ["web_chat", "Website chat"], ["sms", "SMS"], ["email", "Email"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      )}
      {value.type === "call_completed" && (
        <Field label="Outcome (optional)" hint="The call's classification, e.g. interested, not_interested, callback. Empty = every finished call.">
          <Input value={c.outcome ?? ""} onChange={(e) => set({ outcome: e.target.value || undefined })} data-testid="input-trigger-outcome" />
        </Field>
      )}
      {value.type === "booking" && (
        <Field label="Event">
          <Select value={c.event ?? "created"} onValueChange={(v) => set({ event: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{[["created", "Booked"], ["cancelled", "Cancelled"], ["completed", "Completed"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      )}
      {value.type === "lead_stage_changed" && (
        <Field label="Stage" hint="Starts when a lead moves into this stage. Its stage key is shown in brackets.">
          <Select value={c.stage ? `${c.pipelineId ?? ""}|${c.stage}` : ""} onValueChange={(v) => { const [pipelineId, stage] = v.split("|"); set({ stage, pipelineId: pipelineId || undefined }); }}>
            <SelectTrigger data-testid="select-trigger-stage"><SelectValue placeholder="Choose a stage" /></SelectTrigger>
            <SelectContent>
              {(pipelines?.data ?? []).flatMap((p) => p.stages.map((s) => <SelectItem key={s.id} value={`${p.id}|${s.key}`}>{p.name}: {s.name} ({s.key})</SelectItem>))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {value.type === "schedule" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Every">
              <Select value={c.frequency ?? "daily"} onValueChange={(v) => set({ frequency: v, ...(v === "weekly" ? { weekday: c.weekday ?? 1 } : {}) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="daily">Day</SelectItem><SelectItem value="weekly">Week</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="At"><Input type="time" value={c.time ?? "09:00"} onChange={(e) => set({ time: e.target.value })} /></Field>
          </div>
          {c.frequency === "weekly" && (
            <Field label="On">
              <Select value={String(c.weekday ?? 1)} onValueChange={(v) => set({ weekday: Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d, i) => <SelectItem key={d} value={String(i)}>{d}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Contacts with tag" hint="Empty = every contact. Uses your business time zone.">
            <Input value={c.tag ?? ""} onChange={(e) => set({ tag: e.target.value || undefined })} />
          </Field>
        </>
      )}
    </div>
  );
}

// ── Steps ────────────────────────────────────────────────────────────────────────────

export function StepConfigForm({ type, label, config, onChange }: {
  type: StepType; label: string; config: Record<string, any>; onChange: (config: Record<string, any>, label?: string) => void;
}) {
  const set = (patch: Record<string, unknown>) => onChange({ ...config, ...patch });
  const { data: campaigns } = useQuery<any>({ queryKey: ["/api/campaigns"], enabled: type === "place_call" });
  const { data: numbers } = useQuery<any>({ queryKey: ["/api/phone-numbers"], enabled: type === "send_sms" });
  const { data: templates } = useQuery<any>({ queryKey: ["/api/messaging/meta-whatsapp/templates"], enabled: type === "send_whatsapp", retry: false });
  const { data: designs } = useQuery<{ data: { designs: Array<{ id: string; name: string }> } }>({ queryKey: ["/api/email-designs"], enabled: type === "send_email", retry: false });
  const { data: assignees } = useQuery<{ data: Array<{ type: string; id: string; name: string }> }>({ queryKey: ["/api/tasks/assignees"], enabled: type === "create_task", retry: false });
  const { data: taskTemplates } = useQuery<{ data: Array<{ id: string; name: string }> }>({ queryKey: ["/api/tasks/templates"], enabled: type === "create_tasks_from_template", retry: false });

  return (
    <div className="space-y-4" data-testid={`step-form-${type}`}>
      <Field label="Step name"><Input value={label} onChange={(e) => onChange(config, e.target.value)} placeholder={STEPS[type].label} /></Field>

      {type === "send_email" && (
        <>
          <Field label="Subject"><Input value={config.subject ?? ""} onChange={(e) => set({ subject: e.target.value })} data-testid="input-email-subject" /></Field>
          <Field label="Design (CMP-08)">
            <Picker value={config.designId || "none"} onChange={(v) => set({ designId: v === "none" ? "" : v })} placeholder="Plain email"
              options={[{ value: "none", label: "Plain email (message below)" }, ...(designs?.data.designs ?? []).map((d) => ({ value: d.id, label: d.name }))]} />
          </Field>
          {!config.designId && <Field label="Message"><Textarea rows={6} value={config.body ?? ""} onChange={(e) => set({ body: e.target.value })} data-testid="input-email-body" /></Field>}
          <Placeholders />
        </>
      )}
      {type === "send_sms" && (
        <>
          <Field label="Send from">
            <Picker value={config.fromPhoneNumberId ?? ""} onChange={(v) => set({ fromPhoneNumberId: v })} placeholder="Choose a number"
              options={list(numbers).map((n) => ({ value: String(n.id), label: String(n.phoneNumber ?? n.phone_number ?? n.id) }))} />
          </Field>
          <Field label="Message" hint="Up to 1600 characters."><Textarea rows={4} value={config.body ?? ""} onChange={(e) => set({ body: e.target.value })} /></Field>
          <Placeholders />
        </>
      )}
      {type === "send_whatsapp" && (
        <>
          <Field label="Approved template" hint="WhatsApp only allows templates when you message someone first (Settings → Messaging).">
            <Picker value={config.templateName ?? ""} onChange={(v) => {
              const t = list(templates).find((x) => x.name === v);
              set({ templateName: v, ...(t?.language ? { language: t.language } : {}) });
            }} placeholder="Template name" options={list(templates).map((t) => ({ value: String(t.name), label: `${t.name}${t.language ? ` (${t.language})` : ""}` }))} />
          </Field>
          <Field label="Template variables" hint="One per line, for {{1}}, {{2}}… of the template. Placeholders like {{contact.firstName|there}} work.">
            <Textarea rows={3} value={(config.bodyParams ?? []).join("\n")} onChange={(e) => set({ bodyParams: e.target.value ? e.target.value.split("\n") : undefined })} data-testid="input-whatsapp-params" />
          </Field>
        </>
      )}
      {(type === "send_email" || type === "send_sms" || type === "send_whatsapp") && (
        <Field label="Message type" hint="Marketing messages respect unsubscribes, opt-outs and consent, and carry an unsubscribe link (email) or STOP line (SMS). Transactional is only for messages the person needs, such as a booking confirmation.">
          <Select value={config.category ?? "marketing"} onValueChange={(v) => set({ category: v })}>
            <SelectTrigger data-testid="select-message-category"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="marketing">Marketing</SelectItem>
              <SelectItem value="transactional">Transactional</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      )}
      {type === "place_call" && (
        <Field label="Call with campaign" hint="The call uses this campaign's agent and phone number.">
          <Picker value={config.campaignId ?? ""} onChange={(v) => set({ campaignId: v })} placeholder="Choose a campaign"
            options={list(campaigns).map((c) => ({ value: String(c.id), label: String(c.name ?? c.id) }))} testId="select-call-campaign" />
        </Field>
      )}
      {type === "wait" && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Wait"><Input type="number" min={1} value={config.amount ?? 1} onChange={(e) => set({ amount: Math.max(1, Number(e.target.value) || 1) })} data-testid="input-wait-amount" /></Field>
          <Field label="Unit">
            <Select value={config.unit ?? "days"} onValueChange={(v) => set({ unit: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["minutes", "hours", "days"].map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        </div>
      )}
      {type === "condition" && <ConditionForm config={config} onChange={(c) => onChange(c)} />}
      {type === "request_approval" && (
        <>
          <Field label="What needs approval"><Input value={config.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Offer a 10% discount to {{contact.firstName}}?" /></Field>
          <Field label="Details (optional)"><Textarea rows={3} value={config.reason ?? ""} onChange={(e) => set({ reason: e.target.value })} /></Field>
          <Field label="Wait for an answer (hours)" hint="No answer in time = the 'rejected' path. Your approval rules (Approvals page) also apply.">
            <Input type="number" min={1} max={720} value={config.waitHours ?? 48} onChange={(e) => set({ waitHours: Number(e.target.value) || 48 })} />
          </Field>
        </>
      )}
      {type === "update_contact" && (
        <>
          <Field label="Add tags" hint="Press Enter after each tag."><TagList value={config.addTags ?? []} onChange={(v) => set({ addTags: v })} placeholder="e.g. hot-lead" /></Field>
          <Field label="Remove tags"><TagList value={config.removeTags ?? []} onChange={(v) => set({ removeTags: v })} placeholder="e.g. cold" /></Field>
        </>
      )}
      {type === "update_lead" && <Field label="Move the CRM lead to stage"><Input value={config.stage ?? ""} onChange={(e) => set({ stage: e.target.value })} placeholder="e.g. Qualified" /></Field>}
      {type === "create_task" && (
        <>
          <Field label="Task" hint="Added to Tasks and to the contact's page.">
            <Input value={config.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Call {{contact.firstName}} back" data-testid="input-task-step-title" />
          </Field>
          <Field label="Type">
            <Select value={config.type ?? "follow_up"} onValueChange={(v) => set({ type: v })}>
              <SelectTrigger data-testid="select-task-step-type"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{TASK_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={config.priority ?? "normal"} onValueChange={(v) => set({ priority: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{TASK_PRIORITY_LABEL[p]}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Assign to">
            <Select value={config.assignee ? `${config.assignee.type}:${config.assignee.id}` : "none"}
              onValueChange={(v) => { const [t, id] = v.split(":"); set({ assignee: v === "none" ? null : { type: t, id } }); }}>
              <SelectTrigger data-testid="select-task-step-assignee"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nobody (assign later)</SelectItem>
                {(assignees?.data ?? []).map((a) => <SelectItem key={`${a.type}:${a.id}`} value={`${a.type}:${a.id}`}>{a.name}{a.type === "user" ? " (owner)" : a.type === "staff" ? " (field staff)" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Due in (hours)" hint="Overdue tasks can start a 'Task overdue' automation.">
            <Input type="number" min={0} value={config.dueInHours ?? 24} onChange={(e) => set({ dueInHours: Number(e.target.value) })} />
          </Field>
          <Field label="Details (optional)"><Textarea rows={2} value={config.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined })} /></Field>
          <Placeholders />
        </>
      )}
      {type === "create_tasks_from_template" && (
        <>
          <Field label="Task template" hint="Its tasks are created for the contact and assigned by the template's rule (e.g. the best field staff), who get them on WhatsApp / SMS.">
            <Select value={config.templateId ?? ""} onValueChange={(v) => set({ templateId: v })}>
              <SelectTrigger data-testid="select-step-template"><SelectValue placeholder="Choose a template" /></SelectTrigger>
              <SelectContent>{(taskTemplates?.data ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Due in (days from today)" hint="At the template's time of day.">
            <Input type="number" min={0} max={365} value={config.inDays ?? 0} onChange={(e) => set({ inDays: Number(e.target.value) })} />
          </Field>
        </>
      )}
      {type === "notify_staff" && (
        <>
          <Field label="Title"><Input value={config.title ?? ""} onChange={(e) => set({ title: e.target.value })} data-testid="input-notify-title" /></Field>
          <Field label="Message"><Textarea rows={3} value={config.message ?? ""} onChange={(e) => set({ message: e.target.value })} data-testid="input-notify-message" /></Field>
          <Placeholders />
        </>
      )}
      {type === "webhook" && (
        <>
          <Field label="URL" hint="We POST the contact, the trigger and this run as JSON."><Input value={config.url ?? ""} onChange={(e) => set({ url: e.target.value })} /></Field>
          <Field label="Signing secret (optional)" hint="Adds an X-Signature: sha256=… header."><Input value={config.secret ?? ""} onChange={(e) => set({ secret: e.target.value || undefined })} /></Field>
        </>
      )}
    </div>
  );
}

function ConditionForm({ config, onChange }: { config: Record<string, any>; onChange: (c: Record<string, any>) => void }) {
  const rules: Array<{ field: string; op: string; value?: string }> = config.rules ?? [];
  const setRule = (i: number, patch: Record<string, unknown>) => onChange({ ...config, rules: rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="space-y-3">
      <Field label="Go to 'yes' when">
        <Select value={config.match ?? "all"} onValueChange={(v) => onChange({ ...config, match: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">all rules match</SelectItem><SelectItem value="any">any rule matches</SelectItem></SelectContent>
        </Select>
      </Field>
      {rules.map((r, i) => {
        const op = OPS.find((o) => o.value === r.op);
        return (
          <div key={i} className="space-y-2 rounded-md border border-border p-2">
            <div className="flex gap-2">
              <Select value={CONDITION_FIELDS.some((f) => f.value === r.field) ? r.field : "custom"} onValueChange={(v) => setRule(i, { field: v === "custom" ? "contact.customFields." : v })}>
                <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CONDITION_FIELDS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                  <SelectItem value="custom">Custom field…</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="ghost" size="icon" onClick={() => onChange({ ...config, rules: rules.filter((_, j) => j !== i) })} disabled={rules.length === 1} aria-label="Remove rule"><X className="h-4 w-4" /></Button>
            </div>
            {!CONDITION_FIELDS.some((f) => f.value === r.field) && (
              <Input value={r.field} onChange={(e) => setRule(i, { field: e.target.value })} placeholder="contact.customFields.budget" />
            )}
            <div className="flex gap-2">
              <Select value={r.op} onValueChange={(v) => setRule(i, { op: v })}>
                <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
                <SelectContent>{OPS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
              {op?.needsValue && <Input value={r.value ?? ""} onChange={(e) => setRule(i, { value: e.target.value })} placeholder="value" />}
            </div>
          </div>
        );
      })}
      <p className="text-xs text-muted-foreground">On an earlier message of this automation: field <code>engagement.&lt;step id&gt;.opened</code> (or clicked, replied, delivered, read, bounced), "is" <code>true</code>.</p>
      {rules.length < 10 && (
        <Button variant="outline" size="sm" onClick={() => onChange({ ...config, rules: [...rules, { field: "contact.tags", op: "contains", value: "" }] })}>
          <Plus className="mr-1 h-4 w-4" />Add rule
        </Button>
      )}
    </div>
  );
}
