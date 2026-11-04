/**
 * FIN-02: supplier invoices and receipts, read by the AI and recorded in the ledger.
 *
 *   in       a booked supplier's photo / PDF on WhatsApp (supplier-inbound.ts), an email forwarded
 *            to the account's invoice address (webhook below), or an upload on Finance → Invoices
 *   read     OpenAI vision for photos; PDFs by their text (scanned ones by OCR, chat-ocr.ts) — then
 *            supplier, invoice number, dates, currency, subtotal, tax, total, lines, any "#12"
 *   match    supplier (the WhatsApp sender, the email sender, else the name), ticket (given, "#12",
 *            else the supplier's latest job), and the approved expense for that supplier and ticket
 *   record   an invoice record following that expense (FIN-01), the file attached, the invoice
 *            number as its reference. A total different from the approved one is recorded and
 *            FLAGGED (ticket alert + notification). Unsure readings, sums that don't add up, no
 *            supplier / expense found, or an invoice with a different total already there → the
 *            review queue, where a person corrects and records it, or discards it.
 * Not an invoice (a photo of the finished work) → kept as "not an invoice", nothing recorded.
 */
import { z } from "zod";
import { PDFParse } from "pdf-parse";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { NotificationService } from "../services/notification-service";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { getOpenAIBaseUrl, getOpenAIKey } from "../modules/chat/chat-text";
import { ocrPdfViaEmbeddedImages } from "../modules/chat/chat-ocr";
import { FileError, type StoredFile } from "../files/private-files";
import { FinanceError, createRecord, getRecord, updateRecord, type FinanceActor } from "./records";
import { adoptFinanceFile, attachStoredFile, financeFiles } from "./attachments";
import { DOCUMENT_STATUS_LABEL, blocksRecording, invoiceIssues, ledgerAmounts, normalizeReading, type DocumentStatus, type InvoiceReading } from "@shared/finance-documents";

const SYSTEM: FinanceActor = { type: "system" };
const AI: FinanceActor = { type: "ai" };
const MODEL = process.env.OPENAI_INVOICE_MODEL || process.env.OPENAI_OCR_MODEL || "gpt-4o-mini";
const money = (n: number, c: string) => `${c} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type DocumentRow = {
  id: string; user_id: string; source: string; sender: string | null; file: StoredFile; status: DocumentStatus; extracted: InvoiceReading | null;
  confidence: number | null; issues: string[]; supplier_id: string | null; ticket_id: string | null; expense_id: string | null; record_id: string | null;
  error: string | null; created_at: Date; updated_at: Date;
};

export async function getDocument(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new FinanceError(404, "Document not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM finance_documents WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new FinanceError(404, "Document not found");
  return rows[0] as DocumentRow;
}

export async function documentView(userId: string, d: DocumentRow) {
  const { rows } = await utcQuery(pool,
    `SELECT (SELECT name FROM suppliers WHERE id = $1) AS supplier_name, (SELECT number FROM maintenance_tickets WHERE id = $2) AS ticket_number,
            (SELECT total FROM finance_records WHERE id = $3) AS expense_total, (SELECT number FROM finance_records WHERE id = $4) AS record_number`,
    [d.supplier_id, d.ticket_id, d.expense_id, d.record_id]);
  return {
    id: d.id, source: d.source, sender: d.sender, file: d.file, status: d.status, statusLabel: DOCUMENT_STATUS_LABEL[d.status] ?? d.status,
    reading: d.extracted, confidence: d.confidence, issues: d.issues ?? [], error: d.error,
    supplierId: d.supplier_id, supplierName: rows[0]?.supplier_name ?? null, ticketId: d.ticket_id, ticketNumber: rows[0]?.ticket_number ?? null,
    expenseId: d.expense_id, expenseTotal: rows[0]?.expense_total == null ? null : Number(rows[0].expense_total),
    recordId: d.record_id, recordNumber: rows[0]?.record_number ?? null, createdAt: d.created_at,
  };
}

export async function listDocuments(userId: string, status?: string) {
  const filter = status === "all" ? "" : status ? "AND status = $2" : "AND status IN ('needs_review', 'processing', 'failed')";
  const { rows } = await utcQuery(pool, `SELECT * FROM finance_documents WHERE user_id = $1 ${filter} ORDER BY created_at DESC LIMIT 200`,
    status && status !== "all" ? [userId, status] : [userId]);
  return Promise.all((rows as DocumentRow[]).map((d) => documentView(userId, d)));
}

// ── Reading ──────────────────────────────────────────────────────────────────────────

const PROMPT = `You read supplier invoices and receipts for a property manager. Answer JSON only:
{"isInvoice": boolean (false for photos of work, chats, anything that is not a bill or receipt),
 "supplierName": string|null, "invoiceNumber": string|null, "invoiceDate": "YYYY-MM-DD"|null, "dueDate": "YYYY-MM-DD"|null,
 "currency": 3-letter code|null, "subtotal": number|null (before tax), "tax": number|null, "total": number|null (amount due),
 "lines": [{"description": string, "quantity": number|null, "amount": number|null}],
 "ticketRef": number|null (a job / ticket number like "#12" if printed), "confidence": number 0-1 (how sure you are of the total and supplier)}`;

async function ask(content: unknown): Promise<InvoiceReading> {
  const key = getOpenAIKey();
  if (!key) throw new Error("The AI is not configured (OPENAI_API_KEY)");
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({ model: MODEL, temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "system", content: PROMPT }, { role: "user", content }] }),
  });
  if (!res.ok) throw new Error(`The AI could not read it (${res.status})`);
  const json: any = await res.json();
  return normalizeReading(JSON.parse(json?.choices?.[0]?.message?.content ?? "{}"));
}

async function pdfText(data: Buffer) {
  const parser = new PDFParse({ data });
  try {
    const out: any = await parser.getText();
    return String(out?.text ?? "").trim();
  } finally {
    await parser.destroy?.();
  }
}

/** Reads the file: photos with vision; PDFs by their text, or by OCR when scanned. */
export async function readInvoice(data: Buffer, mime: string): Promise<InvoiceReading> {
  if (mime.startsWith("image/")) {
    return ask([{ type: "text", text: "Read this invoice or receipt." }, { type: "image_url", image_url: { url: `data:${mime};base64,${data.toString("base64")}`, detail: "high" } }]);
  }
  let text = await pdfText(data).catch(() => "");
  if (text.length < 40) text = await ocrPdfViaEmbeddedImages(data);
  return ask(`Invoice text:\n${text.slice(0, 12000)}`);
}

// ── Matching ─────────────────────────────────────────────────────────────────────────

const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

async function matchSupplier(userId: string, d: DocumentRow, r: InvoiceReading) {
  if (d.supplier_id) return d.supplier_id;
  if (d.sender) {
    const phone = digits(d.sender);
    const { rows } = await utcQuery(pool,
      `SELECT id FROM suppliers WHERE user_id = $1 AND archived_at IS NULL AND (lower(email) = lower($2)
         OR ($3 <> '' AND length($3) >= 8 AND (regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g') = $3 OR regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = $3)))
       LIMIT 1`, [userId, d.sender.trim(), phone]);
    if (rows[0]) return rows[0].id as string;
  }
  if (r.supplierName) {
    const { rows } = await utcQuery(pool,
      `SELECT id FROM suppliers WHERE user_id = $1 AND archived_at IS NULL AND (lower(name) = lower($2) OR lower($2) LIKE '%' || lower(name) || '%' OR lower(name) LIKE '%' || lower($2) || '%')
       ORDER BY (lower(name) = lower($2)) DESC, length(name) DESC LIMIT 1`, [userId, r.supplierName]);
    if (rows[0]) return rows[0].id as string;
  }
  return null;
}

/** The ticket: given, the "#12" printed on it, else the supplier's latest job with an approved cost not yet invoiced. */
async function matchTicket(userId: string, d: DocumentRow, r: InvoiceReading, supplierId: string | null) {
  if (d.ticket_id) return d.ticket_id;
  if (r.ticketRef) {
    const { rows } = await utcQuery(pool, `SELECT id FROM maintenance_tickets WHERE user_id = $1 AND number = $2`, [userId, r.ticketRef]);
    if (rows[0]) return rows[0].id as string;
  }
  if (!supplierId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT e.ticket_id FROM finance_records e WHERE e.user_id = $1 AND e.supplier_id = $2 AND e.type = 'expense' AND e.ticket_id IS NOT NULL
       AND e.status IN ('approved', 'invoiced', 'paid')
     ORDER BY (NOT EXISTS (SELECT 1 FROM finance_records i WHERE i.parent_id = e.id AND i.type = 'invoice' AND i.status <> 'void')) DESC, e.created_at DESC LIMIT 1`,
    [userId, supplierId]);
  return (rows[0]?.ticket_id as string | undefined) ?? null;
}

async function matchExpense(userId: string, ticketId: string | null, supplierId: string | null) {
  if (!ticketId || !supplierId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT id, total, currency FROM finance_records WHERE user_id = $1 AND ticket_id = $2 AND supplier_id = $3 AND type = 'expense'
       AND status IN ('approved', 'invoiced', 'paid') ORDER BY created_at DESC LIMIT 1`, [userId, ticketId, supplierId]);
  return rows[0] ? { id: rows[0].id as string, total: Number(rows[0].total), currency: rows[0].currency as string } : null;
}

// ── Recording ────────────────────────────────────────────────────────────────────────

async function setDoc(id: string, fields: Partial<Record<"status" | "issues" | "supplier_id" | "ticket_id" | "expense_id" | "record_id" | "error" | "extracted" | "confidence" | "reviewed_by", unknown>>) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}${k === "extracted" ? "::jsonb" : ""}`);
  await utcQuery(pool, `UPDATE finance_documents SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
    [id, ...keys.map((k) => (k === "extracted" ? JSON.stringify((fields as any)[k]) : (fields as any)[k]))]);
}

/** Tells the ticket (and the host) about a price different from the approved one. */
async function flagMismatch(userId: string, ticketId: string | null, issue: string, recordId: string) {
  if (ticketId) {
    const { rows } = await utcQuery(pool, `SELECT number FROM maintenance_tickets WHERE id = $1`, [ticketId]);
    await utcQuery(pool,
      `INSERT INTO maintenance_ticket_events (ticket_id, user_id, type, message, data, actor_type, actor_label) VALUES ($1, $2, 'alert', $3, $4, 'ai', 'AI')`,
      [ticketId, userId, `Supplier invoice: ${issue}`, JSON.stringify({ recordId })]);
    await NotificationService.create({ userId, type: "maintenance_ticket", priority: 1, title: `Invoice differs from the approved cost (#${rows[0]?.number ?? ""})`,
      message: issue, link: `/app/finance/${recordId}` }).catch(() => {});
  } else {
    await NotificationService.create({ userId, type: "finance", priority: 1, title: "Invoice differs from the approved cost", message: issue, link: `/app/finance/${recordId}` }).catch(() => {});
  }
}

/**
 * Records the invoice on the expense (or attaches the file to the invoice already there with the
 * same total). Returns the invoice record, or null and why when a person must decide.
 */
async function recordOnExpense(userId: string, d: DocumentRow, r: InvoiceReading, expenseId: string, ticketId: string | null, actor: FinanceActor) {
  const expense = await getRecord(userId, expenseId);
  const { rows: existing } = await utcQuery(pool,
    `SELECT id, total, reference FROM finance_records WHERE parent_id = $1 AND type = 'invoice' AND status <> 'void' ORDER BY created_at`, [expenseId]);
  const total = r.total!;
  const same = existing.find((x) => Number(x.total) === total);
  let invoiceId: string;
  if (same) {
    invoiceId = same.id;
    if (!same.reference || /^From /.test(same.reference)) await updateRecord(userId, same.id, { reference: r.invoiceNumber ?? same.reference ?? null }, actor).catch(() => {});
  } else if (existing.length) {
    return { invoice: null, why: `An invoice of ${money(Number(existing[0].total), expense.currency)} is already recorded for this job` };
  } else {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: (await getWorkspaceSettings(userId)).timezone || "UTC" }).format(new Date());
    const { amount, taxRate } = ledgerAmounts(r);
    const lines = r.lines.slice(0, 8).map((l) => `${l.description}${l.amount != null ? `: ${l.amount}` : ""}`).join("; ");
    const inv = await createRecord(userId, {
      type: "invoice", parentId: expenseId, amount, taxRate, reference: r.invoiceNumber, recordDate: r.invoiceDate && r.invoiceDate <= today ? r.invoiceDate : today,
      dueDate: r.dueDate ?? undefined, notes: [`Read by the AI from the supplier's ${d.source === "whatsapp" ? "WhatsApp" : d.source} (${Math.round(r.confidence * 100)}% sure)`, lines].filter(Boolean).join("\n").slice(0, 4000),
    }, actor);
    invoiceId = inv.id;
  }
  await attachStoredFile(userId, invoiceId, d.file, actor);
  // HHO-13: the booked job shows its final cost.
  if (ticketId) {
    await utcQuery(pool,
      `UPDATE maintenance_supplier_requests SET invoice_id = coalesce(invoice_id, $3), final_amount = coalesce(final_amount, $4), updated_at = now()
       WHERE ticket_id = $1 AND supplier_id = $2 AND status = 'booked'`, [ticketId, expense.supplierId, invoiceId, total]);
  }
  return { invoice: await getRecord(userId, invoiceId), why: null };
}

/** Reads, matches and — when sure — records one document. Never throws: failures are kept on the document. */
export async function processDocument(userId: string, id: string) {
  const d = await getDocument(userId, id);
  let r: InvoiceReading;
  try {
    r = await readInvoice(await financeFiles.read(userId, d.file), d.file.mime);
  } catch (e: any) {
    await setDoc(id, { status: "failed", error: String(e?.message ?? e).slice(0, 500) });
    return getDocument(userId, id);
  }
  if (!r.isInvoice) {
    await setDoc(id, { status: "not_invoice", extracted: r, confidence: r.confidence, issues: [] });
    return getDocument(userId, id);
  }
  const supplierId = await matchSupplier(userId, d, r);
  const ticketId = await matchTicket(userId, d, r, supplierId);
  const expense = await matchExpense(userId, ticketId, supplierId);
  const issues = invoiceIssues(r, expense);
  if (!supplierId) issues.push("Supplier not recognised");
  else if (!expense) issues.push("No approved cost found for this supplier — choose the job");
  await setDoc(id, { extracted: r, confidence: r.confidence, supplier_id: supplierId, ticket_id: ticketId, expense_id: expense?.id ?? null, issues });

  if (!expense || issues.some(blocksRecording)) {
    await setDoc(id, { status: "needs_review" });
    await NotificationService.create({ userId, type: "finance", title: "An invoice needs a look", message: issues.join("; ").slice(0, 500), link: "/app/finance/invoices" }).catch(() => {});
    return getDocument(userId, id);
  }
  const { invoice, why } = await recordOnExpense(userId, await getDocument(userId, id), r, expense.id, ticketId, AI);
  if (!invoice) {
    await setDoc(id, { status: "needs_review", issues: [...issues, why!] });
    return getDocument(userId, id);
  }
  await setDoc(id, { status: "recorded", record_id: invoice.id });
  const mismatch = issues.find((i) => !blocksRecording(i));
  if (mismatch) await flagMismatch(userId, ticketId, mismatch, invoice.id);
  return getDocument(userId, id);
}

/** A new document from WhatsApp, email or an upload (file bytes not yet stored). */
export async function captureDocument(userId: string, input: { source: "whatsapp" | "email" | "upload"; sender?: string | null; data: Buffer; mime: string; name: string; supplierId?: string | null; ticketId?: string | null }) {
  const file = await adoptFinanceFile(userId, input.data, input.mime, input.name);
  return insertDocument(userId, { ...input, file });
}

export async function insertDocument(userId: string, input: { source: string; sender?: string | null; file: StoredFile; supplierId?: string | null; ticketId?: string | null }) {
  const { rows } = await utcQuery(pool,
    `INSERT INTO finance_documents (user_id, source, sender, file, supplier_id, ticket_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, input.source, input.sender ?? null, JSON.stringify(input.file), input.supplierId ?? null, input.ticketId ?? null]);
  return rows[0].id as string;
}

/** Processing in the background (WhatsApp / email: the sender is answered at once). */
export function processLater(userId: string, id: string) {
  setImmediate(() => processDocument(userId, id).catch((e) => console.error("[Finance] invoice reading failed:", e?.message ?? e)));
}

// ── Review ───────────────────────────────────────────────────────────────────────────

export const reviewInput = z.object({
  expenseId: z.string().uuid(),
  total: z.number().positive().max(1e9),
  subtotal: z.number().min(0).max(1e9).nullable().optional(),
  tax: z.number().min(0).max(1e9).nullable().optional(),
  invoiceNumber: z.string().trim().max(120).nullable().optional(),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

/** A person confirms (or corrects) the reading and the expense it belongs to. */
export async function recordReviewed(userId: string, id: string, raw: unknown, actor: FinanceActor) {
  const input = reviewInput.parse(raw);
  const d = await getDocument(userId, id);
  if (d.status === "recorded") throw new FinanceError(409, "This invoice is already recorded");
  const expense = await getRecord(userId, input.expenseId);
  if (expense.type !== "expense" || expense.status === "cancelled") throw new FinanceError(400, "Choose an approved expense");
  const base = d.extracted ?? normalizeReading({});
  const r: InvoiceReading = { ...base, isInvoice: true, total: input.total, subtotal: input.subtotal ?? null, tax: input.tax ?? null,
    invoiceNumber: input.invoiceNumber ?? base.invoiceNumber, invoiceDate: input.invoiceDate ?? base.invoiceDate, confidence: 1 };
  const { invoice, why } = await recordOnExpense(userId, d, r, expense.id, expense.ticketId, actor);
  if (!invoice) throw new FinanceError(409, why!);
  const mismatch = invoiceIssues(r, { total: expense.total, currency: expense.currency }).find((i) => !blocksRecording(i));
  await setDoc(id, { status: "recorded", record_id: invoice.id, expense_id: expense.id, supplier_id: expense.supplierId, ticket_id: expense.ticketId,
    issues: mismatch ? [mismatch] : [], reviewed_by: actor.id ?? actor.type });
  if (mismatch) await flagMismatch(userId, expense.ticketId, mismatch, invoice.id);
  return documentView(userId, await getDocument(userId, id));
}

export async function discardDocument(userId: string, id: string, actor: FinanceActor) {
  const d = await getDocument(userId, id);
  if (d.status === "recorded") throw new FinanceError(409, "This invoice is recorded; void the invoice record instead");
  await setDoc(id, { status: "discarded", reviewed_by: actor.id ?? actor.type });
  return documentView(userId, await getDocument(userId, id));
}

// ── The forwarding address ───────────────────────────────────────────────────────────

export async function inboxInfo(userId: string, rotate = false) {
  await getOrCreateWorkspace(userId);
  const { rows } = await utcQuery(pool, `SELECT finance_inbox_token FROM workspaces WHERE user_id = $1`, [userId]);
  let token = rows[0]?.finance_inbox_token as string | null;
  if (!token || rotate) {
    token = (await import("crypto")).randomBytes(12).toString("hex");
    await utcQuery(pool, `UPDATE workspaces SET finance_inbox_token = $2, updated_at = now() WHERE user_id = $1`, [userId, token]);
  }
  const domain = process.env.FINANCE_INBOX_DOMAIN;
  return {
    address: domain ? `invoices-${token}@${domain}` : null,
    webhookUrl: `${getDomain().replace(/\/$/, "")}/api/webhooks/finance-inbox/${token}`,
  };
}

const ACCEPTED = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

/**
 * An email forwarded to the invoice address, from the mail provider's inbound webhook: JSON
 * ({ from, attachments: [{ filename, contentType, content (base64) }] }) or multipart (fields
 * "from" + files). Each PDF / photo becomes a document; returns how many.
 */
export async function receiveEmail(token: string, mail: { from: string | null; files: Array<{ name: string; mime: string; data: Buffer }> }) {
  if (!/^[0-9a-f]{24}$/.test(token)) throw new FileError(404, "Unknown inbox");
  const { rows } = await utcQuery(pool, `SELECT user_id FROM workspaces WHERE finance_inbox_token = $1`, [token]);
  if (!rows[0]) throw new FileError(404, "Unknown inbox");
  const userId = rows[0].user_id as string;
  const sender = /<([^>]+)>/.exec(mail.from ?? "")?.[1] ?? mail.from?.trim() ?? null;
  let n = 0;
  for (const f of mail.files.slice(0, 10)) {
    const mime = f.mime.split(";")[0].trim().toLowerCase();
    if (!ACCEPTED.has(mime) || !f.data.length) continue;
    const id = await captureDocument(userId, { source: "email", sender, data: f.data, mime, name: f.name || "invoice" });
    processLater(userId, id);
    n++;
  }
  return n;
}

