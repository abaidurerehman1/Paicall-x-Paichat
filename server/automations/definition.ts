/**
 * PLT-09: what an automation is made of, and validation of everything a user can save.
 *
 * The graph uses the React Flow shape the builder edits directly: one "trigger" node, action
 * nodes with `data.config`, and edges. Branching nodes pick an outgoing edge by `sourceHandle`:
 *   condition         → "yes" | "no"
 *   request_approval  → "approved" | "rejected"
 * Every other node follows its single outgoing edge; no edge = the run is complete.
 */
import { z } from "zod";
import { ASSIGNEE_TYPES, TASK_PRIORITIES, TASK_TYPES } from "@shared/tasks";

export const TRIGGER_TYPES = [
  "lead_created", "form_submitted", "message_received", "call_completed", "booking", "task_overdue", "schedule", "manual",
  "lead_stage_changed",
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const NODE_TYPES = [
  "send_email", "send_sms", "send_whatsapp", "place_call", "wait", "condition", "update_contact", "update_lead",
  "create_task", "notify_staff", "request_approval", "webhook", "create_tasks_from_template",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Steps that contact the person: they respect allowed hours, consent and the channel's opt-out. */
export const OUTREACH_NODES: Partial<Record<NodeType, "email" | "sms" | "whatsapp" | "call">> = {
  send_email: "email", send_sms: "sms", send_whatsapp: "whatsapp", place_call: "call",
};

export const BRANCH_HANDLES: Partial<Record<NodeType, readonly string[]>> = {
  condition: ["yes", "no"],
  request_approval: ["approved", "rejected"],
};

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24h)");
const tag = z.string().trim().min(1).max(50);
const shortText = (max: number) => z.string().trim().min(1).max(max);

export const triggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("lead_created"), config: z.object({ source: z.string().max(50).optional() }).default({}) }),
  z.object({ type: z.literal("form_submitted"), config: z.object({ formId: z.string().max(100).optional() }).default({}) }),
  z.object({ type: z.literal("message_received"), config: z.object({ channel: z.enum(["web_chat", "whatsapp", "sms", "email", "messenger", "instagram"]).optional() }).default({}) }),
  z.object({ type: z.literal("call_completed"), config: z.object({ outcome: z.string().max(50).optional(), status: z.string().max(30).optional() }).default({}) }),
  z.object({ type: z.literal("booking"), config: z.object({ event: z.string().max(30).optional() }).default({}) }),
  z.object({ type: z.literal("task_overdue"), config: z.object({}).default({}) }),
  z.object({
    type: z.literal("schedule"),
    config: z.object({
      frequency: z.enum(["daily", "weekly"]),
      time: hhmm,
      weekday: z.number().int().min(0).max(6).optional(), // weekly: 0 = Sunday
      tag: tag.optional(), // who to enroll; empty = every contact
    }),
  }),
  z.object({ type: z.literal("manual"), config: z.object({}).default({}) }),
  // IND-05: a CRM lead moves into a stage (its key, e.g. "quote_sent"), optionally only in one pipeline.
  z.object({
    type: z.literal("lead_stage_changed"),
    config: z.object({ stage: shortText(100), pipelineId: z.string().regex(/^[0-9a-f-]{36}$/i).optional().or(z.literal("")) }),
  }),
]);
export type Trigger = z.infer<typeof triggerSchema>;

const conditionRule = z.object({
  field: shortText(100),
  op: z.enum(["eq", "neq", "contains", "not_contains", "exists", "not_exists", "gt", "lt"]),
  value: z.union([z.string().max(500), z.number()]).optional(),
});
export type ConditionRule = z.infer<typeof conditionRule>;

/** CMP-02: marketing (default) honours unsubscribes and consent; transactional only STOP / bounces / complaints. */
const messageCategory = z.enum(["marketing", "transactional"]).optional();

export const nodeConfigSchemas: Record<NodeType, z.ZodTypeAny> = {
  // CMP-08: with a design, the design is the email (body = its plain-text version, optional).
  send_email: z.object({
    subject: shortText(200), body: z.string().max(10_000).default(""), category: messageCategory,
    designId: z.string().regex(/^[0-9a-f-]{36}$/i).optional().or(z.literal("")),
  }).refine((c) => c.body.trim() || c.designId, "Write the email or choose a design"),
  send_sms: z.object({ fromPhoneNumberId: shortText(100), body: shortText(1_600), category: messageCategory }),
  // CMP-04: the template's {{1}}, {{2}}… body variables, each may use {{contact.firstName}}-style tokens.
  send_whatsapp: z.object({ templateName: shortText(512), language: z.string().max(20).optional(), bodyParams: z.array(z.string().max(500)).max(10).optional(), category: messageCategory }),
  place_call: z.object({ campaignId: shortText(100) }),
  wait: z.object({ amount: z.number().int().min(1).max(525_600), unit: z.enum(["minutes", "hours", "days"]) })
    .refine((w) => toMinutes(w.amount, w.unit) <= 525_600, "Waits can be at most 365 days"),
  condition: z.object({ match: z.enum(["all", "any"]).default("all"), rules: z.array(conditionRule).min(1).max(10) }),
  update_contact: z.object({
    addTags: z.array(tag).max(20).optional(),
    removeTags: z.array(tag).max(20).optional(),
    fields: z.record(z.string().max(500)).optional(),
  }).refine((c) => c.addTags?.length || c.removeTags?.length || Object.keys(c.fields ?? {}).length, "Choose something to update"),
  update_lead: z.object({ stage: shortText(100), lostReason: shortText(100).optional() }),
  // OPS-01: a task in the task engine, linked to the run's contact (a sales follow-up by default).
  create_task: z.object({
    title: shortText(300),
    dueInHours: z.number().min(0).max(8_760).optional(),
    type: z.enum(TASK_TYPES).default("follow_up"),
    priority: z.enum(TASK_PRIORITIES).default("normal"),
    description: z.string().max(5_000).optional(),
    assignee: z.object({ type: z.enum(ASSIGNEE_TYPES), id: z.string().min(1).max(64) }).nullable().optional(),
  }),
  notify_staff: z.object({ title: shortText(200), message: shortText(2_000) }),
  request_approval: z.object({
    title: shortText(300),
    reason: z.string().max(2_000).optional(),
    waitHours: z.number().min(1).max(720).default(48),
  }),
  webhook: z.object({ url: z.string().url().max(2_000), secret: z.string().max(200).optional() }),
  // IND-05: the tasks of an OPS-06 template for the run's contact (field staff assigned by the template's rule), due
  // `inDays` days from today at the template's time.
  create_tasks_from_template: z.object({ templateId: z.string().regex(/^[0-9a-f-]{36}$/i, "Choose a task template"), inDays: z.number().int().min(0).max(365).default(0) }),
};

export const settingsSchema = z.object({
  quietHours: z.object({
    enabled: z.boolean().default(true),
    start: hhmm.default("09:00"), // allowed from
    end: hhmm.default("20:00"), // allowed until
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([0, 1, 2, 3, 4, 5, 6]),
  }).default({}),
  // CMP-04: "customer" = the contact's lead reached a won stage (Lead intake → funnel settings); IND-05: "lost" = a lost stage.
  exitOn: z.array(z.enum(["replied", "unsubscribed", "booked", "customer", "lost"])).default(["replied", "unsubscribed", "booked", "customer"]),
  maxSteps: z.number().int().min(1).max(500).default(50),
  reenroll: z.enum(["never", "after_finish"]).default("never"),
}).default({});
export type Settings = z.infer<typeof settingsSchema>;

export interface GraphNode { id: string; type: string; position?: { x: number; y: number }; data?: { config?: Record<string, unknown>; label?: string } }
export interface GraphEdge { id: string; source: string; target: string; sourceHandle?: string | null }
export interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }

export function toMinutes(amount: number, unit: "minutes" | "hours" | "days") {
  return unit === "days" ? amount * 1440 : unit === "hours" ? amount * 60 : amount;
}

export class DefinitionError extends Error {
  constructor(message: string, public nodeId?: string) {
    super(message);
  }
}

const MAX_NODES = 100;

/** Structural + per-node checks. Returns the graph with each node's config parsed (defaults applied). */
export function validateGraph(input: unknown): Graph {
  const shape = z.object({
    nodes: z.array(z.object({
      id: z.string().min(1).max(100),
      type: z.string(),
      position: z.object({ x: z.number(), y: z.number() }).optional(),
      data: z.object({ config: z.record(z.unknown()).optional(), label: z.string().max(200).optional() }).passthrough().optional(),
    })).max(MAX_NODES + 1),
    edges: z.array(z.object({
      id: z.string().min(1).max(200), source: z.string(), target: z.string(), sourceHandle: z.string().nullable().optional(),
    })).max(MAX_NODES * 3),
  }).safeParse(input);
  if (!shape.success) throw new DefinitionError("The automation diagram is not valid");
  const graph = shape.data as Graph;

  const ids = new Set<string>();
  for (const n of graph.nodes) {
    if (ids.has(n.id)) throw new DefinitionError("Two steps have the same id", n.id);
    ids.add(n.id);
  }
  const triggers = graph.nodes.filter((n) => n.type === "trigger");
  if (triggers.length !== 1) throw new DefinitionError("An automation needs exactly one trigger");

  for (const n of graph.nodes) {
    if (n.type === "trigger") continue;
    if (!(NODE_TYPES as readonly string[]).includes(n.type)) throw new DefinitionError(`Unknown step type ${n.type}`, n.id);
    const parsed = nodeConfigSchemas[n.type as NodeType].safeParse(n.data?.config ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new DefinitionError(`${n.data?.label || n.type}: ${issue.path.length ? `${issue.path.join(".")} – ` : ""}${issue.message}`, n.id);
    }
    n.data = { ...(n.data ?? {}), config: parsed.data };
  }

  const handlesSeen = new Set<string>();
  for (const e of graph.edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) throw new DefinitionError("A connection points to a missing step");
    if (e.target === triggers[0].id) throw new DefinitionError("Nothing can connect into the trigger");
    const source = graph.nodes.find((n) => n.id === e.source)!;
    const handles = BRANCH_HANDLES[source.type as NodeType];
    const handle = handles ? e.sourceHandle ?? "" : "out";
    if (handles && !handles.includes(handle)) throw new DefinitionError(`Connect "${source.data?.label || source.type}" from one of: ${handles.join(", ")}`, source.id);
    const key = `${e.source}:${handle}`;
    if (handlesSeen.has(key)) throw new DefinitionError(`"${source.data?.label || source.type}" has two connections from the same output`, source.id);
    handlesSeen.add(key);
  }
  if (graph.nodes.length === 1) throw new DefinitionError("Add at least one step after the trigger");
  if (!graph.edges.some((e) => e.source === triggers[0].id)) throw new DefinitionError("Connect the trigger to the first step");
  return graph;
}

export function triggerNode(graph: Graph) {
  return graph.nodes.find((n) => n.type === "trigger")!;
}

/** The next step after `nodeId`, following `handle` for branching steps. */
export function nextNodeId(graph: Graph, nodeId: string, handle?: string): string | null {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const branching = BRANCH_HANDLES[node.type as NodeType];
  const edge = graph.edges.find((e) => e.source === nodeId && (!branching || e.sourceHandle === handle));
  return edge?.target ?? null;
}
