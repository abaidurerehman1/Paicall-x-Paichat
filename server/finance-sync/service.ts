/**
 * FIN-06: the finance sync, every FINANCE_SYNC_MS (default 60 s) for each connected Xero, QuickBooks and Google Sheets
 * account.
 *
 *   Accounting   supplier invoices (cost side) recorded from the start date are sent as bills: the supplier as a
 *                contact / vendor (linked once), the category's account, the invoice's files attached (each once). A
 *                change to the invoice updates its bill; voiding it voids (Xero) or deletes (QuickBooks) the bill.
 *                Changes are found by updated_at against each record's link, and a hash skips pushes that change
 *                nothing. A record that fails keeps its error and is retried on the next run; others go on.
 *   Sheets       a spreadsheet is created in the person's Drive on connect; when any finance record changed since the
 *                last write, the "Finance records" sheet is rewritten (so the sheet is never more than one run behind).
 *
 * One run per connection at a time (advisory lock). A refused token marks the connection broken (the owner is told).
 */
import crypto from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { ConnectionBrokenError, type ProviderContext } from "../integrations/types";
import { contextForConnection, markConnectionBroken, writeLog } from "../integrations/service";
import { sheetsBase } from "../integrations/providers/accounting";
import { ADAPTERS, AccountingError } from "./adapters";
import {
  ACCOUNTING_PROVIDERS, FINANCE_SYNC_PROVIDERS, MAX_SHEET_ROWS, SHEET_HEADERS, SHEET_TITLE, SHEETS_PROVIDER, billFor, billKey,
  defaultAccountingSettings, normalizeAccountingSettings, sheetRow, type AccountingSettings, type SheetSettings,
} from "@shared/finance-sync";

export class FinanceSyncError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const BATCH = 50;
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const today = () => new Date().toISOString().slice(0, 10);
const isAccounting = (p: string) => (ACCOUNTING_PROVIDERS as readonly string[]).includes(p);

async function state(connectionId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM finance_sync_states WHERE connection_id = $1`, [connectionId]);
  return rows[0] ?? null;
}

/** On connect: the sync's settings (accounting) or the spreadsheet (Sheets). Never fails the connection. */
export async function ensureFinanceSync(ctx: ProviderContext, provider: string) {
  if (isAccounting(provider)) {
    await utcQuery(pool,
      `INSERT INTO finance_sync_states (connection_id, user_id, provider, settings) VALUES ($1, $2, $3, $4)
       ON CONFLICT (connection_id) DO NOTHING`, [ctx.connectionId, ctx.userId, provider, JSON.stringify(defaultAccountingSettings(today()))]);
    return;
  }
  await utcQuery(pool,
    `INSERT INTO finance_sync_states (connection_id, user_id, provider, settings) VALUES ($1, $2, $3, $4) ON CONFLICT (connection_id) DO NOTHING`,
    [ctx.connectionId, ctx.userId, provider, JSON.stringify({ enabled: true, spreadsheetId: null, spreadsheetUrl: null } satisfies SheetSettings)]);
  await ensureSpreadsheet(ctx);
}

// ── Google Sheets ────────────────────────────────────────────────────────────────────

async function sheetsCall(ctx: ProviderContext, method: string, path: string, body?: unknown) {
  const res = await ctx.authorizedFetch(`${sheetsBase()}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new ConnectionBrokenError(`Google Sheets refused access (${res.status}): reconnect Google Sheets`);
  if (!res.ok) throw new AccountingError(res.status, `Google Sheets ${method} failed (${res.status}): ${String(data?.error?.message ?? "").slice(0, 300)}`);
  return data;
}

/** The account's spreadsheet, created when missing (e.g. on connect, or after it was deleted). */
async function ensureSpreadsheet(ctx: ProviderContext, recreate = false): Promise<SheetSettings> {
  const st = await state(ctx.connectionId);
  const s: SheetSettings = { enabled: true, spreadsheetId: null, spreadsheetUrl: null, ...(st?.settings ?? {}) };
  if (s.spreadsheetId && !recreate) return s;
  const { rows: ws } = await utcQuery(pool, `SELECT legal_name FROM workspaces WHERE user_id = $1`, [ctx.userId]);
  const title = `${ws[0]?.legal_name || "Business"} — finance records`;
  const made = await sheetsCall(ctx, "POST", "/v4/spreadsheets", { properties: { title }, sheets: [{ properties: { title: SHEET_TITLE, gridProperties: { frozenRowCount: 1 } } }] });
  const next = { ...s, spreadsheetId: String(made.spreadsheetId), spreadsheetUrl: String(made.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${made.spreadsheetId}`) };
  await utcQuery(pool, `UPDATE finance_sync_states SET settings = $2, last_push_at = NULL, updated_at = now() WHERE connection_id = $1`, [ctx.connectionId, JSON.stringify(next)]);
  await writeLog({ id: ctx.connectionId, user_id: ctx.userId, provider: SHEETS_PROVIDER }, "info", "finance.sheet", `Spreadsheet created: ${title}`, { spreadsheetId: next.spreadsheetId });
  return next;
}

async function sheetRows(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT r.number, to_char(r.record_date, 'YYYY-MM-DD') AS record_date, r.type, r.status, r.direction, r.description, r.category,
            s.name AS supplier, p.name AS property, r.currency, r.amount, r.tax_amount, r.total, to_char(r.due_date, 'YYYY-MM-DD') AS due_date,
            r.reference, par.number AS parent_number, jsonb_array_length(coalesce(r.attachments, '[]'::jsonb)) AS attachments,
            to_char(r.updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at
     FROM finance_records r LEFT JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN properties p ON p.id = r.property_id
     LEFT JOIN finance_records par ON par.id = r.parent_id
     WHERE r.user_id = $1 ORDER BY r.number LIMIT ${MAX_SHEET_ROWS + 1}`, [userId]);
  const out = rows.slice(0, MAX_SHEET_ROWS).map((r: any) => sheetRow({
    number: r.number, recordDate: r.record_date, type: r.type, status: r.status, direction: r.direction, description: r.description, category: r.category,
    supplier: r.supplier, property: r.property, currency: r.currency, amount: Number(r.amount), taxAmount: Number(r.tax_amount ?? 0), total: Number(r.total),
    dueDate: r.due_date, reference: r.reference, parentNumber: r.parent_number, attachments: Number(r.attachments), updatedAt: `${r.updated_at} UTC`,
  }));
  if (rows.length > MAX_SHEET_ROWS) out.push([`Only the first ${MAX_SHEET_ROWS} records are shown; export the rest from Finance → Reports.`]);
  return out;
}

async function pushSheet(ctx: ProviderContext, st: any, force: boolean): Promise<Record<string, number>> {
  let s: SheetSettings = { enabled: true, spreadsheetId: null, spreadsheetUrl: null, ...(st.settings ?? {}) };
  if (!s.enabled) return {};
  const { rows: changed } = await utcQuery(pool, `SELECT max(updated_at) AS at, count(*)::int AS n FROM finance_records WHERE user_id = $1`, [ctx.userId]);
  const lastChange: Date | null = changed[0]?.at ?? null;
  if (!force && st.last_push_at && (!lastChange || new Date(lastChange) <= new Date(st.last_push_at))) return {};
  if (!s.spreadsheetId) s = await ensureSpreadsheet(ctx);
  const started = new Date();
  const values = [SHEET_HEADERS, ...(await sheetRows(ctx.userId))];
  const range = (r: string) => encodeURIComponent(`'${SHEET_TITLE}'!${r}`);
  const write = async (id: string) => {
    await sheetsCall(ctx, "POST", `/v4/spreadsheets/${id}/values/${range("A:Z")}:clear`, {});
    await sheetsCall(ctx, "PUT", `/v4/spreadsheets/${id}/values/${range("A1")}?valueInputOption=RAW`, { range: `'${SHEET_TITLE}'!A1`, majorDimension: "ROWS", values });
  };
  try {
    await write(s.spreadsheetId!);
  } catch (e) {
    // The spreadsheet (or its sheet) was deleted: make a new one and write it.
    if (!(e instanceof AccountingError) || (e.status !== 404 && e.status !== 400)) throw e;
    s = await ensureSpreadsheet(ctx, true);
    await write(s.spreadsheetId!);
  }
  await utcQuery(pool, `UPDATE finance_sync_states SET last_push_at = $2, last_error = NULL, updated_at = now() WHERE connection_id = $1`, [ctx.connectionId, started]);
  return { rows: values.length - 1 };
}

// ── Accounting ───────────────────────────────────────────────────────────────────────

/**
 * `seenAt`: the record's updated_at as this run read it. A change made while the run was sending (e.g. a file attached
 * meanwhile) is newer than that, so the next run picks it up.
 */
async function saveLink(ctx: ProviderContext, localType: string, localId: string, v: { remoteId: string | null; remoteUrl?: string | null; hash?: string | null; attachments?: string[]; error?: string | null; seenAt?: string | null }) {
  await utcQuery(pool,
    `INSERT INTO finance_sync_links (user_id, connection_id, local_type, local_id, remote_id, remote_url, pushed_hash, attachments, last_error, synced_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamp, now()))
     ON CONFLICT (connection_id, local_type, local_id) DO UPDATE SET
       remote_id = coalesce(EXCLUDED.remote_id, finance_sync_links.remote_id), remote_url = coalesce(EXCLUDED.remote_url, finance_sync_links.remote_url),
       pushed_hash = coalesce(EXCLUDED.pushed_hash, finance_sync_links.pushed_hash), attachments = EXCLUDED.attachments,
       last_error = EXCLUDED.last_error, synced_at = EXCLUDED.synced_at`,
    [ctx.userId, ctx.connectionId, localType, localId, v.remoteId, v.remoteUrl ?? null, v.hash ?? null, v.attachments ?? [], v.error ?? null, v.seenAt ?? null]);
}

async function pushBills(ctx: ProviderContext, provider: string, settings: AccountingSettings): Promise<Record<string, number>> {
  if (!settings.enabled) return {};
  const adapter = ADAPTERS[provider];
  const { rows } = await utcQuery(pool,
    `SELECT r.id, r.number, r.reference, r.description, r.category, r.status, r.currency, r.amount, coalesce(r.tax_amount, 0) AS tax_amount, r.total,
            to_char(r.record_date, 'YYYY-MM-DD') AS record_date, to_char(r.due_date, 'YYYY-MM-DD') AS due_date, r.attachments, r.updated_at::text AS seen_at,
            s.id AS supplier_id, s.name AS supplier_name, s.email AS supplier_email,
            l.remote_id, l.pushed_hash, coalesce(l.attachments, '{}') AS pushed_files, l.last_error AS link_error
     FROM finance_records r LEFT JOIN suppliers s ON s.id = r.supplier_id
     LEFT JOIN finance_sync_links l ON l.connection_id = $2 AND l.local_type = 'bill' AND l.local_id = r.id
     WHERE r.user_id = $1 AND r.type = 'invoice' AND r.direction = 'cost' AND r.record_date >= $3::date
       AND (l.id IS NULL OR r.updated_at > l.synced_at)
       AND NOT (l.remote_id IS NULL AND r.status = 'void')
     ORDER BY r.updated_at LIMIT ${BATCH}`, [ctx.userId, ctx.connectionId, settings.fromDate]);
  const stats = { bills: 0, files: 0, voided: 0, failed: 0 };
  const contacts = new Map<string, string>();
  for (const r of rows) {
    try {
      const bill = billFor({
        id: r.id, number: r.number, reference: r.reference, description: r.description, category: r.category, status: r.status, currency: r.currency,
        amount: Number(r.amount), taxAmount: Number(r.tax_amount), total: Number(r.total), recordDate: r.record_date, dueDate: r.due_date,
        supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name, email: r.supplier_email } : null,
      }, settings);
      const h = hash(billKey(bill));
      let remoteId: string | null = r.remote_id;
      let remoteUrl: string | null = null;
      if (bill.voided) {
        if (remoteId && r.pushed_hash !== h) { await adapter.voidBill(ctx, remoteId); stats.voided++; }
        await saveLink(ctx, "bill", r.id, { remoteId, hash: h, attachments: r.pushed_files, error: null, seenAt: r.seen_at });
        continue;
      }
      if (r.pushed_hash !== h) {
        // The supplier as a contact / vendor, looked up or created once per connection.
        const supplierKey = r.supplier_id ?? `name:${bill.contactName}`;
        let contactId = contacts.get(supplierKey) ?? null;
        if (!contactId && r.supplier_id) {
          const { rows: link } = await utcQuery(pool, `SELECT remote_id FROM finance_sync_links WHERE connection_id = $1 AND local_type = 'supplier' AND local_id = $2`, [ctx.connectionId, r.supplier_id]);
          contactId = link[0]?.remote_id ?? null;
        }
        if (!contactId) {
          contactId = await adapter.findOrCreateContact(ctx, bill.contactName, bill.contactEmail);
          if (r.supplier_id) await saveLink(ctx, "supplier", r.supplier_id, { remoteId: contactId, error: null });
        }
        contacts.set(supplierKey, contactId);
        const saved = await adapter.saveBill(ctx, bill, contactId, remoteId);
        remoteId = saved.id; remoteUrl = saved.url;
        stats.bills++;
      }
      // Each file once (the invoice photo / PDF from FIN-02, or one added by hand).
      const pushed = new Set<string>(r.pushed_files ?? []);
      if (settings.sendAttachments && remoteId) {
        const { financeFiles } = await import("../finance/attachments");
        for (const f of (r.attachments ?? []) as Array<{ id: string; name: string; mime: string }>) {
          if (pushed.has(f.id)) continue;
          const bytes = await financeFiles.read(ctx.userId, f as any);
          await adapter.attach(ctx, remoteId, { name: f.name, mime: f.mime, bytes });
          pushed.add(f.id);
          stats.files++;
          // Saved after each file, so a failure later never sends one twice.
          await saveLink(ctx, "bill", r.id, { remoteId, remoteUrl, hash: h, attachments: [...pushed], error: null, seenAt: r.seen_at });
        }
      }
      await saveLink(ctx, "bill", r.id, { remoteId, remoteUrl, hash: h, attachments: [...pushed], error: null, seenAt: r.seen_at });
    } catch (e: any) {
      if (e instanceof ConnectionBrokenError) throw e;
      stats.failed++;
      const message = String(e?.message ?? e).slice(0, 1000);
      // Kept on the record's link (shown on the invoice) and retried on the next run.
      await utcQuery(pool,
        `INSERT INTO finance_sync_links (user_id, connection_id, local_type, local_id, remote_id, last_error, synced_at)
         VALUES ($1, $2, 'bill', $3, NULL, $4, '1970-01-01')
         ON CONFLICT (connection_id, local_type, local_id) DO UPDATE SET last_error = EXCLUDED.last_error, synced_at = '1970-01-01'`,
        [ctx.userId, ctx.connectionId, r.id, message]);
      if (r.link_error !== message) await writeLog({ id: ctx.connectionId, user_id: ctx.userId, provider }, "warn", "finance.bill_failed", `Invoice #${r.number}: ${message}`, { recordId: r.id });
    }
  }
  return stats;
}

// ── The job ──────────────────────────────────────────────────────────────────────────

/** One connection's run; null when another instance holds it or it isn't connected. */
export async function syncConnection(connectionId: string, opts: { force?: boolean } = {}): Promise<Record<string, number> | null> {
  const lock = await pool.connect();
  try {
    const { rows: got } = await lock.query(`SELECT pg_try_advisory_lock(hashtext('finance-sync:' || $1)) AS ok`, [connectionId]);
    if (!got[0]?.ok) return null;
    try {
      const ctx = await contextForConnection(connectionId);
      if (!ctx) return null;
      const st = await state(connectionId);
      if (!st) return null;
      try {
        const stats = isAccounting(st.provider)
          ? await pushBills(ctx, st.provider, normalizeAccountingSettings(st.settings, defaultAccountingSettings(today())))
          : await pushSheet(ctx, st, Boolean(opts.force));
        const failed = (stats.failed ?? 0) > 0;
        await utcQuery(pool, `UPDATE finance_sync_states SET last_error = $2, last_run_at = now(), updated_at = now() WHERE connection_id = $1`,
          [connectionId, failed ? `${stats.failed} record(s) could not be sent: see each invoice` : null]);
        const moved = Object.entries(stats).filter(([, v]) => v > 0);
        if (moved.length) await writeLog({ id: connectionId, user_id: ctx.userId, provider: st.provider }, failed ? "warn" : "info", "finance.sync", `Finance sync: ${moved.map(([k, v]) => `${v} ${k}`).join(", ")}`, stats);
        return stats;
      } catch (e: any) {
        const message = String(e?.message ?? e).slice(0, 1000);
        if (e instanceof ConnectionBrokenError) await markConnectionBroken(connectionId, message);
        if (st.last_error !== message) await writeLog({ id: connectionId, user_id: ctx.userId, provider: st.provider }, "warn", "finance.failed", `Finance sync failed: ${message}`);
        await utcQuery(pool, `UPDATE finance_sync_states SET last_error = $2, last_run_at = now(), updated_at = now() WHERE connection_id = $1`, [connectionId, message]);
        throw e;
      }
    } finally {
      await lock.query(`SELECT pg_advisory_unlock(hashtext('finance-sync:' || $1))`, [connectionId]).catch(() => {});
    }
  } finally {
    lock.release();
  }
}

export async function runFinanceSyncJob() {
  const { rows } = await utcQuery(pool,
    `SELECT ic.id FROM integration_connections ic JOIN finance_sync_states s ON s.connection_id = ic.id
     WHERE ic.provider = ANY ($1::text[]) AND ic.status = 'connected'`, [FINANCE_SYNC_PROVIDERS]);
  for (const r of rows) {
    await syncConnection(r.id).catch((e) => console.warn(`[Finance sync] ${r.id}:`, e?.message ?? e));
  }
}

let timer: NodeJS.Timeout | null = null;
let running = false;
export function startFinanceSyncJob() {
  if (timer) return;
  const every = Math.max(1000, Number(process.env.FINANCE_SYNC_MS) || 60_000);
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    // Caught here: an unhandled error (e.g. a database timeout) would shut the whole app down.
    try { await runFinanceSyncJob(); } catch (e: any) { console.error("[Finance sync]", e?.message ?? e); } finally { running = false; }
  }, every);
  timer.unref?.();
}

// ── API ──────────────────────────────────────────────────────────────────────────────

async function ownState(userId: string, connectionId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT s.*, ic.account_label, ic.status AS connection_status FROM finance_sync_states s JOIN integration_connections ic ON ic.id = s.connection_id
     WHERE s.connection_id = $1 AND s.user_id = $2`, [connectionId, userId]);
  if (!rows[0]) throw new FinanceSyncError(404, "Finance sync not found for this connection");
  return rows[0];
}

/** The settings dialog: settings, the tool's expense accounts (accounting), recent results. */
export async function getFinanceSync(userId: string, connectionId: string) {
  const st = await ownState(userId, connectionId);
  const base = {
    connectionId, provider: st.provider as string, account: st.account_label as string, lastRunAt: st.last_run_at, lastPushAt: st.last_push_at, lastError: st.last_error as string | null,
  };
  if (!isAccounting(st.provider)) return { ...base, settings: st.settings as SheetSettings };
  const settings = normalizeAccountingSettings(st.settings, defaultAccountingSettings(today()));
  let accounts: Array<{ code: string; name: string }> = [];
  let accountsError: string | null = null;
  const ctx = await contextForConnection(connectionId);
  if (ctx) {
    try { accounts = await ADAPTERS[st.provider].expenseAccounts(ctx); } catch (e: any) { accountsError = String(e?.message ?? e).slice(0, 300); }
  }
  const { rows: recent } = await utcQuery(pool,
    `SELECT l.local_id, l.remote_id, l.remote_url, l.last_error, l.synced_at, r.number, r.total, r.currency, r.status, cardinality(l.attachments) AS files
     FROM finance_sync_links l JOIN finance_records r ON r.id = l.local_id
     WHERE l.connection_id = $1 AND l.local_type = 'bill' ORDER BY l.synced_at DESC LIMIT 20`, [connectionId]);
  return {
    ...base, settings, accounts, accountsError,
    recent: recent.map((r: any) => ({ recordId: r.local_id, number: r.number, total: Number(r.total), currency: r.currency, status: r.status, remoteId: r.remote_id, remoteUrl: r.remote_url, files: r.files, error: r.last_error, at: r.synced_at })),
  };
}

export async function saveFinanceSync(userId: string, connectionId: string, raw: unknown) {
  const st = await ownState(userId, connectionId);
  let next: unknown;
  if (isAccounting(st.provider)) {
    next = normalizeAccountingSettings(raw, normalizeAccountingSettings(st.settings, defaultAccountingSettings(today())));
  } else {
    const r = raw && typeof raw === "object" ? (raw as any) : {};
    next = { ...(st.settings ?? {}), enabled: typeof r.enabled === "boolean" ? r.enabled : st.settings?.enabled !== false };
  }
  // A new mapping or start date applies to the invoices it covers: they are looked at again on the next run.
  await utcQuery(pool, `UPDATE finance_sync_states SET settings = $2, updated_at = now() WHERE connection_id = $1`, [connectionId, JSON.stringify(next)]);
  if (isAccounting(st.provider)) await utcQuery(pool, `UPDATE finance_sync_links SET synced_at = '1970-01-01' WHERE connection_id = $1 AND local_type = 'bill'`, [connectionId]);
  return getFinanceSync(userId, connectionId);
}

export async function syncFinanceNow(userId: string, connectionId: string) {
  await ownState(userId, connectionId);
  const stats = await syncConnection(connectionId, { force: true });
  if (stats === null) throw new FinanceSyncError(409, "A sync is already running for this connection, or it is not connected");
  return { stats, ...(await getFinanceSync(userId, connectionId)) };
}

/** Where a finance record went (shown on the record): the bill in each tool, or the error. */
export async function recordLinks(userId: string, recordId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT ic.provider, ic.account_label, l.remote_id, l.remote_url, l.last_error, l.synced_at, cardinality(l.attachments) AS files
     FROM finance_sync_links l JOIN integration_connections ic ON ic.id = l.connection_id
     WHERE l.user_id = $1 AND l.local_type = 'bill' AND l.local_id = $2`, [userId, recordId]);
  return rows.map((r: any) => ({ provider: r.provider, account: r.account_label, remoteId: r.remote_id, url: r.remote_url, files: r.files, error: r.last_error, at: r.synced_at }));
}
