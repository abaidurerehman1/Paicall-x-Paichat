/**
 * PLT-09: labels, icons, defaults and one-line summaries for the automation builder.
 * Server-side rules live in server/automations/definition.ts.
 */
import {
  Bell, CalendarCheck, CheckSquare, ClipboardList, Clock, FileText, GitBranch, Globe, Mail, MessageCircle, MessageSquare,
  ListChecks, Pencil, Phone, PhoneCall, ShieldCheck, Sparkles, UserCheck, UserPlus, Workflow, type LucideIcon,
} from "lucide-react";

export type StepType =
  | "send_email" | "send_sms" | "send_whatsapp" | "place_call" | "wait" | "condition" | "update_contact" | "update_lead"
  | "create_task" | "notify_staff" | "request_approval" | "webhook" | "create_tasks_from_template";

export type TriggerType = "lead_created" | "form_submitted" | "message_received" | "call_completed" | "booking" | "task_overdue" | "schedule" | "manual" | "lead_stage_changed";

export const STEPS: Record<StepType, { label: string; group: "Send" | "Flow" | "Update" | "Team"; icon: LucideIcon; defaults: Record<string, unknown>; handles?: string[] }> = {
  send_email: { label: "Send email", group: "Send", icon: Mail, defaults: { subject: "Hi {{contact.firstName}}", body: "" } },
  send_sms: { label: "Send SMS", group: "Send", icon: MessageSquare, defaults: { fromPhoneNumberId: "", body: "" } },
  send_whatsapp: { label: "Send WhatsApp", group: "Send", icon: MessageCircle, defaults: { templateName: "", language: "en_US" } },
  place_call: { label: "Place AI call", group: "Send", icon: PhoneCall, defaults: { campaignId: "" } },
  wait: { label: "Wait", group: "Flow", icon: Clock, defaults: { amount: 1, unit: "days" } },
  condition: { label: "If / else", group: "Flow", icon: GitBranch, defaults: { match: "all", rules: [{ field: "contact.email", op: "exists" }] }, handles: ["yes", "no"] },
  request_approval: { label: "Ask for approval", group: "Flow", icon: ShieldCheck, defaults: { title: "", waitHours: 48 }, handles: ["approved", "rejected"] },
  update_contact: { label: "Update contact", group: "Update", icon: Pencil, defaults: { addTags: [], removeTags: [] } },
  update_lead: { label: "Move CRM lead", group: "Update", icon: UserPlus, defaults: { stage: "" } },
  create_task: { label: "Create task", group: "Team", icon: CheckSquare, defaults: { title: "", dueInHours: 24, type: "follow_up", priority: "normal" } },
  create_tasks_from_template: { label: "Tasks from template", group: "Team", icon: ListChecks, defaults: { templateId: "", inDays: 0 } },
  notify_staff: { label: "Notify staff", group: "Team", icon: Bell, defaults: { title: "", message: "" } },
  webhook: { label: "Call webhook", group: "Team", icon: Globe, defaults: { url: "https://" } },
};

export const TRIGGERS: Record<TriggerType, { label: string; icon: LucideIcon; hint: string }> = {
  lead_created: { label: "Lead created", icon: UserPlus, hint: "A new lead arrives in the CRM (any source)." },
  form_submitted: { label: "Form submitted", icon: FileText, hint: "A form is filled in (on a call or the website)." },
  message_received: { label: "Message received", icon: MessageCircle, hint: "The contact writes on chat, WhatsApp, SMS or email." },
  call_completed: { label: "Call outcome", icon: Phone, hint: "A call ends, optionally with a given outcome (e.g. interested)." },
  booking: { label: "Booking event", icon: CalendarCheck, hint: "An appointment is booked, cancelled or completed." },
  task_overdue: { label: "Task overdue", icon: ClipboardList, hint: "A task about a contact (from Tasks, an automation or the AI) passes its due time." },
  schedule: { label: "Schedule", icon: Sparkles, hint: "Every day or week at a set time, for contacts with a tag." },
  manual: { label: "Manual", icon: UserCheck, hint: "You choose who to enroll (contacts, a tag, or everyone)." },
  lead_stage_changed: { label: "Lead moved to stage", icon: Workflow, hint: "A CRM lead moves into a stage (e.g. Quote sent), optionally in one pipeline." },
};

export const PLACEHOLDERS = ["{{contact.firstName}}", "{{contact.name}}", "{{contact.email}}", "{{contact.phone}}", "{{contact.company}}"];

export const CONDITION_FIELDS: Array<{ value: string; label: string }> = [
  { value: "contact.tags", label: "Contact tags" },
  { value: "contact.email", label: "Contact email" },
  { value: "contact.phone", label: "Contact phone" },
  { value: "contact.company", label: "Company" },
  { value: "lead.stage", label: "Lead stage" },
  { value: "trigger.outcome", label: "Call outcome (trigger)" },
  { value: "trigger.channel", label: "Message channel (trigger)" },
  { value: "trigger.text", label: "Message text (trigger)" },
];

export const OPS: Array<{ value: string; label: string; needsValue: boolean }> = [
  { value: "eq", label: "is", needsValue: true },
  { value: "neq", label: "is not", needsValue: true },
  { value: "contains", label: "contains", needsValue: true },
  { value: "not_contains", label: "does not contain", needsValue: true },
  { value: "exists", label: "is set", needsValue: false },
  { value: "not_exists", label: "is empty", needsValue: false },
  { value: "gt", label: "greater than", needsValue: true },
  { value: "lt", label: "less than", needsValue: true },
];

/** One line under the step title in the diagram. */
export function summarize(type: StepType, c: any): string {
  switch (type) {
    case "send_email": return c.subject || "No subject yet";
    case "send_sms": return c.body ? String(c.body).slice(0, 60) : "No text yet";
    case "send_whatsapp": return c.templateName ? `Template: ${c.templateName}` : "Choose a template";
    case "place_call": return c.campaignId ? "Uses a campaign's agent and number" : "Choose a campaign";
    case "wait": return `${c.amount ?? "?"} ${c.unit ?? ""}`;
    case "condition": return `${(c.rules ?? []).length} rule(s), ${c.match === "any" ? "any" : "all"} must match`;
    case "request_approval": return c.title || "Describe what needs approval";
    case "update_contact": return [c.addTags?.length ? `+${c.addTags.join(", +")}` : "", c.removeTags?.length ? `−${c.removeTags.join(", −")}` : ""].filter(Boolean).join(" ") || "Tags / fields";
    case "update_lead": return c.stage ? `Stage → ${c.stage}` : "Choose a stage";
    case "create_task": return c.title || "Task title";
    case "create_tasks_from_template": return c.templateId ? `Template's tasks, due in ${c.inDays ?? 0} day(s)` : "Choose a task template";
    case "notify_staff": return c.title || "Notification title";
    case "webhook": return c.url || "URL";
  }
}
