/**
 * IND-01: the onboarding wizard for a new business (started at sign-up; existing accounts can open it from Settings).
 *   1 profile    business name, country, currency, time zone, language (PLT-04 workspace)
 *   2 industry   real estate · holiday homes · clinics & appointments · construction & services · other
 *   3 goals      what they want first; with the industry this decides the modules switched on (only those, within
 *                the plan; anything can be changed later in Settings → Business)
 *   4 channels   what to connect (phone number, WhatsApp, email domain, calendar) with each one's status
 *   5 pack       install the industry's pack (AGT-08)
 *   6 test       chat with the first AI employee
 * Progress is saved on every step (workspaces.onboarding), so the wizard resumes where it was left.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { MODULE_IDS, type ModuleId } from "@shared/modules";
import { GOALS, modulesFor, PACK_FOR_INDUSTRY, WIZARD_INDUSTRIES, type Goal, type WizardIndustry } from "@shared/industry-packs";

export class OnboardingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const STEPS = ["profile", "industry", "goals", "channels", "pack", "test"] as const;

async function state(userId: string): Promise<Record<string, any> | null> {
  const { getOrCreateWorkspace } = await import("../services/workspace");
  const ws: any = await getOrCreateWorkspace(userId);
  return ws.onboarding ?? null;
}

async function save(userId: string, patch: Record<string, unknown>) {
  await utcQuery(pool, `UPDATE workspaces SET onboarding = coalesce(onboarding, '{}'::jsonb) || $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(patch)]);
}

export async function startOnboarding(userId: string) {
  const { getOrCreateWorkspace } = await import("../services/workspace");
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET onboarding = $2::jsonb WHERE user_id = $1 AND onboarding IS NULL`,
    [userId, JSON.stringify({ status: "pending", step: "profile", startedAt: new Date().toISOString() })]);
}

/** Which channels are connected (for the channels step and the finish screen). */
async function channels(userId: string) {
  const q = (sql: string) => utcQuery(pool, sql, [userId]).then((r) => Number(r.rows[0]?.n ?? 0)).catch(() => 0);
  const [phones, whatsapp, email, calendar] = await Promise.all([
    q(`SELECT (SELECT count(*) FROM phone_numbers WHERE user_id = $1) + (SELECT count(*) FROM plivo_phone_numbers WHERE user_id = $1) AS n`),
    q(`SELECT count(*) AS n FROM messaging_whatsapp_settings WHERE user_id = $1 AND is_active`),
    q(`SELECT count(*) AS n FROM email_sending_domains WHERE user_id = $1 AND status = 'verified'`),
    q(`SELECT count(*) AS n FROM integration_connections WHERE user_id = $1 AND provider IN ('google_calendar', 'microsoft_calendar') AND status <> 'disconnected'`),
  ]);
  return [
    { key: "phone", connected: phones > 0, link: "/app/phone-numbers" },
    { key: "whatsapp", connected: whatsapp > 0, link: "/app/messaging/whatsapp" },
    { key: "email", connected: email > 0, link: "/app/settings?tab=email-sending" },
    { key: "calendar", connected: calendar > 0, link: "/app/integrations" },
  ];
}

export async function getOnboarding(userId: string) {
  const s = await state(userId);
  const { getWorkspace } = await import("../services/workspace");
  const ws: any = await getWorkspace(userId);
  return {
    status: s?.status ?? "not_started", step: s?.step ?? "profile", industry: s?.industry ?? null, goals: s?.goals ?? [], packKey: s?.packKey ?? null,
    employeeId: s?.employeeId ?? null, startedAt: s?.startedAt ?? null, completedAt: s?.completedAt ?? null,
    workspace: ws, channels: await channels(userId),
  };
}

/** Saves one step and applies it. */
export async function saveStep(userId: string, step: unknown, data: any) {
  const { updateProfile, setModule, invalidateWorkspaceCache } = await import("../services/workspace");
  switch (step) {
    case "profile": {
      await updateProfile(userId, data ?? {});
      await save(userId, { step: "industry", status: "pending" });
      break;
    }
    case "industry": {
      if (!(WIZARD_INDUSTRIES as readonly string[]).includes(data?.industry)) throw new OnboardingError(400, "Choose an industry");
      await updateProfile(userId, { industry: data.industry });
      await save(userId, { step: "goals", industry: data.industry, packKey: PACK_FOR_INDUSTRY[data.industry as WizardIndustry] });
      break;
    }
    case "goals": {
      const s = await state(userId);
      const industry = (s?.industry ?? "other") as WizardIndustry;
      const goals = (Array.isArray(data?.goals) ? data.goals : []).filter((g: unknown) => (GOALS as readonly string[]).includes(String(g))) as Goal[];
      // Only the modules this business needs are switched on (each within the plan); the others are switched off.
      const wanted = new Set<ModuleId>(Array.isArray(data?.modules) ? data.modules.filter((m: unknown) => (MODULE_IDS as readonly string[]).includes(String(m))) : modulesFor(industry, goals));
      const notInPlan: string[] = [];
      for (const m of MODULE_IDS) {
        try { await setModule(userId, m, wanted.has(m)); } catch (e: any) { if (wanted.has(m)) notInPlan.push(m); }
      }
      invalidateWorkspaceCache(userId);
      await save(userId, { step: "channels", goals, modules: [...wanted], notInPlan });
      return { ...(await getOnboarding(userId)), notInPlan };
    }
    case "channels": await save(userId, { step: "pack" }); break;
    case "pack": {
      const s = await state(userId);
      const key = data?.packKey ?? s?.packKey ?? "generic";
      const { installPack } = await import("./packs");
      const r = await installPack(userId, key, { language: data?.language });
      await save(userId, { step: "test", packKey: key, employeeId: (r.created.employees as any[])[0]?.id ?? null });
      return { ...(await getOnboarding(userId)), install: r };
    }
    case "test": await save(userId, { step: "done" }); break;
    default: throw new OnboardingError(400, "Unknown step");
  }
  return getOnboarding(userId);
}

/** Finished (or skipped): the dashboard opens normally from now on. Records how long it took. */
export async function finish(userId: string, skipped = false) {
  const s = await state(userId);
  const started = s?.startedAt ? Date.parse(s.startedAt) : NaN;
  await save(userId, {
    status: skipped ? "skipped" : "done", completedAt: new Date().toISOString(),
    minutes: Number.isFinite(started) ? Math.round((Date.now() - started) / 6000) / 10 : null,
  });
  return getOnboarding(userId);
}

/** Step 6: a test chat with the installed AI employee (its own prompt and playbook, nothing is sent anywhere). */
export async function testChat(userId: string, employeeId: unknown, history: unknown) {
  if (typeof employeeId !== "string") throw new OnboardingError(400, "Choose the AI employee");
  const turns = (Array.isArray(history) ? history : []).filter((h: any) => (h?.role === "user" || h?.role === "assistant") && typeof h?.text === "string")
    .slice(-20).map((h: any) => ({ role: h.role as "user" | "assistant", text: String(h.text).slice(0, 2000) }));
  if (!turns.length || turns[turns.length - 1].role !== "user") throw new OnboardingError(400, "Write a message");
  const { getEmployee } = await import("../ai-employees/service");
  const emp: any = await getEmployee(userId, employeeId).catch(() => null);
  if (!emp) throw new OnboardingError(404, "AI employee not found");
  const { composePrompt, normalizeEmployee } = await import("@shared/ai-employees");
  const input = normalizeEmployee(emp);
  const { agentTurn } = await import("../agent-sandbox/service");
  const r = await agentTurn({ id: emp.id, name: input.name, engine: "onboarding-test", systemPrompt: composePrompt(input), firstMessage: null, tools: [], live: new Map(), notes: [] }, turns);
  return { reply: r.reply };
}
