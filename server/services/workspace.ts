/**
 * PLT-04: business profile and module switches (one workspace per account owner).
 *
 * - Profile: legal name, industry, country, currency, tax (FIN-01), default language. The timezone is the
 *   account's existing users.timezone, so profile, calling and new modules share one value.
 * - Modules: shared/modules.ts. A module is on unless the plan lacks it, the owner switched it
 *   off, or an admin forced it off (resolveModuleStates).
 * - New modules (finance, tasks, scheduling…) read currency / timezone with
 *   getWorkspaceSettings(userId), never from their own settings.
 */
import { pool } from "../db";
import { getUserPlanCapabilities } from "./membership-service";
import {
  CURRENCIES, INDUSTRIES, isModuleId, LANGUAGES, MODULE_BY_ID, MODULES, resolveModuleStates,
  type ModuleId, type ModuleState,
} from "@shared/modules";

export class WorkspaceError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const CACHE_MS = 30_000;
const stateCache = new Map<string, { at: number; states: Record<ModuleId, ModuleState>; planName: string }>();

export function invalidateWorkspaceCache(userId?: string) {
  if (userId) stateCache.delete(userId);
  else stateCache.clear();
}

async function platformDefaults() {
  const { rows } = await pool.query(
    `SELECT key, value FROM global_settings WHERE key IN ('currency_default', 'system_timezone')`,
  );
  const get = (k: string) => {
    const v = rows.find((r) => r.key === k)?.value;
    return typeof v === "string" ? v : v == null ? null : String(v);
  };
  const currency = get("currency_default");
  return {
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : "USD",
    timezone: get("system_timezone") || "UTC",
  };
}

/** The account's workspace row, created with defaults the first time it is needed. */
export async function getOrCreateWorkspace(userId: string) {
  const existing = await pool.query(`SELECT * FROM workspaces WHERE user_id = $1`, [userId]);
  if (existing.rows[0]) return existing.rows[0];
  const d = await platformDefaults();
  await pool.query(
    `INSERT INTO workspaces (user_id, legal_name, country, currency)
     SELECT u.id, nullif(btrim(u.company), ''),
            CASE WHEN upper(btrim(u.billing_country)) ~ '^[A-Z]{2}$' THEN upper(btrim(u.billing_country)) END, $2
     FROM users u WHERE u.id = $1
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, d.currency],
  );
  const { rows } = await pool.query(`SELECT * FROM workspaces WHERE user_id = $1`, [userId]);
  if (!rows[0]) throw new WorkspaceError(404, "Account not found");
  return rows[0];
}

/** Modules the account's current plan includes (null = all). */
async function planModules(userId: string): Promise<{ planName: string; modules: string[] | null }> {
  const caps = await getUserPlanCapabilities(userId);
  const { rows } = await pool.query(`SELECT allowed_modules FROM plans WHERE name = $1 LIMIT 1`, [caps.planName]);
  const list = rows[0]?.allowed_modules;
  return { planName: caps.planName, modules: Array.isArray(list) ? list : null };
}

/** Effective on/off state of every module for this account (cached 30 s). */
export async function getModuleStates(userId: string): Promise<Record<ModuleId, ModuleState>> {
  const hit = stateCache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.states;
  const [ws, plan] = await Promise.all([getOrCreateWorkspace(userId), planModules(userId)]);
  const states = resolveModuleStates(plan.modules, ws.modules ?? {}, ws.admin_overrides ?? {});
  stateCache.set(userId, { at: Date.now(), states, planName: plan.planName });
  return states;
}

export async function isModuleEnabled(userId: string, module: ModuleId): Promise<boolean> {
  return (await getModuleStates(userId))[module].enabled;
}

/** Currency, tax, timezone, language and country every new module must use for this account. */
export async function getWorkspaceSettings(userId: string) {
  const [ws, user, d] = await Promise.all([
    getOrCreateWorkspace(userId),
    pool.query(`SELECT timezone FROM users WHERE id = $1`, [userId]),
    platformDefaults(),
  ]);
  return {
    currency: ws.currency as string,
    taxName: (ws.tax_name as string | null) ?? null,
    taxRate: Number(ws.tax_rate ?? 0),
    timezone: (user.rows[0]?.timezone as string | null) || d.timezone,
    language: ws.default_language as string,
    country: (ws.country as string | null) ?? null,
    industry: ws.industry as string,
  };
}

export async function getWorkspace(userId: string) {
  const [ws, states, settings, plan] = await Promise.all([
    getOrCreateWorkspace(userId),
    getModuleStates(userId),
    getWorkspaceSettings(userId),
    planModules(userId),
  ]);
  return {
    id: ws.id,
    profile: {
      legalName: ws.legal_name,
      industry: ws.industry,
      country: ws.country,
      currency: ws.currency,
      taxName: settings.taxName,
      taxRate: settings.taxRate,
      defaultLanguage: ws.default_language,
      timezone: settings.timezone,
    },
    planName: plan.planName,
    modules: MODULES.map((m) => ({
      ...states[m.id],
      label: m.label,
      description: m.description,
      status: m.status,
    })),
  };
}

function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function updateProfile(userId: string, input: any) {
  await getOrCreateWorkspace(userId);
  const sets: string[] = [];
  const params: unknown[] = [userId];
  const set = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  if (input?.legalName !== undefined) {
    const v = input.legalName === null ? null : String(input.legalName).trim().slice(0, 200) || null;
    set("legal_name", v);
  }
  if (input?.industry !== undefined) {
    if (!INDUSTRIES.some((i) => i.id === input.industry)) throw new WorkspaceError(400, "Choose an industry from the list");
    set("industry", input.industry);
  }
  if (input?.country !== undefined) {
    const v = input.country === null || input.country === "" ? null : String(input.country).toUpperCase();
    if (v !== null && !/^[A-Z]{2}$/.test(v)) throw new WorkspaceError(400, "Country must be a 2-letter code, e.g. PK");
    set("country", v);
  }
  if (input?.currency !== undefined) {
    if (!(CURRENCIES as readonly string[]).includes(input.currency)) throw new WorkspaceError(400, "Choose a currency from the list");
    set("currency", input.currency);
  }
  if (input?.taxName !== undefined) {
    const v = input.taxName === null ? null : String(input.taxName).trim().slice(0, 20) || null;
    set("tax_name", v);
  }
  if (input?.taxRate !== undefined) {
    const v = Number(input.taxRate);
    if (input.taxRate === null || input.taxRate === "" || !Number.isFinite(v) || v < 0 || v > 100) throw new WorkspaceError(400, "Tax rate must be a percentage from 0 to 100");
    set("tax_rate", Math.round(v * 1000) / 1000);
  }
  if (input?.defaultLanguage !== undefined) {
    if (!LANGUAGES.some((l) => l.id === input.defaultLanguage)) throw new WorkspaceError(400, "Choose a language from the list");
    set("default_language", input.defaultLanguage);
  }
  if (input?.timezone !== undefined) {
    if (typeof input.timezone !== "string" || !isValidTimezone(input.timezone)) throw new WorkspaceError(400, "Choose a valid timezone");
    await pool.query(`UPDATE users SET timezone = $2, updated_at = now() WHERE id = $1`, [userId, input.timezone]);
  }
  if (sets.length) {
    sets.push("updated_at = now()");
    await pool.query(`UPDATE workspaces SET ${sets.join(", ")} WHERE user_id = $1`, params);
  }
  return getWorkspace(userId);
}

/** Owner switch. Turning on a module the plan does not include is refused (upgrade instead). */
export async function setModule(userId: string, module: unknown, enabled: unknown) {
  if (!isModuleId(module)) throw new WorkspaceError(400, "Unknown module");
  if (typeof enabled !== "boolean") throw new WorkspaceError(400, "enabled must be true or false");
  const states = await getModuleStates(userId);
  if (enabled && !states[module].available) {
    throw new WorkspaceError(
      403,
      states[module].reason === "admin"
        ? `${MODULE_BY_ID[module].label} was switched off by the platform admin`
        : `${MODULE_BY_ID[module].label} is not included in your plan. Upgrade to use it.`,
      states[module].reason === "admin" ? "MODULE_ADMIN_OFF" : "MODULE_NOT_IN_PLAN",
    );
  }
  await pool.query(
    `UPDATE workspaces SET modules = modules || jsonb_build_object($2::text, $3::boolean), updated_at = now() WHERE user_id = $1`,
    [userId, module, enabled],
  );
  invalidateWorkspaceCache(userId);
  return getWorkspace(userId);
}

/** Admin override per module: "on" (even if the plan lacks it), "off", or null to clear. */
export async function setAdminOverrides(userId: string, overrides: unknown) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) throw new WorkspaceError(400, "overrides must be an object");
  const ws = await getOrCreateWorkspace(userId);
  const next: Record<string, "on" | "off"> = { ...(ws.admin_overrides ?? {}) };
  for (const [k, v] of Object.entries(overrides as Record<string, unknown>)) {
    if (!isModuleId(k)) throw new WorkspaceError(400, `Unknown module "${k}"`);
    if (v === null) delete next[k];
    else if (v === "on" || v === "off") next[k] = v;
    else throw new WorkspaceError(400, `Override for ${k} must be "on", "off" or null`);
  }
  await pool.query(`UPDATE workspaces SET admin_overrides = $2, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  invalidateWorkspaceCache(userId);
  return getWorkspace(userId);
}
