/**
 * CMP-03 / CMP-04: a messaging campaign as built in the campaign builder — audience, objective and offer, a sequence
 * of steps (email, SMS, WhatsApp template, AI call, wait, condition, task), the send window and stop rules — and its
 * translation into an automation graph (PLT-09), which runs it. Pure; unit-tested in server/tests/cmp03-04-06-07.test.ts.
 */

export const STEP_TYPES = ["email", "sms", "whatsapp", "call", "wait", "condition", "task"] as const;
export type StepType = (typeof STEP_TYPES)[number];
export const MESSAGE_STEPS: StepType[] = ["email", "sms", "whatsapp"];

/** Facts a condition step can check about an earlier message of the sequence (CMP-04). */
export const ENGAGEMENT_EVENTS = ["opened", "clicked", "replied", "delivered"] as const;
export type EngagementEvent = (typeof ENGAGEMENT_EVENTS)[number];

export const STOP_RULES = ["replied", "unsubscribed", "booked", "customer"] as const;
export type StopRule = (typeof STOP_RULES)[number];

export interface CampaignStep {
  key: string;
  type: StepType;
  // email
  subject?: string;
  body?: string;
  /** CMP-08: a saved email design (the body is then optional). */
  designId?: string;
  // whatsapp
  templateName?: string;
  language?: string;
  bodyParams?: string[];
  // call
  campaignId?: string;
  // wait
  days?: number;
  hours?: number;
  // condition: continue only when the earlier step `stepKey` was `event` (or wasn't, with `negate`)
  stepKey?: string;
  event?: EngagementEvent;
  negate?: boolean;
  // task
  title?: string;
  dueInHours?: number;
}

export interface CampaignSettings {
  sendWindow: { start: string; end: string; businessDaysOnly: boolean };
  stopOn: StopRule[];
  fromPhoneNumberId: string | null;
}

export interface CampaignInput {
  name: string;
  objective: string | null;
  offer: string | null;
  audience: { include: string[]; exclude: string[] };
  steps: CampaignStep[];
  settings: CampaignSettings;
}

export const DEFAULT_SETTINGS: CampaignSettings = {
  sendWindow: { start: "09:00", end: "18:00", businessDaysOnly: true },
  stopOn: ["replied", "unsubscribed", "booked", "customer"],
  fromPhoneNumberId: null,
};

export const MAX_STEPS = 12;

/** Only these can be deleted: a campaign that may still send is cancelled first. */
export const canDeleteCampaign = (status: string) => ["draft", "cancelled", "completed"].includes(status);

/** Tokens a message can use; {{contact.firstName|there}} gives a fallback. */
export const TOKENS = [
  { token: "contact.firstName", label: "First name" },
  { token: "contact.lastName", label: "Last name" },
  { token: "contact.name", label: "Full name" },
  { token: "contact.company", label: "Company" },
  { token: "contact.email", label: "Email" },
  { token: "contact.phone", label: "Phone" },
  { token: "contact.customFields.<field>", label: "Any custom field" },
  { token: "lead.customFields.<field>", label: "A lead custom field (IND-02)" },
  { token: "lead.stage", label: "Lead stage" },
];

export class CampaignInputError extends Error {}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID = /^[0-9a-f-]{36}$/i;
const str = (v: unknown, max: number) => (v === undefined || v === null ? "" : String(v)).trim().slice(0, max);

export function normalizeCampaign(raw: any, base?: CampaignInput): CampaignInput {
  const r = raw && typeof raw === "object" ? raw : {};
  const b = base ?? { name: "", objective: null, offer: null, audience: { include: [], exclude: [] }, steps: [], settings: DEFAULT_SETTINGS };
  const name = r.name === undefined ? b.name : str(r.name, 120);
  if (!name) throw new CampaignInputError("Give the campaign a name");
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string" && ID.test(x)))] as string[] : []);
  const audience = r.audience === undefined ? b.audience : { include: ids(r.audience?.include), exclude: ids(r.audience?.exclude) };
  if (audience.include.some((x) => audience.exclude.includes(x))) throw new CampaignInputError("A list can't be both included and left out");
  const steps = r.steps === undefined ? b.steps : normalizeSteps(r.steps);
  const s = r.settings ?? {};
  const w = s.sendWindow ?? {};
  const settings: CampaignSettings = r.settings === undefined ? b.settings : {
    sendWindow: {
      start: HHMM.test(w.start) ? w.start : b.settings.sendWindow.start,
      end: HHMM.test(w.end) ? w.end : b.settings.sendWindow.end,
      businessDaysOnly: typeof w.businessDaysOnly === "boolean" ? w.businessDaysOnly : b.settings.sendWindow.businessDaysOnly,
    },
    stopOn: Array.isArray(s.stopOn) ? (s.stopOn as string[]).filter((x): x is StopRule => (STOP_RULES as readonly string[]).includes(x)) : b.settings.stopOn,
    fromPhoneNumberId: s.fromPhoneNumberId === undefined ? b.settings.fromPhoneNumberId : (s.fromPhoneNumberId ? str(s.fromPhoneNumberId, 64) : null),
  };
  if (settings.sendWindow.start === settings.sendWindow.end) throw new CampaignInputError("The send window needs a start and an end");
  return {
    name,
    objective: r.objective === undefined ? b.objective : str(r.objective, 2000) || null,
    offer: r.offer === undefined ? b.offer : str(r.offer, 2000) || null,
    audience, steps, settings,
  };
}

export function normalizeSteps(raw: unknown): CampaignStep[] {
  if (!Array.isArray(raw)) throw new CampaignInputError("Steps: a list");
  if (raw.length > MAX_STEPS) throw new CampaignInputError(`At most ${MAX_STEPS} steps`);
  const seen = new Set<string>();
  const out: CampaignStep[] = [];
  raw.forEach((x: any, i) => {
    const type = x?.type as StepType;
    if (!(STEP_TYPES as readonly string[]).includes(type)) throw new CampaignInputError(`Step ${i + 1}: unknown type`);
    const key = /^[a-z0-9_-]{1,20}$/i.test(String(x?.key ?? "")) && !seen.has(x.key) ? String(x.key) : `s${i + 1}`;
    seen.add(key);
    const s: CampaignStep = { key, type };
    if (type === "email") {
      s.subject = str(x.subject, 200); s.body = str(x.body, 10_000);
      if (typeof x.designId === "string" && ID.test(x.designId)) s.designId = x.designId;
    }
    if (type === "sms") s.body = str(x.body, 1_600);
    if (type === "whatsapp") {
      s.templateName = str(x.templateName, 512);
      s.language = str(x.language, 20) || "en_US";
      s.bodyParams = Array.isArray(x.bodyParams) ? x.bodyParams.slice(0, 10).map((p: unknown) => str(p, 500)) : [];
    }
    if (type === "call") s.campaignId = str(x.campaignId, 64);
    if (type === "wait") {
      const days = Number(x.days ?? 0), hours = Number(x.hours ?? 0);
      if (!Number.isInteger(days) || !Number.isInteger(hours) || days < 0 || hours < 0 || days > 90 || hours > 23 || days * 24 + hours < 1) {
        throw new CampaignInputError(`Step ${i + 1}: wait 1 hour to 90 days`);
      }
      s.days = days; s.hours = hours;
    }
    if (type === "condition") {
      const target = out.find((p) => p.key === x.stepKey);
      if (!target || !MESSAGE_STEPS.includes(target.type)) throw new CampaignInputError(`Step ${i + 1}: the condition must check an earlier message step`);
      if (!(ENGAGEMENT_EVENTS as readonly string[]).includes(x.event)) throw new CampaignInputError(`Step ${i + 1}: check opened, clicked, replied or delivered`);
      if (x.event === "opened" && target.type !== "email") throw new CampaignInputError(`Step ${i + 1}: only emails can be checked for opens (use delivered / replied)`);
      if (x.event === "clicked" && target.type !== "email") throw new CampaignInputError(`Step ${i + 1}: only emails can be checked for clicks`);
      s.stepKey = target.key; s.event = x.event; s.negate = x.negate === true;
    }
    if (type === "task") { s.title = str(x.title, 300); s.dueInHours = Math.max(0, Math.min(720, Number(x.dueInHours) || 24)); }
    out.push(s);
  });
  return out;
}

export const CONDITION_LABEL = (s: CampaignStep, steps: CampaignStep[]) => {
  const n = steps.findIndex((x) => x.key === s.stepKey) + 1;
  return `Continue only if step ${n} was ${s.negate ? "not " : ""}${s.event}`;
};

// ── Into an automation ───────────────────────────────────────────────────────────────

interface Node { id: string; type: string; position: { x: number; y: number }; data: { label: string; config: Record<string, unknown> } }
interface Edge { id: string; source: string; target: string; sourceHandle?: string }

function nodeFor(s: CampaignStep, steps: CampaignStep[], settings: CampaignSettings): { type: string; label: string; config: Record<string, unknown> } {
  const n = steps.indexOf(s) + 1;
  switch (s.type) {
    case "email": return { type: "send_email", label: `${n}. Email`, config: { subject: s.subject, body: s.body, category: "marketing", ...(s.designId ? { designId: s.designId } : {}) } };
    case "sms": return { type: "send_sms", label: `${n}. SMS`, config: { fromPhoneNumberId: settings.fromPhoneNumberId ?? "", body: s.body, category: "marketing" } };
    case "whatsapp": return { type: "send_whatsapp", label: `${n}. WhatsApp`, config: { templateName: s.templateName, language: s.language, bodyParams: s.bodyParams ?? [], category: "marketing" } };
    case "call": return { type: "place_call", label: `${n}. AI call`, config: { campaignId: s.campaignId } };
    case "wait": {
      const minutes = (s.days ?? 0) * 1440 + (s.hours ?? 0) * 60;
      return { type: "wait", label: `${n}. Wait`, config: minutes % 1440 === 0 ? { amount: minutes / 1440, unit: "days" } : { amount: minutes / 60, unit: "hours" } };
    }
    case "condition": return {
      type: "condition", label: `${n}. ${CONDITION_LABEL(s, steps)}`,
      config: { match: "all", rules: [{ field: `engagement.${s.stepKey}.${s.event}`, op: s.negate ? "neq" : "eq", value: "true" }] },
    };
    case "task": return { type: "create_task", label: `${n}. Task`, config: { title: s.title, dueInHours: s.dueInHours ?? 24, type: "follow_up", priority: "normal" } };
  }
}

/**
 * The automation that runs the campaign: a manual trigger (the campaign enrolls its audience at launch), then the
 * steps in order. A condition continues on "yes"; on "no" the person's sequence ends.
 */
export function compileCampaign(c: Pick<CampaignInput, "steps" | "settings">) {
  const nodes: Node[] = [{ id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: { label: "Campaign launch", config: {} } }];
  const edges: Edge[] = [];
  let prev = "trigger";
  let prevHandle: string | undefined;
  c.steps.forEach((s, i) => {
    const n = nodeFor(s, c.steps, c.settings);
    nodes.push({ id: s.key, type: n.type, position: { x: 0, y: (i + 1) * 140 }, data: { label: n.label, config: n.config } });
    edges.push({ id: `e-${prev}-${s.key}`, source: prev, target: s.key, ...(prevHandle ? { sourceHandle: prevHandle } : {}) });
    prev = s.key;
    prevHandle = s.type === "condition" ? "yes" : undefined;
  });
  const days = c.settings.sendWindow.businessDaysOnly ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  return {
    trigger: { type: "manual", config: {} },
    graph: { nodes, edges },
    settings: {
      quietHours: { enabled: true, start: c.settings.sendWindow.start, end: c.settings.sendWindow.end, days },
      exitOn: c.settings.stopOn,
      maxSteps: 50,
      reenroll: "never",
    },
  };
}

/** {{tokens}} in a text that a message can't fill (typos like {{contact.firstname}}). */
export function unknownTokens(text: string): string[] {
  const known = new Set(TOKENS.map((t) => t.token).filter((t) => !t.includes("<")));
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*(?:\|[^{}]*)?\}\}/g)) {
    const t = m[1];
    if (!known.has(t) && !/^(contact|lead)\.customFields\.[\w-]+$/.test(t) && !/^lead\.\w+$/.test(t)) out.add(t);
  }
  return [...out];
}

// ── Brand voice ──────────────────────────────────────────────────────────────────────

export interface BrandVoice { tone: string; audience: string; dos: string[]; donts: string[]; signature: string; example: string }
export const DEFAULT_BRAND_VOICE: BrandVoice = { tone: "Friendly and professional", audience: "", dos: [], donts: [], signature: "", example: "" };

export function normalizeBrandVoice(raw: any): BrandVoice {
  const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? "").split("\n")).map((x) => str(x, 200)).filter(Boolean).slice(0, 10);
  return {
    tone: str(raw?.tone, 200) || DEFAULT_BRAND_VOICE.tone,
    audience: str(raw?.audience, 500),
    dos: list(raw?.dos),
    donts: list(raw?.donts),
    signature: str(raw?.signature, 500),
    example: str(raw?.example, 2000),
  };
}
