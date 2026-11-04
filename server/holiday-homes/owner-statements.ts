/**
 * HHO-17: an owner's monthly statement — for their properties, from the FIN-01 ledger through the
 * same entries as the FIN-04 reports (so it reconciles with them by construction):
 *
 *   bookings     revenue received (booking revenue, income invoices, minus refunds), with what the
 *                guest paid when known
 *   fee          the management fee from the owner's terms (percentage of gross / net, per booking,
 *                or per month)
 *   expenses     costs on their properties (repairs at the invoiced amount, bills), with invoices
 *   net payout   revenue − fee − expenses, per currency
 *
 * Also as a PDF (pdfkit), for the host, the owner portal and the monthly email.
 */
import PDFDocument from "pdfkit";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { HolidayHomesError } from "./properties";
import { reportEntries } from "../finance/reports";
import { categoryLabel, managementFee, monthRange, round2, type OwnerFee, type StatementBooking } from "@shared/finance-reports";

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function getOwner(userId: string, ownerId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new HolidayHomesError(404, "Owner not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM property_owners WHERE id = $1 AND user_id = $2`, [ownerId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Owner not found");
  return rows[0];
}

export async function ownerStatement(userId: string, ownerId: string, month: string) {
  if (!MONTH.test(month)) throw new HolidayHomesError(400, "Month is YYYY-MM");
  const owner = await getOwner(userId, ownerId);
  const { rows: props } = await utcQuery(pool, `SELECT id, name FROM properties WHERE user_id = $1 AND owner_id = $2 ORDER BY name`, [userId, ownerId]);
  const { from, to } = monthRange(month);
  const entries = props.length ? await reportEntries(userId, { from, to, propertyIds: props.map((p) => p.id) }) : [];
  const resIds = entries.map((e) => e.reservationId).filter((x): x is string => Boolean(x));
  const { rows: res } = resIds.length
    ? await utcQuery(pool, `SELECT id, total_amount, guest_name, check_in::text AS check_in, check_out::text AS check_out FROM reservations WHERE id = ANY($1::varchar[])`, [resIds])
    : { rows: [] as any[] };
  const byRes = new Map(res.map((r) => [r.id, r]));
  // Invoices / receipts behind each cost (the expense's invoices, or the bill itself).
  const costIds = entries.filter((e) => e.kind === "cost").map((e) => e.recordId);
  const { rows: files } = costIds.length
    ? await utcQuery(pool,
      `SELECT coalesce(f.parent_id, f.id) AS cost_id, f.id AS record_id, a AS file
       FROM finance_records f, jsonb_array_elements(f.attachments) a
       WHERE (f.id = ANY($1::varchar[]) OR (f.parent_id = ANY($1::varchar[]) AND f.type = 'invoice' AND f.status <> 'void'))`, [costIds])
    : { rows: [] as any[] };
  const fee: OwnerFee = { feeType: owner.fee_type, feeValue: Number(owner.fee_value), feeBasis: owner.fee_basis };

  const currencies = [...new Set(entries.map((e) => e.currency))].sort();
  const sections = currencies.map((currency) => {
    const mine = entries.filter((e) => e.currency === currency);
    const bookings: Array<StatementBooking & { propertyName: string | null }> = mine.filter((e) => e.kind === "revenue").map((e) => {
      const r = e.reservationId ? byRes.get(e.reservationId) : null;
      return {
        recordId: e.recordId, reservationId: e.reservationId, date: e.date, net: e.amount, propertyName: e.propertyName,
        gross: r?.total_amount != null ? Number(r.total_amount) : null,
        label: r ? `${r.guest_name ?? "Guest"}, ${r.check_in} → ${r.check_out}` : e.description,
      };
    });
    const expenses = mine.filter((e) => e.kind === "cost").map((e) => ({
      recordId: e.recordId, date: e.date, description: e.description, supplierName: e.supplierName, category: categoryLabel(e.category),
      propertyName: e.propertyName, amount: e.amount, ticketId: e.ticketId,
      files: files.filter((f) => f.cost_id === e.recordId).map((f) => ({ recordId: f.record_id as string, ...(f.file as { id: string; name: string; mime: string }) })),
    }));
    const revenue = round2(bookings.reduce((s, b) => s + b.net, 0));
    const managementFeeAmount = managementFee(fee, bookings, mine.length > 0);
    const expenseTotal = round2(expenses.reduce((s, x) => s + x.amount, 0));
    return { currency, bookings, revenue, fee: managementFeeAmount, expenses, expenseTotal, net: round2(revenue - managementFeeAmount - expenseTotal) };
  });
  const { rows: biz } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return {
    business: (biz[0]?.name as string) ?? "", month, from, to,
    owner: { id: owner.id as string, name: owner.name as string, email: owner.email as string | null },
    terms: fee, properties: props.map((p) => ({ id: p.id as string, name: p.name as string })), sections,
  };
}
export type OwnerStatement = Awaited<ReturnType<typeof ownerStatement>>;

const fmt = (n: number, c: string) => `${c} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONTH_NAME = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const FEE_TEXT: Record<string, (v: number) => string> = {
  percentage: (v) => `${v}% of bookings`, fixed_per_booking: (v) => `${v} per booking`, fixed_monthly: (v) => `${v} per month`,
};

export function statementPdf(s: OwnerStatement): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: `Owner statement ${s.month} — ${s.owner.name}` } });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const W = doc.page.width - 96;
    const line = () => { doc.moveTo(48, doc.y + 2).lineTo(48 + W, doc.y + 2).strokeColor("#cccccc").stroke(); doc.moveDown(0.5); };
    const row = (left: string, right: string, opts: { bold?: boolean; indent?: number } = {}) => {
      const y = doc.y;
      doc.font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(10);
      doc.text(left, 48 + (opts.indent ?? 0), y, { width: W - 130 - (opts.indent ?? 0) });
      const h = doc.y;
      doc.text(right, 48 + W - 130, y, { width: 130, align: "right" });
      doc.y = Math.max(h, doc.y);
    };

    doc.font("Helvetica-Bold").fontSize(18).text("Owner statement");
    doc.font("Helvetica").fontSize(11).fillColor("#444444").text(`${MONTH_NAME(s.month)} · ${s.business}`);
    doc.fillColor("#000000").moveDown(0.5);
    doc.fontSize(10).text(`Owner: ${s.owner.name}`);
    doc.text(`Properties: ${s.properties.map((p) => p.name).join(", ") || "none"}`);
    doc.text(`Management fee: ${FEE_TEXT[s.terms.feeType]?.(s.terms.feeValue) ?? "-"}${s.terms.feeType === "percentage" ? ` (${s.terms.feeBasis === "gross" ? "of what guests paid" : "of payouts"})` : ""}`);
    doc.moveDown();
    if (!s.sections.length) doc.text("No bookings or expenses this month.");
    for (const sec of s.sections) {
      if (s.sections.length > 1) doc.font("Helvetica-Bold").fontSize(12).text(sec.currency).moveDown(0.3);
      doc.font("Helvetica-Bold").fontSize(12).text("Bookings"); line();
      if (!sec.bookings.length) row("No bookings", "");
      for (const b of sec.bookings) row(`${b.date}  ${b.propertyName ?? ""} — ${b.label}${b.gross != null && b.gross !== b.net ? ` (guest paid ${fmt(b.gross, sec.currency)})` : ""}`, fmt(b.net, sec.currency), { indent: 4 });
      row("Revenue", fmt(sec.revenue, sec.currency), { bold: true });
      doc.moveDown(0.6);
      row("Management fee", `− ${fmt(sec.fee, sec.currency)}`, { bold: true });
      doc.moveDown(0.6);
      doc.font("Helvetica-Bold").fontSize(12).text("Expenses"); line();
      if (!sec.expenses.length) row("No expenses", "");
      for (const x of sec.expenses) {
        row(`${x.date}  ${x.propertyName ?? ""} — ${x.description}${x.supplierName ? ` (${x.supplierName})` : ""}${x.files.length ? ` · invoice: ${x.files.map((f) => f.name).join(", ")}` : ""}`,
          fmt(x.amount, sec.currency), { indent: 4 });
      }
      row("Expenses", `− ${fmt(sec.expenseTotal, sec.currency)}`, { bold: true });
      doc.moveDown(0.4); line();
      doc.fontSize(13);
      row("Net payout", fmt(sec.net, sec.currency), { bold: true });
      doc.moveDown(1.2);
    }
    doc.font("Helvetica").fontSize(8).fillColor("#777777")
      .text(`Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from the recorded bookings and expenses. Amounts include tax as recorded.`, 48, doc.y);
    doc.end();
  });
}
