/**
 * INB-06: lead qualification — the account's own criteria (question, answer type, weight, what counts as a good
 * answer, what disqualifies), answers stored on the lead, and the score / status computed by these rules (never by
 * the AI's opinion: the AI only reads answers out of conversations). Pure; unit-tested in server/tests/inbound.test.ts.
 */
import { parseAmount } from "./inbound";

export const CRITERION_TYPES = ["text", "number", "choice", "yes_no"] as const;
export type CriterionType = (typeof CRITERION_TYPES)[number];

export interface Criterion {
  key: string;
  label: string;
  /** How the AI asks it (WhatsApp / chat) and what it listens for. */
  question: string;
  type: CriterionType;
  options?: string[];
  /** Points a good answer is worth (0–100; the score is the share of all points). */
  weight: number;
  /** A good answer: number in [min, max]; choice in options; yes_no = yes. Text: any answer. */
  good?: { min?: number | null; max?: number | null; options?: string[]; yes?: boolean };
  /** Disqualifies the lead: number below / above; one of options; yes_no = no. */
  disqualify?: { below?: number | null; above?: number | null; options?: string[]; no?: boolean };
}

export interface QualificationSettings {
  enabled: boolean;
  criteria: Criterion[];
  /** Score (0–100) from which a lead is qualified. */
  qualifiedAt: number;
  /** The WhatsApp / chat AI asks the open questions. */
  askInConversations: boolean;
}

export const DEFAULT_QUALIFICATION_SETTINGS: QualificationSettings = { enabled: false, criteria: [], qualifiedAt: 70, askInConversations: true };

export type AnswerValue = string | number | boolean;
export interface Answer { value: AnswerValue; source: "form" | "ai" | "manual"; evidence?: string | null; at: string }

export type QualificationStatus = "qualified" | "nurture" | "disqualified" | "pending";

export class QualificationInputError extends Error {}

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : NaN);

export function normalizeQualificationSettings(raw: unknown, base: QualificationSettings = DEFAULT_QUALIFICATION_SETTINGS): QualificationSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: QualificationSettings = JSON.parse(JSON.stringify(base));
  if (r.enabled !== undefined) out.enabled = r.enabled === true;
  if (r.askInConversations !== undefined) out.askInConversations = r.askInConversations === true;
  if (r.qualifiedAt !== undefined) {
    const q = Number(r.qualifiedAt);
    if (!Number.isInteger(q) || q < 1 || q > 100) throw new QualificationInputError("Qualified from must be 1–100");
    out.qualifiedAt = q;
  }
  if (r.criteria !== undefined) {
    if (!Array.isArray(r.criteria) || r.criteria.length > 20) throw new QualificationInputError("Up to 20 criteria");
    const keys = new Set<string>();
    out.criteria = r.criteria.map((c: any, i: number): Criterion => {
      const where = `Criterion ${i + 1}`;
      const key = String(c?.key ?? "").trim();
      if (!KEY.test(key)) throw new QualificationInputError(`${where}: the field name uses lowercase letters, digits and _ (e.g. budget)`);
      if (keys.has(key)) throw new QualificationInputError(`${where}: "${key}" is used twice`);
      keys.add(key);
      const label = String(c?.label ?? "").trim().slice(0, 100);
      const question = String(c?.question ?? "").trim().slice(0, 300);
      if (!label || !question) throw new QualificationInputError(`${where}: a label and a question are needed`);
      if (!(CRITERION_TYPES as readonly string[]).includes(c?.type)) throw new QualificationInputError(`${where}: type is ${CRITERION_TYPES.join(", ")}`);
      const weight = Number(c?.weight ?? 0);
      if (!Number.isFinite(weight) || weight < 0 || weight > 100) throw new QualificationInputError(`${where}: weight 0–100`);
      const options = Array.isArray(c?.options) ? c.options.map((o: unknown) => String(o).trim()).filter(Boolean).slice(0, 30) : undefined;
      if (c.type === "choice" && !options?.length) throw new QualificationInputError(`${where}: list the choices`);
      const g = c?.good ?? {}, d = c?.disqualify ?? {};
      for (const v of [g.min, g.max, d.below, d.above]) if (Number.isNaN(num(v))) throw new QualificationInputError(`${where}: limits must be numbers`);
      return {
        key, label, question, type: c.type, ...(options ? { options } : {}), weight,
        good: { min: num(g.min), max: num(g.max), ...(Array.isArray(g.options) ? { options: g.options.map(String) } : {}), ...(g.yes !== undefined ? { yes: g.yes === true } : {}) },
        disqualify: { below: num(d.below), above: num(d.above), ...(Array.isArray(d.options) ? { options: d.options.map(String) } : {}), ...(d.no !== undefined ? { no: d.no === true } : {}) },
      };
    });
  }
  return out;
}

const lower = (s: string) => s.trim().toLowerCase();

/** A raw answer (form field, AI, staff) as the criterion's type; null when it doesn't fit. */
export function parseAnswer(c: Criterion, raw: unknown): AnswerValue | null {
  if (raw === null || raw === undefined) return null;
  const s = typeof raw === "string" ? raw.trim() : raw;
  if (s === "") return null;
  switch (c.type) {
    case "number": return typeof s === "number" ? s : parseAmount(String(s));
    case "yes_no": {
      if (typeof s === "boolean") return s;
      const t = lower(String(s));
      if (/^(yes|y|yeah|yep|true|sure|definitely|of course|1)\b/.test(t)) return true;
      if (/^(no|n|nope|false|not|0)\b/.test(t)) return false;
      return null;
    }
    case "choice": {
      const t = lower(String(s));
      return c.options?.find((o) => lower(o) === t) ?? c.options?.find((o) => t.includes(lower(o))) ?? null;
    }
    default: return String(s).slice(0, 500);
  }
}

function isGood(c: Criterion, v: AnswerValue) {
  const g = c.good ?? {};
  switch (c.type) {
    case "number": return typeof v === "number" && (g.min == null || v >= g.min) && (g.max == null || v <= g.max);
    case "yes_no": return v === (g.yes ?? true);
    case "choice": return !g.options?.length || g.options.some((o) => lower(o) === lower(String(v)));
    default: return String(v).trim().length > 0;
  }
}

function disqualifies(c: Criterion, v: AnswerValue): string | null {
  const d = c.disqualify ?? {};
  if (c.type === "number" && typeof v === "number") {
    if (d.below != null && v < d.below) return `${c.label} below ${d.below}`;
    if (d.above != null && v > d.above) return `${c.label} above ${d.above}`;
  }
  if (c.type === "yes_no" && d.no && v === false) return `${c.label}: no`;
  if (c.type === "choice" && d.options?.some((o) => lower(o) === lower(String(v)))) return `${c.label}: ${v}`;
  return null;
}

/** Score (share of the points of good answers) and status, by the rules. */
export function scoreQualification(s: Pick<QualificationSettings, "criteria" | "qualifiedAt">, answers: Record<string, Answer | undefined>) {
  const total = s.criteria.reduce((a, c) => a + c.weight, 0);
  let points = 0, answered = 0;
  const reasons: string[] = [];
  let disqualifiedBy: string | null = null;
  for (const c of s.criteria) {
    const a = answers[c.key];
    if (!a || a.value === null || a.value === undefined || a.value === "") continue;
    answered++;
    const dq = disqualifies(c, a.value);
    if (dq && !disqualifiedBy) disqualifiedBy = dq;
    if (isGood(c, a.value)) { points += c.weight; reasons.push(`${c.label} ✓`); } else reasons.push(`${c.label} ✗`);
  }
  const score = total ? Math.round((points / total) * 100) : 0;
  const status: QualificationStatus = disqualifiedBy ? "disqualified"
    : answered && score >= s.qualifiedAt ? "qualified"
    : answered >= s.criteria.length && s.criteria.length ? "nurture"
    : "pending";
  return { score, status, answered, total: s.criteria.length, reasons, disqualifiedBy };
}

/** The criteria not answered yet (what the conversation AI should ask next). */
export function openQuestions(s: QualificationSettings, answers: Record<string, Answer | undefined>) {
  return s.criteria.filter((c) => answers[c.key] == null);
}
