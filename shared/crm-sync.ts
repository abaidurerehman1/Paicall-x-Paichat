/**
 * INB-11: two-way sync with an external CRM (HubSpot first) — the settings (field mapping, conflict rule, what is
 * logged) and the pure rules the sync follows. Unit-tested in server/tests/crm-sync.test.ts; the sync itself is
 * server/crm-sync/service.ts.
 */

/** Lead fields that can be mapped; "custom:<key>" maps a custom field. */
export const LOCAL_CRM_FIELDS = ["firstName", "lastName", "email", "phone", "company", "stage", "sourceLabel", "language", "country", "product"] as const;
export type LocalCrmField = (typeof LOCAL_CRM_FIELDS)[number] | `custom:${string}`;

export const LOCAL_CRM_FIELD_LABEL: Record<(typeof LOCAL_CRM_FIELDS)[number], string> = {
  firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone", company: "Company", stage: "Stage",
  sourceLabel: "Lead source", language: "Language", country: "Country", product: "Product",
};

export type SyncDirection = "both" | "push" | "pull";
export interface FieldMapping { local: LocalCrmField; remote: string; direction: SyncDirection }

/** When both sides changed since the last sync. */
export const CONFLICT_RULES = ["newest", "local", "remote"] as const;
export type ConflictRule = (typeof CONFLICT_RULES)[number];
export const CONFLICT_RULE_LABEL: Record<ConflictRule, string> = {
  newest: "The most recent change wins",
  local: "This app wins",
  remote: "The CRM wins",
};

export interface CrmSyncSettings {
  enabled: boolean;
  /** Leads go to the CRM as contacts (and changes keep flowing). */
  pushLeads: boolean;
  /** Contacts created / changed in the CRM come back as leads. */
  pullContacts: boolean;
  mapping: FieldMapping[];
  conflictRule: ConflictRule;
  /** Each finished call (outcome, summary, duration, link to the recording) as a call on the contact. */
  logCalls: boolean;
  /** Messages (WhatsApp, SMS, email, chat…) as notes on the contact, one per conversation and sync. */
  logMessages: boolean;
  /** Leads with a deal value also get a deal in the CRM (pushed only). */
  pushDeals: boolean;
  dealPipeline: string;
  dealStage: string;
}

export const DEFAULT_MAPPING: FieldMapping[] = [
  { local: "firstName", remote: "firstname", direction: "both" },
  { local: "lastName", remote: "lastname", direction: "both" },
  { local: "email", remote: "email", direction: "both" },
  { local: "phone", remote: "phone", direction: "both" },
  { local: "company", remote: "company", direction: "both" },
];

export const DEFAULT_CRM_SYNC_SETTINGS: CrmSyncSettings = {
  enabled: true,
  pushLeads: true,
  pullContacts: true,
  mapping: DEFAULT_MAPPING,
  conflictRule: "newest",
  logCalls: true,
  logMessages: true,
  pushDeals: false,
  // HubSpot's built-in sales pipeline and its first stage.
  dealPipeline: "default",
  dealStage: "appointmentscheduled",
};

export class CrmSyncInputError extends Error {}

const LOCAL = new Set<string>(LOCAL_CRM_FIELDS);
const isLocalField = (x: unknown): x is LocalCrmField =>
  typeof x === "string" && (LOCAL.has(x) || /^custom:[A-Za-z0-9_.-]{1,60}$/.test(x));
const REMOTE_NAME = /^[a-z0-9_]{1,100}$/;

export function normalizeCrmSyncSettings(raw: unknown, base: CrmSyncSettings = DEFAULT_CRM_SYNC_SETTINGS): CrmSyncSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  let mapping = base.mapping;
  if (r.mapping !== undefined) {
    if (!Array.isArray(r.mapping) || r.mapping.length > 60) throw new CrmSyncInputError("Field mapping: a list (at most 60)");
    mapping = r.mapping.map((m: any, i: number) => {
      if (!isLocalField(m?.local)) throw new CrmSyncInputError(`Mapping row ${i + 1}: unknown field`);
      const remote = String(m?.remote ?? "").trim().toLowerCase();
      if (!REMOTE_NAME.test(remote)) throw new CrmSyncInputError(`Mapping row ${i + 1}: the CRM property's internal name (letters, digits, _)`);
      const direction: SyncDirection = m?.direction === "push" || m?.direction === "pull" ? m.direction : "both";
      return { local: m.local, remote, direction };
    });
    const locals = mapping.map((m) => m.local);
    const remotes = mapping.map((m) => m.remote);
    if (new Set(locals).size !== locals.length) throw new CrmSyncInputError("Each field can be mapped once");
    if (new Set(remotes).size !== remotes.length) throw new CrmSyncInputError("Each CRM property can be mapped once");
    if (!mapping.some((m) => m.local === "email") && !mapping.some((m) => m.local === "phone")) {
      throw new CrmSyncInputError("Map email or phone: contacts are matched by them");
    }
  }
  const conflictRule = r.conflictRule === undefined ? base.conflictRule : r.conflictRule;
  if (!(CONFLICT_RULES as readonly string[]).includes(conflictRule)) throw new CrmSyncInputError("Unknown conflict rule");
  const text = (v: unknown, d: string, what: string) => {
    if (v === undefined) return d;
    const s = String(v ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(s)) throw new CrmSyncInputError(`${what}: the CRM's internal id`);
    return s;
  };
  return {
    enabled: bool(r.enabled, base.enabled),
    pushLeads: bool(r.pushLeads, base.pushLeads),
    pullContacts: bool(r.pullContacts, base.pullContacts),
    mapping,
    conflictRule,
    logCalls: bool(r.logCalls, base.logCalls),
    logMessages: bool(r.logMessages, base.logMessages),
    pushDeals: bool(r.pushDeals, base.pushDeals),
    dealPipeline: text(r.dealPipeline, base.dealPipeline, "Deal pipeline"),
    dealStage: text(r.dealStage, base.dealStage, "Deal stage"),
  };
}

// ── Mapping ──────────────────────────────────────────────────────────────────────────

export interface LocalLead {
  firstName: string | null; lastName: string | null; email: string | null; phone: string | null; company: string | null;
  stage: string | null; sourceLabel: string | null; language: string | null; country: string | null; product: string | null;
  customFields: Record<string, unknown> | null;
}

const clean = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(typeof v === "object" ? JSON.stringify(v) : v).trim();
  return s ? s.slice(0, 1000) : null;
};

export function localValue(lead: LocalLead, field: LocalCrmField): string | null {
  if (field.startsWith("custom:")) return clean(lead.customFields?.[field.slice(7)]);
  return clean((lead as any)[field]);
}

/** The CRM properties this lead sends (push / both rows; empty values are left out so the CRM keeps its own). */
export function toRemote(lead: LocalLead, mapping: FieldMapping[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of mapping) {
    if (m.direction === "pull") continue;
    const v = localValue(lead, m.local);
    if (v !== null) out[m.remote] = v;
  }
  return out;
}

/** The lead fields a CRM contact brings (pull / both rows). Custom fields come back as { custom: {...} }. */
export function fromRemote(props: Record<string, unknown>, mapping: FieldMapping[]): { fields: Partial<Record<(typeof LOCAL_CRM_FIELDS)[number], string | null>>; custom: Record<string, string | null> } {
  const fields: Partial<Record<(typeof LOCAL_CRM_FIELDS)[number], string | null>> = {};
  const custom: Record<string, string | null> = {};
  for (const m of mapping) {
    if (m.direction === "push" || !(m.remote in props)) continue;
    const v = clean(props[m.remote]);
    if (m.local.startsWith("custom:")) custom[m.local.slice(7)] = v;
    else fields[m.local as (typeof LOCAL_CRM_FIELDS)[number]] = v;
  }
  return { fields, custom };
}

/** A stable fingerprint of mapped values, to skip sending what the other side already has. */
export function valuesHash(values: Record<string, string | null | undefined>): string {
  const keys = Object.keys(values).filter((k) => values[k] !== null && values[k] !== undefined && values[k] !== "").sort();
  const s = keys.map((k) => `${k}=${String(values[k]).trim().toLowerCase()}`).join("\u0001");
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}:${keys.length}`;
}

/**
 * Both sides changed since the last sync: which one wins. Only one side changed: that side.
 * Returns "local" (keep ours, push it) or "remote" (take the CRM's).
 */
export function resolveConflict(rule: ConflictRule, localChangedAt: Date, remoteChangedAt: Date, lastSyncedAt: Date | null): "local" | "remote" {
  const localChanged = !lastSyncedAt || localChangedAt.getTime() > lastSyncedAt.getTime();
  const remoteChanged = !lastSyncedAt || remoteChangedAt.getTime() > lastSyncedAt.getTime();
  if (remoteChanged && !localChanged) return "remote";
  if (localChanged && !remoteChanged) return "local";
  if (rule === "local") return "local";
  if (rule === "remote") return "remote";
  return remoteChangedAt.getTime() >= localChangedAt.getTime() ? "remote" : "local";
}

// ── Activities ───────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
export const durationText = (seconds: number | null | undefined) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return s >= 60 ? `${Math.floor(s / 60)}m ${pad(s % 60)}s` : `${s}s`;
};

/** A finished call as a CRM call activity. */
export function callActivity(c: {
  direction: string; status: string | null; outcome: string | null; summary: string | null; durationSeconds: number | null;
  agentName: string | null; link: string | null;
}) {
  const title = `${c.direction === "inbound" ? "Inbound" : "Outbound"} AI call${c.outcome ? ` · ${c.outcome.replace(/_/g, " ")}` : ""}`;
  const lines = [
    c.summary ? `Summary: ${c.summary}` : null,
    c.outcome ? `Outcome: ${c.outcome.replace(/_/g, " ")}` : null,
    c.status ? `Status: ${c.status}` : null,
    c.durationSeconds ? `Duration: ${durationText(c.durationSeconds)}` : null,
    c.agentName ? `Agent: ${c.agentName}` : null,
    c.link ? `Recording and transcript: ${c.link}` : null,
  ].filter(Boolean);
  return { title: title.slice(0, 250), body: lines.join("\n").slice(0, 60_000) };
}

const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "Email", web_chat: "Website chat", messenger: "Messenger", instagram: "Instagram" };

/** New messages of one conversation as one CRM note. */
export function messagesNote(channel: string, link: string | null, messages: Array<{ direction: string; senderType: string | null; body: string; at: Date }>) {
  const who = (m: { direction: string; senderType: string | null }) =>
    m.direction === "inbound" ? "Contact" : m.senderType === "staff" ? "Team" : m.senderType === "ai" ? "AI" : "Us";
  const lines = messages.map((m) => `[${m.at.toISOString().slice(0, 16).replace("T", " ")} UTC] ${who(m)}: ${m.body.replace(/\s+/g, " ").trim().slice(0, 1000)}`);
  const head = `${CHANNEL[channel] ?? channel} conversation (${messages.length} message${messages.length === 1 ? "" : "s"})`;
  return [head, ...lines, link ? `Open: ${link}` : ""].filter(Boolean).join("\n").slice(0, 60_000);
}
