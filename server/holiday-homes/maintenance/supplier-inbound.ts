/**
 * HHO-10 / HHO-13: messages from suppliers on WhatsApp. A number in the supplier list with a quote
 * request or a booked job in play is a supplier, not a customer: the message goes to that ticket —
 * never to the customer AI — and is kept on it.
 *
 *   buttons    "sq:<request>:decline", "sj:<request>:confirm|cant" — accepted only from the
 *              supplier the request was sent to
 *   quotes     the reply is read by rules ("can come at 6pm, 350 AED"); when they find no price,
 *              by the AI (also from a quote PDF's text). Voice notes arrive already transcribed.
 *   the job    confirm / can't make it / on my way / arrived / done (+ photos, final amount); a photo
 *              or PDF from them may be their invoice: FIN-02 reads it (server/finance/documents.ts)
 *   "#12" in a message picks that job when the supplier has several.
 */
import fs from "fs/promises";
import { PDFParse } from "pdf-parse";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { getOpenAIBaseUrl, getOpenAIKey } from "../../modules/chat/chat-text";
import { getProperty, HolidayHomesError } from "../properties";
import { getTicket } from "./tickets";
import { supplierRow, type Supplier } from "./suppliers";
import { digitsOf, keepTicketFile, recordFromSupplier, sendToSupplier } from "./supplier-messages";
import { applyJobReply, getSupplierRequest, type SupplierRequestRow } from "./job";
import { applyQuote, type QuoteInput } from "./quotes";
import { captureDocument, processLater } from "../../finance/documents";
import { formatWhen, parseJobReply, parseQuoteReply, zonedInstant, type JobReply, type ParsedQuote } from "@shared/maintenance-quotes";

export type SupplierMessage = {
  userId: string;
  from: string;
  text: string;
  buttonId?: string | null;
  media?: { path: string; mimeType: string; name: string } | null;
};

const money = (amount: number, currency: string) => `${currency} ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

async function supplierByPhone(userId: string, from: string): Promise<Supplier | null> {
  const digits = digitsOf(from);
  if (digits.length < 8) return null;
  const { rows } = await utcQuery(pool,
    `SELECT s.* FROM suppliers s WHERE s.user_id = $1 AND s.archived_at IS NULL
       AND (regexp_replace(coalesce(s.whatsapp, ''), '\\D', '', 'g') = $2 OR regexp_replace(coalesce(s.phone, ''), '\\D', '', 'g') = $2)
     ORDER BY (regexp_replace(coalesce(s.whatsapp, ''), '\\D', '', 'g') = $2) DESC LIMIT 1`, [userId, digits]);
  return rows[0] ? supplierRow(rows[0]) : null;
}

/**
 * The request a message is about: the "#12" it names, else the one most recently in play. A quote
 * round closed in the last 3 days still counts, so a late reply is kept on its ticket and answered.
 */
async function activeRequest(userId: string, supplierId: string, text: string) {
  const { rows } = await utcQuery(pool,
    `SELECT r.*, t.number, q.status AS round_status
     FROM maintenance_supplier_requests r JOIN maintenance_tickets t ON t.id = r.ticket_id
       LEFT JOIN maintenance_quote_rounds q ON q.id = r.round_id
     WHERE r.user_id = $1 AND r.supplier_id = $2 AND (
       (r.status IN ('sent', 'quoted', 'no_response', 'failed') AND q.status = 'open')
       OR (r.status = 'booked' AND (t.status IN ('scheduled', 'in_progress') OR r.completed_at > now() - interval '3 days'))
       OR (r.round_id IS NOT NULL AND q.status <> 'open' AND r.status IN ('sent', 'quoted', 'no_response', 'declined', 'lost', 'failed')
           AND coalesce(q.closed_at, q.updated_at) > now() - interval '3 days'))
     ORDER BY (r.status = 'booked' OR q.status = 'open') DESC, greatest(r.updated_at, r.created_at) DESC`, [userId, supplierId]);
  const named = /#(\d+)/.exec(text)?.[1];
  return ((named && rows.find((r) => String(r.number) === named)) || rows[0] || null) as (SupplierRequestRow & { number: number; round_status: string | null }) | null;
}

async function pdfText(path: string) {
  try {
    const parser = new PDFParse({ data: await fs.readFile(path) });
    try {
      const out: any = await parser.getText();
      return String(out?.text ?? "").replace(/\s+\n/g, "\n").trim().slice(0, 4000);
    } finally {
      await parser.destroy?.();
    }
  } catch (e: any) {
    console.warn("[Suppliers] quote PDF not read:", e?.message ?? e);
    return "";
  }
}

/** When the rules find no price: the AI reads the reply (or the quote document). Null if unsure or unavailable. */
async function aiReadQuote(text: string, now: Date, zone: string): Promise<ParsedQuote | null> {
  const key = getOpenAIKey();
  if (!key || text.trim().length < 4) return null;
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(now);
  try {
    const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({
        model: "gpt-4o-mini", temperature: 0, response_format: { type: "json_object" },
        messages: [
          { role: "system", content: `A supplier (plumber, electrician, locksmith…) answered a request for a quote for a repair. It is now ${local} local time. Answer JSON {"decline": boolean, "amount": number or null (the total price they ask), "currency": 3-letter code or null, "earliest": "YYYY-MM-DD HH:mm" local time they can come or null, "inclusions": short text or null, "warranty": e.g. "3 months" or null, "validDays": number or null}. If they ask a question or the price is unclear, amount is null.` },
          { role: "user", content: text.slice(0, 4000) },
        ],
      }),
    });
    if (!res.ok) return null;
    const out = JSON.parse((await res.json())?.choices?.[0]?.message?.content ?? "{}");
    const amount = Number(out.amount);
    const m = typeof out.earliest === "string" ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(out.earliest) : null;
    const at = m ? zonedInstant(+m[1], +m[2], +m[3], +m[4], +m[5], zone) : null;
    return {
      decline: out.decline === true && !(amount > 0),
      amount: Number.isFinite(amount) && amount > 0 ? amount : null,
      currency: typeof out.currency === "string" && /^[A-Za-z]{3}$/.test(out.currency) ? out.currency.toUpperCase() : null,
      when: at ? { at: at.toISOString(), text: formatWhen(at, now, zone) } : null,
      inclusions: typeof out.inclusions === "string" ? out.inclusions.slice(0, 300) : null,
      warranty: typeof out.warranty === "string" ? out.warranty.slice(0, 120) : null,
      validDays: Number.isInteger(out.validDays) && out.validDays > 0 ? out.validDays : null,
    };
  } catch {
    return null;
  }
}

const toQuoteInput = (p: ParsedQuote): QuoteInput => ({
  decline: p.decline || undefined, amount: p.amount ?? undefined, currency: p.currency ?? undefined, earliestAt: p.when?.at ?? null, earliestText: p.when?.text ?? null,
  inclusions: p.inclusions, warranty: p.warranty, validDays: p.validDays,
});

/** A quote request's reply → quote / decline / a question back. Returns what to answer. */
async function quoteReply(r: SupplierRequestRow, text: string, extra: string, declineTapped: boolean) {
  if (declineTapped) {
    await applyQuote(r.id, { decline: true }, "rules");
    return "Thanks for letting us know.";
  }
  const t = await getTicket(r.user_id, r.ticket_id);
  const zone = (await getProperty(r.user_id, t.propertyId)).timezone || "UTC";
  const now = new Date();
  const source = [text, extra].filter(Boolean).join("\n");
  let parsed = parseQuoteReply(source, { now, timeZone: zone });
  let readBy: "rules" | "ai" = "rules";
  if (parsed.amount == null && !parsed.decline) {
    const ai = await aiReadQuote(source, now, zone);
    if (ai && (ai.amount != null || ai.decline)) { parsed = { ...ai, when: ai.when ?? parsed.when }; readBy = "ai"; }
  }
  if (parsed.decline) {
    await applyQuote(r.id, { decline: true, notes: text.slice(0, 300) || null }, readBy);
    return "Thanks for letting us know.";
  }
  if (parsed.amount != null) {
    const q = await applyQuote(r.id, toQuoteInput(parsed), readBy);
    if (q.status !== "quoted") return null;
    return `Thanks! We have your quote: ${money(q.amount, q.currency)}${parsed.when ? `, ${parsed.when.text}` : ""}. We'll let you know if you're chosen.`;
  }
  if (parsed.when) {
    await utcQuery(pool, `UPDATE maintenance_supplier_requests SET earliest_at = $2::timestamptz::timestamp, earliest_text = $3, updated_at = now() WHERE id = $1`,
      [r.id, parsed.when.at, parsed.when.text]);
    return `Thanks — ${parsed.when.text} works. What is your price for this job?`;
  }
  return `Thanks — please reply with your price and when you can come (e.g. "350 AED, today 6pm"), or NO if you can't take it.`;
}

/**
 * A WhatsApp message from a supplier. True when it belonged to a quote request or job (then
 * nothing else answers it).
 */
export async function handleSupplierMessage(m: SupplierMessage): Promise<boolean> {
  const supplier = await supplierByPhone(m.userId, m.from);
  if (!supplier) return false;

  // Buttons name their request; only the supplier it was sent to may use them.
  const tapped = /^(sq|sj):([0-9a-f-]{36}):(decline|confirm|cant)$/.exec(m.buttonId ?? "");
  let r: (SupplierRequestRow & { round_status?: string | null }) | null = null;
  if (tapped) {
    r = await getSupplierRequest(tapped[2]);
    if (!r || r.user_id !== m.userId || r.supplier_id !== supplier.id) {
      console.warn("[Suppliers] a button for another supplier's request was ignored");
      return true;
    }
  } else {
    r = await activeRequest(m.userId, supplier.id, m.text);
  }
  if (!r) return false;

  let photos = 0;
  let documentText = "";
  if (m.media) {
    try {
      const isPdf = m.media.mimeType === "application/pdf";
      const data = await fs.readFile(m.media.path);
      await keepTicketFile(m.userId, r.ticket_id, data, m.media.mimeType, m.media.name, { source: "supplier", kind: isPdf ? "document" : "photo" });
      if (isPdf) documentText = await pdfText(m.media.path);
      else photos = 1;
      // FIN-02: from a booked supplier, a photo or PDF may be their invoice — read it (in the background).
      if (r.status === "booked") {
        const docId = await captureDocument(m.userId, { source: "whatsapp", sender: m.from, data, mime: m.media.mimeType, name: m.media.name, supplierId: supplier.id, ticketId: r.ticket_id });
        processLater(m.userId, docId);
      }
    } catch (e: any) {
      console.warn("[Suppliers] file not kept:", e?.message ?? e);
    }
  }
  const shown = tapped ? `[${tapped[3] === "decline" ? "Can't take it" : tapped[3] === "cant" ? "Can't make it" : "Confirm"}]` : m.text;
  await recordFromSupplier(m.userId, r.ticket_id, supplier, `${shown}${m.media ? ` [${m.media.mimeType === "application/pdf" ? "document" : "photo"}]` : ""}`, { requestId: r.id, via: "whatsapp" });

  let reply: string | null = null;
  try {
    if (r.status === "booked") {
      const action: JobReply | null = tapped ? (tapped[3] === "cant" ? "cant_make_it" : "confirm") : parseJobReply(m.text);
      reply = await applyJobReply(r, { action, text: m.text, photos });
    } else if (!tapped && r.round_status && r.round_status !== "open") {
      reply = "Thanks — this job has already been arranged.";
    } else {
      reply = await quoteReply(r, m.text, documentText, tapped?.[3] === "decline");
    }
  } catch (e: any) {
    if (!(e instanceof HolidayHomesError)) throw e;
    reply = e.status === 409 ? "Thanks — this job has already been arranged." : null;
  }
  if (reply) {
    const t = await getTicket(m.userId, r.ticket_id);
    await sendToSupplier(m.userId, t.id, supplier, { text: reply, subject: `Job #${t.number}`, requestId: r.id, kind: "reply" }, { type: "ai" })
      .catch((e) => console.warn("[Suppliers] reply not sent:", e?.message ?? e));
  }
  return true;
}
