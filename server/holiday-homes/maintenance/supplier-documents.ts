/**
 * HHO-09: a supplier's documents — trade licence, insurance, certificates, contracts — each a
 * private file (data/suppliers, SUPPLIER_FILES_DIR) with an optional expiry date. Expired and
 * soon-expiring documents are flagged on the supplier and in matching (supplier-match.ts).
 */
import type { Response } from "express";
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { privateFiles } from "../../files/private-files";
import { HolidayHomesError } from "../properties";
import { DOCUMENT_KINDS, documentState } from "@shared/suppliers";
import type { FinanceAttachment as StoredFile } from "@shared/schema";
import { getSupplier } from "./suppliers";

const store = privateFiles("suppliers", "SUPPLIER_FILES_DIR");
const MAX_DOCUMENTS = 20;

const docInput = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable().optional().or(z.literal("").transform(() => null)),
});

const todayIn = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());

export async function listDocuments(userId: string, supplierId: string) {
  await getSupplier(userId, supplierId);
  const { rows } = await utcQuery(pool,
    `SELECT d.id, d.kind, d.file, d.expires_on::text AS expires_on, d.created_at, coalesce(u.timezone, 'UTC') AS zone
     FROM supplier_documents d JOIN users u ON u.id = d.user_id WHERE d.supplier_id = $1 AND d.user_id = $2 ORDER BY d.created_at DESC`, [supplierId, userId]);
  return rows.map((r) => ({
    id: r.id as string, kind: r.kind as string, file: r.file as StoredFile, expiresOn: r.expires_on as string | null,
    state: documentState(r.expires_on, todayIn(r.zone)), createdAt: r.created_at as Date,
  }));
}

/** The upload middleware: checks the supplier first, then accepts one file named "file". */
export function receiveDocument() {
  return store.receive(async (req) => {
    await getSupplier(req.userId!, req.params.id);
    const { rows } = await utcQuery(pool, `SELECT count(*)::int AS n FROM supplier_documents WHERE supplier_id = $1`, [req.params.id]);
    if (rows[0].n >= MAX_DOCUMENTS) throw new HolidayHomesError(400, `A supplier can keep up to ${MAX_DOCUMENTS} documents`);
  });
}

/** Records the uploaded file (already on disk) with its kind and expiry. */
export async function addDocument(userId: string, supplierId: string, file: Express.Multer.File | undefined, raw: unknown) {
  const parsed = docInput.safeParse(raw);
  if (!parsed.success) {
    store.discardUpload(file);
    throw new HolidayHomesError(400, parsed.error.errors.map((e) => e.message).join("; "));
  }
  const stored = store.describe(file);
  const { rows } = await utcQuery(pool,
    `INSERT INTO supplier_documents (user_id, supplier_id, kind, file, expires_on) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING id`,
    [userId, supplierId, parsed.data.kind, JSON.stringify(stored), parsed.data.expiresOn ?? null]);
  return (await listDocuments(userId, supplierId)).find((d) => d.id === rows[0].id)!;
}

async function documentOf(userId: string, supplierId: string, docId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(docId)) throw new HolidayHomesError(404, "Document not found");
  const { rows } = await utcQuery(pool, `SELECT file FROM supplier_documents WHERE id = $1 AND supplier_id = $2 AND user_id = $3`, [docId, supplierId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Document not found");
  return rows[0].file as StoredFile;
}

export async function sendDocument(userId: string, supplierId: string, docId: string, res: Response) {
  store.send(userId, await documentOf(userId, supplierId, docId), res);
}

export async function removeDocument(userId: string, supplierId: string, docId: string) {
  const file = await documentOf(userId, supplierId, docId);
  await utcQuery(pool, `DELETE FROM supplier_documents WHERE id = $1 AND user_id = $2`, [docId, userId]);
  store.discard(userId, file);
}
