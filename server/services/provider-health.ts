/**
 * Provider health: recognises when an outside service stops working for an account-level reason (out of credits,
 * plan limit reached, key rejected, account blocked) and tells the right people once, instead of every call, message
 * or sync failing with a vague error in the log.
 *
 *   classifyProviderError()   pure: a provider's error → a ProviderProblem, or null for ordinary errors
 *                             (a bad request, a busy moment, a single rejected number) that need no alert.
 *   reportProviderProblem()   alerts the admins (platform keys) or the account owner (their own connection, e.g.
 *                             HubSpot), at most once per problem every few hours. Never throws, never blocks.
 *   noteProviderError()       both in one step, for the places where a provider error is caught.
 *
 * Alerts go through NotificationService (bell + banner, and email / WhatsApp by each person's notification
 * settings). Outside production they are only logged, so local runs and test suites never send anything.
 * Callers keep their own error handling; this only adds the alert.
 */
import { logger } from "../utils/logger";

export type Provider = "openai" | "elevenlabs" | "twilio" | "resend" | "hubspot";
export type ProblemKind = "out_of_credits" | "limit_reached" | "key_invalid" | "account_blocked" | "permission";

export interface ProviderProblem {
  provider: Provider;
  kind: ProblemKind;
  /** What happened, in plain words (no keys or personal data). */
  detail: string;
  /** What to do about it. */
  action: string;
}

/** What a caller knows about the failure; any field may be missing. */
export interface ProviderErrorInfo {
  status?: number | null;
  code?: string | number | null;
  message?: string | null;
  /** The parsed or raw response body. */
  body?: unknown;
}

const LABEL: Record<Provider, string> = {
  openai: "OpenAI", elevenlabs: "ElevenLabs", twilio: "Twilio", resend: "Resend (email)", hubspot: "HubSpot",
};

const KIND_TITLE: Record<ProblemKind, string> = {
  out_of_credits: "is out of credits",
  limit_reached: "has reached a plan limit",
  key_invalid: "rejected the API key",
  account_blocked: "account is blocked",
  permission: "refused a destination",
};

/** All the text an error carries, lower-cased, for matching codes that providers put in different places. */
function textOf(e: ProviderErrorInfo): string {
  let body = "";
  try {
    body = typeof e.body === "string" ? e.body : e.body == null ? "" : JSON.stringify(e.body);
  } catch {
    body = "";
  }
  return `${e.code ?? ""} ${e.message ?? ""} ${body}`.toLowerCase();
}

const problem = (provider: Provider, kind: ProblemKind, detail: string, action: string): ProviderProblem => ({ provider, kind, detail, action });

function classifyOpenAI(e: ProviderErrorInfo, t: string): ProviderProblem | null {
  if (/insufficient_quota|billing_hard_limit_reached|billing_not_active/.test(t)) {
    return problem("openai", "out_of_credits", "OpenAI refused the request because the account has no credits left (insufficient_quota).",
      "Add credits or raise the limit at platform.openai.com → Settings → Billing.");
  }
  if (/invalid_api_key|incorrect api key/.test(t) || e.status === 401 || /unexpected server response: 401/.test(t)) {
    return problem("openai", "key_invalid", "OpenAI rejected the API key (401).",
      "Check the OpenAI key in Admin → Connections (or the account's OpenAI credential).");
  }
  // The realtime socket gives only the status: a 429 when connecting is the quota or the account's rate limit.
  if (/unexpected server response: 429/.test(t)) {
    return problem("openai", "limit_reached", "OpenAI refused a realtime call (429): the account is out of credits or over its rate limit.",
      "Check credits and limits at platform.openai.com → Settings → Billing / Limits.");
  }
  return null;
}

function classifyElevenLabs(e: ProviderErrorInfo, t: string): ProviderProblem | null {
  if (/quota_exceeded|exceeds your quota|credits? (are|is) (exhausted|insufficient)|insufficient credits/.test(t)) {
    return problem("elevenlabs", "out_of_credits", "ElevenLabs refused the request because the plan's credits are used up (quota_exceeded).",
      "Upgrade or top up at elevenlabs.io → Subscription, or use a key from a paid account.");
  }
  if (e.status === 402 || /payment_required|payment required/.test(t)) {
    return problem("elevenlabs", "out_of_credits", "ElevenLabs needs a paid plan or payment for this (402).",
      "Check the subscription and payment method at elevenlabs.io → Subscription.");
  }
  if (/detected_unusual_activity|free tier usage disabled|account (is )?(suspended|disabled)/.test(t)) {
    return problem("elevenlabs", "account_blocked", "ElevenLabs has blocked this key's account (unusual activity / free tier disabled).",
      "Use a key from a paid ElevenLabs account, or contact ElevenLabs support.");
  }
  if (/invalid_api_key|invalid api key/.test(t) || (e.status === 401 && !/missing_permissions/.test(t))) {
    return problem("elevenlabs", "key_invalid", "ElevenLabs rejected the API key (401).",
      "Check the ElevenLabs key in Admin → Connections / ElevenLabs pool.");
  }
  return null;
}

function classifyTwilio(e: ProviderErrorInfo, t: string): ProviderProblem | null {
  const code = Number(e.code ?? (e.body as any)?.code);
  if (/insufficient (funds|balance)|balance is (too low|insufficient)/.test(t)) {
    return problem("twilio", "out_of_credits", "Twilio refused the request because the account balance is too low.",
      "Add funds in the Twilio Console → Billing.");
  }
  if (code === 10001 || /account (is )?(not active|suspended|closed)/.test(t)) {
    return problem("twilio", "account_blocked", "The Twilio account is not active (suspended or closed).",
      "Check the account status and balance in the Twilio Console.");
  }
  if (code === 20003 || e.status === 401) {
    return problem("twilio", "key_invalid", "Twilio rejected the credentials (20003): wrong Account SID / token, or the account is suspended.",
      "Check the Twilio credentials in Admin → Connections and the account status in the Twilio Console.");
  }
  if (code === 21408 || code === 21215 || code === 21216) {
    return problem("twilio", "permission", `Twilio's geographic permissions block this destination (${code}).`,
      "Twilio Console → Messaging / Voice → Settings → Geo permissions: enable the country.");
  }
  return null;
}

function classifyResend(e: ProviderErrorInfo, t: string): ProviderProblem | null {
  if (/daily_quota_exceeded|monthly_quota_exceeded|quota exceeded/.test(t)) {
    return problem("resend", "limit_reached", "Resend refused the email because the plan's sending quota is used up.",
      "Wait for the quota to reset or upgrade at resend.com → Settings → Billing.");
  }
  if (/invalid_api_key|missing_api_key|api key is invalid/.test(t) || e.status === 401) {
    return problem("resend", "key_invalid", "Resend rejected the API key.",
      "Create a new key at resend.com → API Keys and update it in Admin → Settings.");
  }
  return null;
}

function classifyHubSpot(e: ProviderErrorInfo, t: string): ProviderProblem | null {
  if (e.status === 402 || /exceeded the limit|cannot create another/.test(t)) {
    return problem("hubspot", "limit_reached", "HubSpot's record limit is reached: it refuses new call logs and notes.",
      "Delete old calls / notes in HubSpot (CRM → Activities) or upgrade the HubSpot plan. Call and note logging is paused meanwhile.");
  }
  if (e.status === 429 && /daily/.test(t)) {
    return problem("hubspot", "limit_reached", "HubSpot's daily API limit is reached.",
      "Syncing resumes when HubSpot resets the limit; upgrade HubSpot for a higher limit.");
  }
  return null;
}

const CLASSIFIERS: Record<Provider, (e: ProviderErrorInfo, t: string) => ProviderProblem | null> = {
  openai: classifyOpenAI, elevenlabs: classifyElevenLabs, twilio: classifyTwilio, resend: classifyResend, hubspot: classifyHubSpot,
};

export function classifyProviderError(provider: Provider, e: ProviderErrorInfo): ProviderProblem | null {
  try {
    return CLASSIFIERS[provider](e, textOf(e));
  } catch {
    return null;
  }
}

// ── Alerts ───────────────────────────────────────────────────────────────────────────

/** The same problem alerts again only after this long (it is logged meanwhile only at the first sighting). */
export const ALERT_COOLDOWN_MS = 6 * 60 * 60_000;
const lastAlert = new Map<string, number>();

export interface ReportOptions {
  /** The account whose own connection failed (e.g. its HubSpot): the alert goes to that owner, not the admins. */
  userId?: string | null;
  /** Link shown with the alert. */
  link?: string;
}

/** Loaded on first use (the notification service imports much of the app); one shared load. */
let notifications: Promise<typeof import("./notification-service")> | null = null;
const loadNotifications = () => (notifications ??= import("./notification-service"));

export const alertsEnabled = () => process.env.NODE_ENV === "production" || process.env.PROVIDER_ALERTS === "on";

export function problemTitle(p: ProviderProblem): string {
  return `${LABEL[p.provider]} ${KIND_TITLE[p.kind]}`;
}

/**
 * Alert about a problem, once per cooldown for the same provider, kind and account. Returns whether an alert was
 * raised (false when it was raised recently). Never throws.
 */
export function reportProviderProblem(p: ProviderProblem, opts: ReportOptions = {}, now = Date.now()): boolean {
  const key = `${p.provider}:${p.kind}:${opts.userId ?? "platform"}`;
  const last = lastAlert.get(key);
  if (last !== undefined && now - last < ALERT_COOLDOWN_MS) return false;
  lastAlert.set(key, now);

  const title = problemTitle(p);
  const message = `${p.detail} ${p.action}`;
  logger.warn(`[Provider health] ${title}: ${p.detail}`, { provider: p.provider, kind: p.kind, userId: opts.userId ?? null }, "ProviderHealth");
  if (!alertsEnabled()) return true;

  void (async () => {
    try {
      const { NotificationService } = await loadNotifications();
      if (opts.userId) {
        await NotificationService.create({
          userId: opts.userId, type: "integration_error", title, message, link: opts.link ?? "/app/integrations",
          icon: "alert-triangle", displayType: "both", priority: 90,
        });
      } else {
        await NotificationService.notifyAdmins(title, message, "critical");
      }
    } catch (err: any) {
      logger.error("[Provider health] alert not sent", { error: err?.message ?? String(err) }, "ProviderHealth");
    }
  })();
  return true;
}

/** Classify a caught provider error and alert when it is an account-level problem. Returns the problem, if any. */
export function noteProviderError(provider: Provider, e: ProviderErrorInfo, opts: ReportOptions = {}): ProviderProblem | null {
  const p = classifyProviderError(provider, e);
  if (p) reportProviderProblem(p, opts);
  return p;
}

/** Tests only: forget earlier alerts. */
export function resetProviderHealthForTests() {
  lastAlert.clear();
}
