/**
 * CMP-01 / CMP-02: sending marketing and outreach email on the bulk stream.
 *
 * Every send: pre-send check (suppressions, opt-outs, consent) → the workspace's verified
 * domain → its throttle / warm-up → one-click unsubscribe (RFC 8058 List-Unsubscribe headers
 * plus a footer link) → provider → logged in bulk_email_messages. System email (logins,
 * invoices, notifications) keeps using server/services/email-service.ts and never comes here.
 */
import { pool } from "../db";
import { getDomain as appBaseUrl } from "../utils/domain";
import { utcQuery } from "../utils/utc-query";
import { signLinkToken, type Category } from "../messaging-compliance/addresses";
import { precheckRecipients } from "../messaging-compliance/precheck";
import { bulkProvider, ProviderError } from "./provider";
import { DomainError, sendingDomainFor, takeDomainQuota, type SendingDomain } from "./domains";

export type BulkEmailInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string | null;
  category?: Category;
  /** Send from this verified domain (default: the workspace's first verified domain). */
  domainId?: string | null;
  /** What sent it, for the log: "automation:<run>", "broadcast:<id>", "test" … */
  reference?: string | null;
};

export type BulkEmailResult =
  | { status: "sent"; messageId: string; providerMessageId: string }
  | { status: "blocked"; reason: string; detail: string }
  | { status: "throttled"; retryAfterSeconds: number; window: "minute" | "day" }
  | { status: "failed"; error: string };

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function unsubscribeUrl(userId: string, address: string): string {
  return `${appBaseUrl().replace(/\/+$/, "")}/u/${signLinkToken({ k: "unsub", u: userId, c: "email", a: address })}`;
}

/** RFC 8058 one-click headers and the footer every marketing email carries. */
export function withUnsubscribe(email: { html: string; text?: string }, url: string, businessName: string | null) {
  const who = businessName ? `${escapeHtml(businessName)} sent you this email. ` : "";
  const footerHtml = `<div style="margin-top:32px;padding-top:12px;border-top:1px solid #e5e7eb;font-family:Arial,sans-serif;font-size:12px;color:#6b7280">${who}<a href="${url}" style="color:#6b7280">Unsubscribe or manage your email preferences</a></div>`;
  const html = /<\/body>/i.test(email.html) ? email.html.replace(/<\/body>/i, `${footerHtml}</body>`) : `${email.html}${footerHtml}`;
  const text = `${email.text ?? ""}\n\n--\n${businessName ? `${businessName} sent you this email. ` : ""}Unsubscribe: ${url}`.trim();
  return {
    html, text,
    headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

export async function businessName(userId: string): Promise<string | null> {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`,
    [userId]);
  return rows[0]?.name ?? null;
}

function fromHeader(d: SendingDomain): string {
  const address = `${d.fromLocalPart}@${d.domain}`;
  return d.fromName ? `"${d.fromName.replace(/["\\]/g, "")}" <${address}>` : address;
}

async function log(userId: string, d: SendingDomain | null, to: string, subject: string, category: Category, status: string, extra: { providerMessageId?: string; error?: string; reference?: string | null }) {
  const { rows } = await utcQuery(pool,
    `INSERT INTO bulk_email_messages (user_id, domain_id, provider_message_id, from_address, to_address, subject, category, status, error, reference)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [userId, d?.id ?? null, extra.providerMessageId ?? null, d ? `${d.fromLocalPart}@${d.domain}` : "", to, subject.slice(0, 500), category, status,
     extra.error?.slice(0, 1000) ?? null, extra.reference ?? null]);
  return rows[0].id as string;
}

/**
 * Sends one email on the bulk stream. Never throws for a recipient-level outcome (blocked,
 * throttled, provider error); throws DomainError when the workspace can't send at all.
 */
export async function sendBulkEmail(userId: string, input: BulkEmailInput, preloaded?: { domain: SendingDomain; business: string | null }): Promise<BulkEmailResult> {
  const category = input.category ?? "marketing";
  const domain = preloaded?.domain ?? (await sendingDomainFor(userId, input.domainId));
  if (!domain) throw new DomainError(409, "No verified sending domain. Add and verify one in Settings → Email sending.");

  const [check] = await precheckRecipients(userId, "email", [input.to], category);
  if (!check.allowed) {
    await log(userId, domain, check.address ?? input.to, input.subject, category, "blocked", { error: check.detail, reference: input.reference });
    return { status: "blocked", reason: check.reason, detail: check.detail };
  }

  // IND-06: the plan's email allowance (a "block" rule stops sending once it is used up).
  const { checkUsage, recordUsage } = await import("../usage/service");
  const allowed = await checkUsage(userId, "email", 1);
  if (!allowed.allowed) {
    await log(userId, domain, check.address, input.subject, category, "blocked", { error: allowed.message, reference: input.reference });
    return { status: "blocked", reason: "usage_limit", detail: allowed.message ?? "Email allowance used up" };
  }

  const quota = await takeDomainQuota(domain);
  if (!quota.ok) return { status: "throttled", retryAfterSeconds: quota.retryAfterSeconds, window: quota.window };

  const business = preloaded ? preloaded.business : await businessName(userId);
  const body = category === "marketing"
    ? withUnsubscribe({ html: input.html, text: input.text }, unsubscribeUrl(userId, check.address), business)
    : { html: input.html, text: input.text, headers: {} as Record<string, string> };
  try {
    const sent = await bulkProvider().send({
      from: fromHeader(domain), to: check.address, subject: input.subject, html: body.html, text: body.text,
      replyTo: input.replyTo ?? undefined, headers: body.headers, tags: { category, workspace: userId },
    });
    const messageId = await log(userId, domain, check.address, input.subject, category, "sent", { providerMessageId: sent.id, reference: input.reference });
    await recordUsage(userId, "email", 1, { ref: `email:${messageId}`, meta: { category } });
    return { status: "sent", messageId, providerMessageId: sent.id };
  } catch (err) {
    const error = err instanceof ProviderError ? err.message : (err as Error).message;
    await log(userId, domain, check.address, input.subject, category, "failed", { error, reference: input.reference });
    return { status: "failed", error };
  }
}

export type BroadcastResult = {
  sent: number;
  blocked: { to: string; reason: string; detail: string }[];
  failed: { to: string; error: string }[];
  /** Recipients not sent because the domain's throttle / warm-up cap was reached; send them later. */
  deferred: string[];
};

/**
 * Sends the same email to many recipients (campaigns, CMP-03). Suppressed and non-consented
 * recipients are never sent to; when the domain's cap is reached the rest are returned as deferred.
 */
export async function sendBroadcast(userId: string, input: Omit<BulkEmailInput, "to"> & { recipients: string[] }): Promise<BroadcastResult> {
  const domain = await sendingDomainFor(userId, input.domainId);
  if (!domain) throw new DomainError(409, "No verified sending domain. Add and verify one in Settings → Email sending.");
  const business = await businessName(userId);
  const result: BroadcastResult = { sent: 0, blocked: [], failed: [], deferred: [] };
  const unique = Array.from(new Set(input.recipients.map((r) => r.trim()).filter(Boolean)));
  for (let i = 0; i < unique.length; i++) {
    const to = unique[i];
    const r = await sendBulkEmail(userId, { ...input, to }, { domain, business });
    if (r.status === "sent") result.sent++;
    else if (r.status === "blocked") result.blocked.push({ to, reason: r.reason, detail: r.detail });
    else if (r.status === "failed") result.failed.push({ to, error: r.error });
    else {
      result.deferred.push(...unique.slice(i));
      break;
    }
  }
  return result;
}
