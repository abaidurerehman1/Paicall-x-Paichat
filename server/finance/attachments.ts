/**
 * FIN-01: files kept with a ledger record (supplier quote, invoice PDF, receipt photo), up to
 * MAX_ATTACHMENTS per record. Storage and serving: server/files/private-files.ts
 * (FINANCE_FILES_DIR, default data/finance/).
 */
import type { Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { audit } from "../approvals/service";
import { MAX_ATTACHMENTS } from "@shared/finance";
import { privateFiles, type StoredFile } from "../files/private-files";
import { FinanceError, getRecord, type FinanceActor } from "./records";

const store = privateFiles("finance", "FINANCE_FILES_DIR");
const auditActor = (a: FinanceActor) => ({ type: a.type === "ai" ? ("ai_agent" as const) : a.type, id: a.id ?? null });

/** The upload middleware: checks the record first, then accepts one file named "file". */
export function receiveAttachment() {
  return store.receive(async (req) => {
    const rec = await getRecord(req.userId!, req.params.id);
    if (rec.attachments.length >= MAX_ATTACHMENTS) throw new FinanceError(400, `A record can keep up to ${MAX_ATTACHMENTS} files`);
  });
}

/** Records the uploaded file on the record (the file is already on disk). */
export async function addAttachment(userId: string, recordId: string, file: Express.Multer.File | undefined, actor: FinanceActor) {
  const att = store.describe(file);
  const { rowCount } = await utcQuery(pool,
    `UPDATE finance_records SET attachments = attachments || $3::jsonb, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND jsonb_array_length(attachments) < $4`,
    [recordId, userId, JSON.stringify([att]), MAX_ATTACHMENTS]);
  if (!rowCount) {
    store.discardUpload(file);
    throw new FinanceError(400, `A record can keep up to ${MAX_ATTACHMENTS} files`);
  }
  await audit({ userId, actor: auditActor(actor), action: "finance.attachment.added", outcome: "executed",
    entityType: "finance_record", entityId: recordId, data: { file: att.name, size: att.size } });
  return att;
}

/** FIN-02: stores a file that did not come through an upload (WhatsApp, email) in the finance store. */
export const adoptFinanceFile = (userId: string, data: Buffer, mime: string, name: string) => store.adopt(userId, data, mime, name);
export const financeFiles = store;

/** FIN-02: puts a file already in the finance store (an invoice the AI read) on a record. */
export async function attachStoredFile(userId: string, recordId: string, att: StoredFile, actor: FinanceActor) {
  const { rowCount } = await utcQuery(pool,
    `UPDATE finance_records SET attachments = attachments || $3::jsonb, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND jsonb_array_length(attachments) < $4 AND NOT attachments @> $5::jsonb`,
    [recordId, userId, JSON.stringify([att]), MAX_ATTACHMENTS, JSON.stringify([{ id: att.id }])]);
  if (rowCount) {
    await audit({ userId, actor: auditActor(actor), action: "finance.attachment.added", outcome: "executed",
      entityType: "finance_record", entityId: recordId, data: { file: att.name, size: att.size } });
  }
  return Boolean(rowCount);
}

export async function sendAttachment(userId: string, recordId: string, fileId: string, res: Response) {
  const rec = await getRecord(userId, recordId);
  store.send(userId, rec.attachments.find((a) => a.id === fileId), res);
}

export async function removeAttachment(userId: string, recordId: string, fileId: string, actor: FinanceActor) {
  const rec = await getRecord(userId, recordId);
  const att = rec.attachments.find((a) => a.id === fileId);
  if (!att) throw new FinanceError(404, "File not found");
  await utcQuery(pool,
    `UPDATE finance_records SET attachments = (SELECT coalesce(jsonb_agg(a), '[]'::jsonb) FROM jsonb_array_elements(attachments) a WHERE a->>'id' <> $3),
            updated_at = now() WHERE id = $1 AND user_id = $2`, [recordId, userId, fileId]);
  store.discard(userId, att);
  await audit({ userId, actor: auditActor(actor), action: "finance.attachment.removed", outcome: "executed",
    entityType: "finance_record", entityId: recordId, data: { file: att.name } });
}
