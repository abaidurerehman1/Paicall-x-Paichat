/**
 * FIN-05: anomaly checks. runChecks() reads the ledger, applies the rules (shared/finance-checks.ts)
 * and keeps one flag per finding:
 *   new finding        → an open flag (with a link to the record, or to the report)
 *   still there        → the flag stays as it is (a person's "resolved" / "dismissed" is kept)
 *   gone (fixed)       → an open flag is resolved by itself ("No longer applies"); if the same
 *                        problem comes back later, that flag opens again
 * People resolve or dismiss flags with a note (dismissing needs one). Checks run every hour and on
 * demand; a daily digest (notification + email) lists what is open, once a day when there is any.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { button, getEmailBrand, heading, list, paragraph, renderEmail } from "../services/email-layout";
import { NotificationService } from "../services/notification-service";
import { getOrCreateWorkspace, getWorkspaceSettings, isModuleEnabled } from "../services/workspace";
import { FINANCE_CATEGORIES, CATEGORY_LABEL, type FinanceCategory } from "@shared/finance";
import {
  CHECK_RULE_LABEL, DEFAULT_CHECK_SETTINGS, duplicates, missingInvoices, mismatches, overBudget, overdue,
  type BudgetRow, type CheckRule, type CheckSettings, type Finding,
} from "@shared/finance-checks";
import { monthRange } from "@shared/finance-reports";
import { FinanceError, type FinanceActor } from "./records";
import { reportEntries } from "./reports";

const ID = /^[0-9a-f-]{36}$/i;

// ── Settings and budgets ─────────────────────────────────────────────────────────────

export const checkSettingsInput = z.object({
  missingInvoiceDays: z.number().int().min(1).max(180),
  duplicateWindowDays: z.number().int().min(0).max(60),
  digest: z.boolean(),
});

export async function getCheckSettings(userId: string): Promise<CheckSettings> {
  const { rows } = await utcQuery(pool, `SELECT finance_check_settings FROM workspaces WHERE user_id = $1`, [userId]);
  const parsed = checkSettingsInput.safeParse({ ...DEFAULT_CHECK_SETTINGS, ...(rows[0]?.finance_check_settings ?? {}) });
  return parsed.success ? parsed.data : DEFAULT_CHECK_SETTINGS;
}

export async function saveCheckSettings(userId: string, raw: unknown) {
  const s = checkSettingsInput.parse({ ...(await getCheckSettings(userId)), ...((raw && typeof raw === "object") ? raw : {}) });
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET finance_check_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(s)]);
  return s;
}

export const budgetInput = z.object({
  propertyId: z.string().uuid().nullable().optional(),
  category: z.enum(FINANCE_CATEGORIES).nullable().optional(),
  monthlyAmount: z.number().positive().max(1e10),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional(),
});

export async function listBudgets(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT b.*, p.name AS property_name FROM finance_budgets b LEFT JOIN properties p ON p.id = b.property_id WHERE b.user_id = $1 ORDER BY p.name NULLS FIRST, b.category NULLS FIRST`, [userId]);
  return rows.map((b) => ({ id: b.id as string, propertyId: b.property_id as string | null, propertyName: b.property_name as string | null, category: b.category as string | null,
    monthlyAmount: Number(b.monthly_amount), currency: b.currency as string }));
}

export async function saveBudget(userId: string, raw: unknown) {
  const b = budgetInput.parse(raw);
  if (b.propertyId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM properties WHERE id = $1 AND user_id = $2`, [b.propertyId, userId]);
    if (!rows[0]) throw new FinanceError(400, "That property is not in this account");
  }
  const currency = (b.currency ?? (await getWorkspaceSettings(userId)).currency ?? "USD").toUpperCase();
  const { rows } = await utcQuery(pool,
    `INSERT INTO finance_budgets (user_id, property_id, category, monthly_amount, currency) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [userId, b.propertyId ?? null, b.category ?? null, b.monthlyAmount, currency]);
  return rows[0].id as string;
}

export async function deleteBudget(userId: string, id: string) {
  if (!ID.test(id)) throw new FinanceError(404, "Budget not found");
  const { rowCount } = await utcQuery(pool, `DELETE FROM finance_budgets WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new FinanceError(404, "Budget not found");
  await utcQuery(pool, `UPDATE finance_flags SET status = 'resolved', auto_resolved = true, note = 'Budget removed', resolved_at = now()
                        WHERE user_id = $1 AND key LIKE $2 AND status = 'open'`, [userId, `budget_overrun:${id}:%`]);
}

// ── Findings ─────────────────────────────────────────────────────────────────────────

const todayIn = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());

/** Everything the rules find right now. */
export async function findAnomalies(userId: string): Promise<Finding[]> {
  const settings = await getCheckSettings(userId);
  const ws = await getWorkspaceSettings(userId);
  const zone = ws.timezone || "UTC";
  const today = todayIn(zone);

  const [costs, invoices, due, matched, budgets] = await Promise.all([
    utcQuery(pool,
      `SELECT e.id, e.number, e.total, e.currency, e.description, s.name AS supplier_name,
              coalesce(t.resolved_at, k.completed_at)::date::text AS done_on,
              EXISTS (SELECT 1 FROM finance_records i WHERE i.parent_id = e.id AND i.type = 'invoice' AND i.status <> 'void') AS has_invoice
       FROM finance_records e LEFT JOIN suppliers s ON s.id = e.supplier_id
         LEFT JOIN maintenance_tickets t ON t.id = e.ticket_id AND t.status IN ('resolved', 'verified', 'closed')
         LEFT JOIN tasks k ON k.id = e.task_id AND k.status = 'completed'
       WHERE e.user_id = $1 AND e.type = 'expense' AND e.status IN ('approved', 'paid') AND (t.id IS NOT NULL OR k.id IS NOT NULL)`, [userId]),
    utcQuery(pool,
      `SELECT f.id, f.number, f.supplier_id, s.name AS supplier_name, f.total, f.currency, f.record_date::text AS date, f.reference
       FROM finance_records f LEFT JOIN suppliers s ON s.id = f.supplier_id
       WHERE f.user_id = $1 AND f.type = 'invoice' AND f.direction = 'cost' AND f.status <> 'void' AND f.supplier_id IS NOT NULL
         AND f.record_date > now()::date - 180`, [userId]),
    utcQuery(pool,
      `SELECT f.id, f.number, f.direction, f.description, f.due_date::text AS due_date, f.currency,
              coalesce(s.name, c.display_name, nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.primary_email) AS counterparty,
              f.total - coalesce((SELECT sum(p.total - coalesce((SELECT sum(r.total) FROM finance_records r WHERE r.parent_id = p.id AND r.type = 'refund' AND r.status = 'confirmed'), 0))
                                  FROM finance_records p WHERE p.parent_id = f.id AND p.type = 'payment' AND p.status = 'confirmed'), 0) AS left_to_pay
       FROM finance_records f LEFT JOIN suppliers s ON s.id = f.supplier_id LEFT JOIN global_contacts c ON c.id = f.contact_id
       WHERE f.user_id = $1 AND f.type = 'invoice' AND f.status IN ('unpaid', 'part_paid') AND f.due_date IS NOT NULL AND f.due_date < $2::date`, [userId, today]),
    utcQuery(pool,
      `SELECT e.id AS expense_id, e.number AS expense_number, e.total AS expense_total, e.currency, s.name AS supplier_name,
              sum(i.total) AS invoices_total, count(i.id)::int AS invoice_count,
              (array_agg(i.id ORDER BY i.created_at DESC))[1] AS latest_invoice_id
       FROM finance_records e JOIN finance_records i ON i.parent_id = e.id AND i.type = 'invoice' AND i.status <> 'void'
         LEFT JOIN suppliers s ON s.id = e.supplier_id
       WHERE e.user_id = $1 AND e.type = 'expense' AND e.status <> 'cancelled'
       GROUP BY e.id, e.number, e.total, e.currency, s.name`, [userId]),
    listBudgets(userId),
  ]);

  // Budgets: this month's costs (as the reports count them) against each budget.
  const month = today.slice(0, 7);
  const { from, to } = monthRange(month);
  const budgetRows: BudgetRow[] = [];
  for (const b of budgets) {
    const entries = await reportEntries(userId, { from, to, propertyId: b.propertyId ?? undefined, category: b.category ?? undefined });
    const spent = entries.filter((e) => e.kind === "cost" && e.currency === b.currency).reduce((s, e) => s + e.amount, 0);
    const label = [b.propertyName ?? "All properties", b.category ? CATEGORY_LABEL[b.category as FinanceCategory] ?? b.category : null].filter(Boolean).join(" · ");
    budgetRows.push({ id: b.id, label, month, budget: b.monthlyAmount, spent: Math.round(spent * 100) / 100, currency: b.currency, link: "/app/finance/reports" });
  }

  return [
    ...missingInvoices(costs.rows.map((r) => ({ id: r.id, number: r.number, total: Number(r.total), currency: r.currency, description: r.description, supplierName: r.supplier_name, doneOn: r.done_on, hasInvoice: r.has_invoice })), today, settings),
    ...duplicates(invoices.rows.map((r) => ({ id: r.id, number: r.number, supplierId: r.supplier_id, supplierName: r.supplier_name, total: Number(r.total), currency: r.currency, date: r.date, reference: r.reference })), settings),
    ...overdue(due.rows.map((r) => ({ id: r.id, number: r.number, direction: r.direction, description: r.description, dueDate: r.due_date, left: Number(r.left_to_pay), currency: r.currency, counterparty: r.counterparty })), today),
    ...mismatches(matched.rows.map((r) => ({ expenseId: r.expense_id, expenseNumber: r.expense_number, expenseTotal: Number(r.expense_total), invoicesTotal: Number(r.invoices_total), invoiceCount: r.invoice_count, latestInvoiceId: r.latest_invoice_id, currency: r.currency, supplierName: r.supplier_name }))),
    ...overBudget(budgetRows),
  ];
}

/** Applies the rules and keeps the flags in step. Returns the flags that are new (opened now). */
export async function runChecks(userId: string) {
  const findings = await findAnomalies(userId);
  const opened: string[] = [];
  for (const f of findings) {
    const { rows } = await utcQuery(pool,
      `INSERT INTO finance_flags (user_id, rule, key, record_id, related_ids, link, title, detail, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (user_id, key) DO UPDATE SET
         title = EXCLUDED.title, detail = EXCLUDED.detail, amount = EXCLUDED.amount, currency = EXCLUDED.currency, link = EXCLUDED.link, last_seen_at = now(),
         status = CASE WHEN finance_flags.auto_resolved THEN 'open' ELSE finance_flags.status END,
         note = CASE WHEN finance_flags.auto_resolved THEN NULL ELSE finance_flags.note END,
         resolved_at = CASE WHEN finance_flags.auto_resolved THEN NULL ELSE finance_flags.resolved_at END,
         auto_resolved = false
       RETURNING id, (xmax = 0) AS inserted, status`,
      [userId, f.rule, f.key, f.recordId, f.relatedIds, f.link, f.title, f.detail, f.amount, f.currency]);
    if (rows[0]?.inserted) opened.push(rows[0].id);
  }
  // Fixed since: open flags whose finding is gone resolve by themselves.
  await utcQuery(pool,
    `UPDATE finance_flags SET status = 'resolved', auto_resolved = true, note = 'No longer applies', resolved_at = now()
     WHERE user_id = $1 AND status = 'open' AND NOT (key = ANY($2::text[]))`, [userId, findings.map((f) => f.key)]);
  const { rows: open } = await utcQuery(pool, `SELECT count(*)::int AS n FROM finance_flags WHERE user_id = $1 AND status = 'open'`, [userId]);
  return { found: findings.length, opened: opened.length, open: open[0].n as number };
}

// ── Flags ────────────────────────────────────────────────────────────────────────────

function flagRow(f: any) {
  return {
    id: f.id as string, rule: f.rule as CheckRule, ruleLabel: CHECK_RULE_LABEL[f.rule as CheckRule] ?? f.rule, recordId: f.record_id as string | null,
    relatedIds: (f.related_ids ?? []) as string[], link: f.link as string, title: f.title as string, detail: f.detail as string | null,
    amount: f.amount == null ? null : Number(f.amount), currency: f.currency as string | null, status: f.status as string, note: f.note as string | null,
    autoResolved: Boolean(f.auto_resolved), resolvedAt: f.resolved_at as Date | null, firstSeenAt: f.first_seen_at as Date, lastSeenAt: f.last_seen_at as Date,
  };
}

export async function listFlags(userId: string, status = "open") {
  const where = status === "all" ? "" : "AND status = $2";
  const { rows } = await utcQuery(pool, `SELECT * FROM finance_flags WHERE user_id = $1 ${where} ORDER BY first_seen_at DESC LIMIT 500`,
    status === "all" ? [userId] : [userId, status]);
  const flags = rows.map(flagRow);
  const counts = Object.fromEntries((await utcQuery(pool, `SELECT status, count(*)::int AS n FROM finance_flags WHERE user_id = $1 GROUP BY status`, [userId])).rows.map((r) => [r.status, r.n]));
  return { flags, counts };
}

export const decisionInput = z.object({ note: z.string().trim().max(1000).optional().default("") });

/** A person resolves (fixed) or dismisses (not a problem) a flag; dismissing needs a note. */
export async function decideFlag(userId: string, id: string, outcome: "resolved" | "dismissed", raw: unknown, actor: FinanceActor) {
  const { note } = decisionInput.parse(raw ?? {});
  if (outcome === "dismissed" && !note) throw new FinanceError(400, "Say why it is not a problem");
  if (!ID.test(id)) throw new FinanceError(404, "Flag not found");
  const { rows } = await utcQuery(pool,
    `UPDATE finance_flags SET status = $3, note = $4, auto_resolved = false, resolved_by_type = $5, resolved_by_id = $6, resolved_at = now()
     WHERE id = $1 AND user_id = $2 AND status = 'open' RETURNING *`, [id, userId, outcome, note || null, actor.type, actor.id ?? null]);
  if (!rows[0]) throw new FinanceError(409, "This flag is not open");
  return flagRow(rows[0]);
}

/** Opens a resolved / dismissed flag again (e.g. dismissed by mistake). */
export async function reopenFlag(userId: string, id: string) {
  if (!ID.test(id)) throw new FinanceError(404, "Flag not found");
  const { rows } = await utcQuery(pool,
    `UPDATE finance_flags SET status = 'open', note = NULL, auto_resolved = false, resolved_at = NULL WHERE id = $1 AND user_id = $2 AND status <> 'open' RETURNING *`, [id, userId]);
  if (!rows[0]) throw new FinanceError(409, "This flag is already open");
  return flagRow(rows[0]);
}

// ── Background: hourly checks, daily digest ──────────────────────────────────────────

async function digest(userId: string) {
  const s = await getCheckSettings(userId);
  if (!s.digest) return false;
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const { rows: open } = await utcQuery(pool, `SELECT rule, title, first_seen_at FROM finance_flags WHERE user_id = $1 AND status = 'open' ORDER BY first_seen_at DESC`, [userId]);
  if (!open.length) return false;
  const { rowCount } = await utcQuery(pool,
    `INSERT INTO finance_scheduled_sends (user_id, kind, ref, period) VALUES ($1, 'checks_digest', '', $2) ON CONFLICT DO NOTHING`, [userId, todayIn(zone)]);
  if (!rowCount) return false;
  const fresh = open.filter((f) => Date.now() - new Date(f.first_seen_at).getTime() < 86_400_000).length;
  const byRule = Object.entries(open.reduce<Record<string, number>>((m, f) => ({ ...m, [f.rule]: (m[f.rule] ?? 0) + 1 }), {}))
    .map(([r, n]) => `${CHECK_RULE_LABEL[r as CheckRule] ?? r}: ${n}`).join(", ");
  const title = `${open.length} finance check${open.length === 1 ? "" : "s"} need a look${fresh ? ` (${fresh} new)` : ""}`;
  await NotificationService.create({ userId, type: "finance", title, message: byRule, link: "/app/finance/checks", priority: fresh ? 1 : 0 }).catch(() => {});
  const { rows: u } = await utcQuery(pool, `SELECT email FROM users WHERE id = $1`, [userId]);
  if (u[0]?.email) {
    const shown = open.slice(0, 20);
    const brand = await getEmailBrand();
    const body = renderEmail(brand, {
      preheader: byRule,
      reason: "the daily finance checks digest is on for your account.",
      body: [
        heading(title),
        paragraph(byRule, { muted: true }),
        list(shown.map((f) => String(f.title)), { more: open.length - shown.length }),
        button("Review the checks", `${brand.baseUrl ?? ""}/app/finance/checks`),
      ],
    });
    const text = shown.map((f) => `• ${f.title}`).join("\n");
    await emailService.sendEmail(u[0].email, title, body, undefined, { text: `${byRule}\n\n${text}` }).catch(() => {});
  }
  return true;
}

export async function runAllChecks() {
  const { rows } = await utcQuery(pool, `SELECT DISTINCT user_id FROM finance_records WHERE created_at > now() - interval '400 days'
                                          UNION SELECT DISTINCT user_id FROM finance_budgets`);
  let opened = 0;
  for (const { user_id: userId } of rows) {
    try {
      if (!(await isModuleEnabled(userId, "finance"))) continue;
      opened += (await runChecks(userId)).opened;
      await digest(userId);
    } catch (e: any) {
      console.error("[Finance] checks failed:", e?.message ?? e);
    }
  }
  return opened;
}
