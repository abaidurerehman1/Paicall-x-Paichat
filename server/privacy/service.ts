/**
 * PLT-14: a person's data — export (JSON / CSV) and erasure across every table — and the account's retention of
 * recordings, transcripts and messages.
 *
 *   Export   everything held about one contact (and the contacts merged into it), section by section.
 *   Erase    one transaction: conversations and messages on every channel, calls (recordings deleted at ElevenLabs
 *            / Twilio where possible), leads, appointments, forms, chat, campaign contacts, CRM links… then the contact
 *            itself. Opt-outs, do-not-call entries and consent proof are kept (shared/privacy.ts ERASURE_RULES).
 *            Files (email attachments, WhatsApp media) are removed after the commit. Recorded in the audit log
 *            without personal data.
 *   Retain   hourly: recordings, transcripts and messages older than the account's periods are deleted.
 */
import fs from "fs/promises";
import path from "path";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { audit, type Actor } from "../approvals/service";
import { normalizeRetentionSettings, PrivacyInputError, retentionCutoff, type ExportSections, type RetentionSettings } from "@shared/privacy";

const FILES_ROOT = path.resolve(process.env.MESSAGE_FILES_DIR || path.join(process.cwd(), "data", "message-files"));
const MEDIA_ROOT = path.join(process.cwd(), "data", "whatsapp-media");
const CALL_TABLES = ["calls", "plivo_calls", "twilio_openai_calls", "sip_calls"] as const;
const RETENTION_JOB_MS = Math.max(Number(process.env.RETENTION_JOB_MS) || 60 * 60_000, 1000);
const RETENTION_BATCH = 500;

export class PrivacyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Tables that exist on this install (plugins add some). */
async function existing(names: string[]): Promise<Set<string>> {
  const { rows } = await pool.query(`SELECT n FROM unnest($1::text[]) n WHERE to_regclass('public.' || n) IS NOT NULL`, [names]);
  return new Set(rows.map((r) => r.n));
}

/** The contact and every contact merged into it (the same person). */
async function personIds(userId: string, contactId: string): Promise<string[]> {
  const { rows } = await utcQuery(pool,
    `SELECT id FROM global_contacts WHERE user_id = $1 AND (id = $2 OR merged_into_id = $2)`, [userId, contactId]);
  if (!rows.some((r) => r.id === contactId)) throw new PrivacyError(404, "Contact not found");
  return rows.map((r) => r.id);
}

async function addresses(userId: string, ids: string[]) {
  const { rows } = await utcQuery(pool,
    `SELECT lower(primary_email) AS v, 'email' AS t FROM global_contacts WHERE user_id = $1 AND id = ANY ($2) AND primary_email IS NOT NULL
     UNION SELECT primary_phone, 'phone' FROM global_contacts WHERE user_id = $1 AND id = ANY ($2) AND primary_phone IS NOT NULL
     UNION SELECT CASE WHEN type = 'email' THEN lower(value) ELSE value END, CASE WHEN type = 'email' THEN 'email' ELSE 'phone' END
       FROM global_contact_identities WHERE user_id = $1 AND contact_id = ANY ($2) AND type IN ('email', 'phone', 'whatsapp')`, [userId, ids]);
  return { emails: rows.filter((r) => r.t === "email").map((r) => r.v), phones: rows.filter((r) => r.t === "phone").map((r) => r.v) };
}

// ── Export ───────────────────────────────────────────────────────────────────────────

export async function exportContact(userId: string, contactId: string): Promise<{ exportedAt: string; contactId: string; sections: ExportSections }> {
  const ids = await personIds(userId, contactId);
  const have = await existing(["messaging_conversations", "messaging_messages", "reservations", "contact_memories", "campaign_replies"]);
  const q = async (sql: string, params: unknown[] = [userId, ids]) => (await utcQuery(pool, sql, params)).rows.map((r) => r.j);
  const s: ExportSections = {};
  s.contact = await q(`SELECT to_jsonb(g) AS j FROM global_contacts g WHERE user_id = $1 AND id = ANY ($2)`);
  s.identities = await q(`SELECT to_jsonb(i) AS j FROM global_contact_identities i WHERE user_id = $1 AND contact_id = ANY ($2)`);
  s.merges = await q(`SELECT to_jsonb(m) AS j FROM global_contact_merges m WHERE user_id = $1 AND (kept_contact_id = ANY ($2) OR merged_contact_id = ANY ($2))`);
  s.leads = await q(`SELECT to_jsonb(l) AS j FROM leads l WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  s.lead_activities = await q(`SELECT to_jsonb(a) AS j FROM lead_activities a JOIN leads l ON l.id = a.lead_id WHERE l.user_id = $1 AND l.global_contact_id = ANY ($2)`);
  s.lead_notes = await q(`SELECT to_jsonb(n) AS j FROM lead_notes n JOIN leads l ON l.id = n.lead_id WHERE l.user_id = $1 AND l.global_contact_id = ANY ($2)`);
  s.conversations = await q(`SELECT to_jsonb(c) AS j FROM conversations c WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  s.messages = await q(`SELECT to_jsonb(m) - 'user_id' AS j FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
                        WHERE c.user_id = $1 AND c.global_contact_id = ANY ($2) ORDER BY m.occurred_at`);
  for (const t of CALL_TABLES) s[t] = await q(`SELECT to_jsonb(t) AS j FROM ${t} t WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  s.appointments = await q(`SELECT to_jsonb(a) AS j FROM appointments a WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  s.form_submissions = await q(`SELECT to_jsonb(f) AS j FROM form_submissions f WHERE global_contact_id = ANY ($2) AND $1::text IS NOT NULL`);
  s.chat_leads = await q(`SELECT to_jsonb(c) AS j FROM chat_leads c JOIN chat_chatbots b ON b.id = c.chatbot_id WHERE b.user_id = $1 AND c.global_contact_id = ANY ($2)`);
  s.chat_messages = await q(`SELECT to_jsonb(m) AS j FROM chat_messages m JOIN chat_leads c ON c.chatbot_id = m.chatbot_id AND c.session_id = m.session_id
                             JOIN chat_chatbots b ON b.id = c.chatbot_id WHERE b.user_id = $1 AND c.global_contact_id = ANY ($2) ORDER BY m.created_at`);
  s.campaign_contacts = await q(`SELECT to_jsonb(c) AS j FROM contacts c JOIN campaigns k ON k.id = c.campaign_id WHERE k.user_id = $1 AND c.global_contact_id = ANY ($2)`);
  s.consent = await q(`SELECT to_jsonb(e) AS j FROM consent_events e WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  s.automation_runs = await q(`SELECT to_jsonb(r) AS j FROM automation_runs r WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  if (have.has("contact_memories")) s.memory = await q(`SELECT to_jsonb(m) AS j FROM contact_memories m WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  if (have.has("campaign_replies")) s.campaign_replies = await q(`SELECT to_jsonb(r) AS j FROM campaign_replies r WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
  if (have.has("reservations")) s.reservations = await q(`SELECT to_jsonb(r) AS j FROM reservations r WHERE user_id = $1 AND guest_contact_id = ANY ($2)`);
  if (have.has("messaging_conversations")) {
    s.whatsapp_conversations = await q(`SELECT to_jsonb(c) AS j FROM messaging_conversations c WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
    if (have.has("messaging_messages")) {
      s.whatsapp_messages = await q(`SELECT to_jsonb(m) AS j FROM messaging_messages m JOIN messaging_conversations c ON c.id = m.conversation_id
                                     WHERE c.user_id = $1 AND c.global_contact_id = ANY ($2) ORDER BY m.created_at`);
    }
  }
  const { emails, phones } = await addresses(userId, ids);
  s.opt_outs = await q(`SELECT to_jsonb(x) AS j FROM messaging_suppressions x WHERE user_id = $1 AND (lower(address) = ANY ($2) OR address = ANY ($3))`, [userId, emails, phones]);
  for (const k of Object.keys(s)) if (!s[k].length) delete s[k];
  return { exportedAt: new Date().toISOString(), contactId, sections: s };
}

// ── Erasure ──────────────────────────────────────────────────────────────────────────

export async function eraseContact(userId: string, contactId: string, actor: Actor) {
  const ids = await personIds(userId, contactId);
  const { emails, phones } = await addresses(userId, ids);
  const have = await existing(["messaging_conversations", "messaging_messages", "reservations", "campaign_jobs", "call_attempts", "bulk_email_messages", "messaging_email_logs", "sms_usage", "crm_links"]);

  // Recordings are deleted at the provider after the commit; collect them first.
  const recordings: any[] = [];
  for (const t of ["calls", "twilio_openai_calls"] as const) {
    const { rows } = await utcQuery(pool,
      `SELECT id, recording_url, metadata, ${t === "calls" ? "elevenlabs_conversation_id" : "NULL::text AS elevenlabs_conversation_id"}, user_id, agent_id
       FROM ${t} WHERE user_id = $1 AND global_contact_id = ANY ($2)`, [userId, ids]);
    recordings.push(...rows);
  }
  const files: string[] = [];
  const counts: Record<string, number> = {};
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const run = async (key: string, sql: string, params: unknown[] = [userId, ids]) => {
      const r = await utcQuery(client, sql, params);
      if (r.rowCount) counts[key] = (counts[key] ?? 0) + r.rowCount;
      return r.rows;
    };
    // Files referenced by the person's messages
    const { rows: atts } = await utcQuery(client,
      `SELECT a ->> 'url' AS url FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id, jsonb_array_elements(coalesce(m.attachments, '[]'::jsonb)) a
       WHERE c.user_id = $1 AND c.global_contact_id = ANY ($2) AND a ->> 'url' LIKE '/api/conversations/files/%'`, [userId, ids]);
    const fileIds = atts.map((a) => String(a.url).split("/").pop()).filter(Boolean);
    if (fileIds.length) {
      const gone = await run("files", `DELETE FROM message_files WHERE user_id = $1 AND id = ANY ($2) RETURNING path`, [userId, fileIds]);
      files.push(...gone.map((g) => path.join(FILES_ROOT, g.path)));
    }
    const leadIds = (await run("leads", `DELETE FROM leads WHERE user_id = $1 AND global_contact_id = ANY ($2) RETURNING id`)).map((r) => r.id);
    const convIds = (await utcQuery(client, `SELECT id FROM conversations WHERE user_id = $1 AND global_contact_id = ANY ($2)`, [userId, ids])).rows.map((r) => r.id);
    const callMsgIds = (await utcQuery(client, `SELECT id FROM conversation_messages WHERE conversation_id = ANY ($1) AND kind = 'call'`, [convIds])).rows.map((r) => r.id);
    await run("conversations", `DELETE FROM conversations WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
    if (have.has("messaging_conversations")) {
      if (have.has("messaging_messages")) {
        const media = await utcQuery(client,
          `SELECT m.metadata -> 'media' ->> 'file' AS f FROM messaging_messages m JOIN messaging_conversations c ON c.id = m.conversation_id
           WHERE c.user_id = $1 AND c.global_contact_id = ANY ($2) AND m.metadata -> 'media' ->> 'file' IS NOT NULL`, [userId, ids]);
        files.push(...media.rows.map((r) => path.join(MEDIA_ROOT, userId, path.basename(String(r.f)))));
      }
      await run("whatsapp_conversations", `DELETE FROM messaging_conversations WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
    }
    // Campaign contacts: sip_calls blocks their deletion (no cascade), so their calls go first.
    const campaignContactIds = (await utcQuery(client,
      `SELECT c.id FROM contacts c JOIN campaigns k ON k.id = c.campaign_id WHERE k.user_id = $1 AND c.global_contact_id = ANY ($2)`, [userId, ids])).rows.map((r) => r.id);
    for (const t of [...CALL_TABLES].reverse()) {
      await run("calls", `DELETE FROM ${t} WHERE user_id = $1 AND (global_contact_id = ANY ($2) OR contact_id = ANY ($3))`, [userId, ids, campaignContactIds]);
    }
    if (campaignContactIds.length) {
      if (have.has("campaign_jobs")) await run("campaign_jobs", `DELETE FROM campaign_jobs WHERE contact_id = ANY ($1)`, [campaignContactIds]);
      if (have.has("call_attempts")) await run("call_attempts", `DELETE FROM call_attempts WHERE user_id = $1 AND contact_id = ANY ($2)`, [userId, campaignContactIds]);
      await run("campaign_contacts", `DELETE FROM contacts WHERE id = ANY ($1)`, [campaignContactIds]);
    }
    await run("appointments", `DELETE FROM appointments WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
    await run("form_submissions", `DELETE FROM form_submissions WHERE global_contact_id = ANY ($2) AND $1::text IS NOT NULL`);
    const chats = await utcQuery(client,
      `SELECT c.id, c.chatbot_id, c.session_id FROM chat_leads c JOIN chat_chatbots b ON b.id = c.chatbot_id WHERE b.user_id = $1 AND c.global_contact_id = ANY ($2)`, [userId, ids]);
    for (const c of chats.rows) {
      if (c.session_id) await run("chat_messages", `DELETE FROM chat_messages WHERE chatbot_id = $1 AND session_id = $2`, [c.chatbot_id, c.session_id]);
    }
    if (chats.rows.length) await run("chat_leads", `DELETE FROM chat_leads WHERE id = ANY ($1)`, [chats.rows.map((c) => c.id)]);
    await run("automation_events", `DELETE FROM automation_events WHERE user_id = $1 AND global_contact_id = ANY ($2)`);
    await run("merge_history", `DELETE FROM global_contact_merges WHERE user_id = $1 AND (kept_contact_id = ANY ($2) OR merged_contact_id = ANY ($2))`);
    if (have.has("crm_links")) {
      await run("crm_links", `DELETE FROM crm_links WHERE user_id = $1 AND local_id = ANY ($2)`, [userId, [...leadIds, ...convIds, ...callMsgIds]]);
    }
    // Kept records lose the person
    if (have.has("reservations")) {
      await run("reservations_anonymised",
        `UPDATE reservations SET guest_name = 'Erased guest', guest_phone = NULL, guest_email = NULL, guest_contact_id = NULL WHERE user_id = $1 AND guest_contact_id = ANY ($2)`);
    }
    if (emails.length || phones.length) {
      if (have.has("bulk_email_messages")) await run("logs_anonymised", `UPDATE bulk_email_messages SET to_address = 'erased' WHERE user_id = $1 AND lower(to_address) = ANY ($2)`, [userId, emails]);
      if (have.has("messaging_email_logs")) await run("logs_anonymised", `UPDATE messaging_email_logs SET recipient = 'erased' WHERE user_id = $1 AND lower(recipient) = ANY ($2)`, [userId, emails]);
      if (have.has("sms_usage")) await run("logs_anonymised", `UPDATE sms_usage SET other_number = 'erased' WHERE user_id = $1 AND gc_phone_key(other_number) = ANY (SELECT gc_phone_key(p) FROM unnest($2::text[]) p)`, [userId, phones]);
    }
    await run("contacts", `DELETE FROM global_contacts WHERE user_id = $1 AND id = ANY ($2)`);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  // After the commit: files and provider recordings (best effort; the rows are already gone).
  for (const f of files) await fs.unlink(f).catch(() => {});
  let providerRecordings = 0;
  if (recordings.length) {
    const { recordingService } = await import("../services/recording-service");
    for (const r of recordings) {
      const done = await recordingService.deleteRecordingAtProvider({
        id: r.id, recordingUrl: r.recording_url, metadata: r.metadata, elevenLabsConversationId: r.elevenlabs_conversation_id, userId: r.user_id, agentId: r.agent_id,
      } as any);
      if (done.length) providerRecordings++;
    }
  }
  await audit({ userId, actor, action: "privacy.erase_contact", outcome: "done", entityType: "contact", entityId: contactId,
    data: { counts, providerRecordings } }).catch((e) => console.warn("[Privacy] audit not written:", e?.message ?? e));
  return { counts, providerRecordings };
}

// ── Retention ────────────────────────────────────────────────────────────────────────

export async function getRetention(userId: string): Promise<RetentionSettings> {
  const { rows } = await utcQuery(pool, `SELECT retention_settings FROM workspaces WHERE user_id = $1`, [userId]);
  return normalizeRetentionSettings(rows[0]?.retention_settings ?? {});
}

export async function saveRetention(userId: string, raw: unknown) {
  let next: RetentionSettings;
  try {
    next = normalizeRetentionSettings(raw, await getRetention(userId));
  } catch (e) {
    if (e instanceof PrivacyInputError) throw new PrivacyError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET retention_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

/** One account's retention pass. Returns what was removed. */
export async function applyRetention(userId: string, s: RetentionSettings, now = new Date()) {
  const out = { recordings: 0, transcripts: 0, messages: 0, files: 0 };
  const recordingsBefore = retentionCutoff(s.recordingsDays, now);
  if (recordingsBefore) {
    const { recordingService } = await import("../services/recording-service");
    for (const t of CALL_TABLES) {
      const el = t === "calls" ? "elevenlabs_conversation_id" : "NULL::text AS elevenlabs_conversation_id";
      for (;;) {
        // Each row is marked first, so a provider that can't be reached never loops: the recording is gone from here.
        const { rows } = await utcQuery(pool,
          `SELECT id, recording_url, metadata, ${el}, agent_id FROM ${t}
           WHERE user_id = $1 AND created_at < $2 AND coalesce(metadata ->> 'recordingDeletedAt', '') = ''
             AND (recording_url IS NOT NULL ${t === "calls" ? "OR elevenlabs_conversation_id IS NOT NULL" : ""} ${t === "plivo_calls" ? "OR recording_id IS NOT NULL" : ""})
           ORDER BY created_at LIMIT $3`, [userId, recordingsBefore, RETENTION_BATCH]);
        if (!rows.length) break;
        for (const r of rows) {
          if (t === "calls" || t === "twilio_openai_calls") {
            await recordingService.deleteRecordingAtProvider({
              id: r.id, recordingUrl: r.recording_url, metadata: r.metadata, elevenLabsConversationId: r.elevenlabs_conversation_id, userId, agentId: r.agent_id,
            } as any);
          }
        }
        const r = await utcQuery(pool,
          `UPDATE ${t} SET recording_url = NULL, ${t === "plivo_calls" ? "recording_id = NULL," : ""}
             metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('recordingDeletedAt', now()::text)
           WHERE id = ANY ($1)`, [rows.map((x) => x.id)]);
        out.recordings += r.rowCount ?? 0;
        if (rows.length < RETENTION_BATCH) break;
      }
    }
    await utcQuery(pool,
      `UPDATE conversation_messages SET attachments = (SELECT coalesce(jsonb_agg(a), '[]'::jsonb) FROM jsonb_array_elements(attachments) a WHERE a ->> 'type' <> 'recording')
       WHERE user_id = $1 AND kind = 'call' AND occurred_at < $2 AND attachments @> '[{"type": "recording"}]'::jsonb`, [userId, recordingsBefore]);
  }
  const transcriptsBefore = retentionCutoff(s.transcriptsDays, now);
  if (transcriptsBefore) {
    for (const t of CALL_TABLES) {
      const r = await utcQuery(pool, `UPDATE ${t} SET transcript = NULL WHERE user_id = $1 AND created_at < $2 AND transcript IS NOT NULL`, [userId, transcriptsBefore]);
      out.transcripts += r.rowCount ?? 0;
    }
    await utcQuery(pool, `UPDATE conversation_messages SET transcript = NULL WHERE user_id = $1 AND kind = 'call' AND occurred_at < $2 AND transcript IS NOT NULL`, [userId, transcriptsBefore]);
  }
  const messagesBefore = retentionCutoff(s.messagesDays, now);
  if (messagesBefore) {
    const r1 = await utcQuery(pool, `DELETE FROM conversation_messages WHERE user_id = $1 AND kind <> 'call' AND occurred_at < $2`, [userId, messagesBefore]);
    out.messages += r1.rowCount ?? 0;
    const have = await existing(["messaging_messages"]);
    if (have.has("messaging_messages")) {
      const gone = await utcQuery(pool,
        `DELETE FROM messaging_messages WHERE user_id = $1 AND created_at < $2 RETURNING metadata -> 'media' ->> 'file' AS f`, [userId, messagesBefore]);
      out.messages += gone.rowCount ?? 0;
      for (const g of gone.rows) if (g.f) { await fs.unlink(path.join(MEDIA_ROOT, userId, path.basename(String(g.f)))).catch(() => {}); out.files++; }
    }
    const r3 = await utcQuery(pool, `DELETE FROM chat_messages WHERE user_id = $1 AND created_at < $2`, [userId, messagesBefore]);
    out.messages += r3.rowCount ?? 0;
    const files = await utcQuery(pool, `DELETE FROM message_files WHERE user_id = $1 AND created_at < $2 RETURNING path`, [userId, messagesBefore]);
    for (const f of files.rows) { await fs.unlink(path.join(FILES_ROOT, f.path)).catch(() => {}); out.files++; }
  }
  return out;
}

/** Saved recordings whose call is gone (removed with its campaign, contact or account) are deleted too. */
async function sweepRecordings() {
  const { sweepOrphanRecordings } = await import("../services/recording-store");
  const removed = await sweepOrphanRecordings(async (ids) => {
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM calls WHERE id = ANY ($1)`, [ids]);
    return new Set(rows.map((r) => r.id));
  }).catch((e) => {
    console.error("[Retention] recording sweep:", e?.message ?? e);
    return 0;
  });
  if (removed) console.log(`[Retention] removed ${removed} saved recording file(s) of deleted calls`);
}

export async function runRetentionJob() {
  const lock = await pool.connect();
  try {
    const { rows: got } = await lock.query(`SELECT pg_try_advisory_lock(hashtext('plt14-retention')) AS ok`);
    if (!got[0]?.ok) return;
    try {
      const { rows } = await utcQuery(pool, `SELECT user_id, retention_settings FROM workspaces WHERE retention_settings IS NOT NULL`);
      for (const w of rows) {
        const s = normalizeRetentionSettings(w.retention_settings);
        if (!s.recordingsDays && !s.transcriptsDays && !s.messagesDays) continue;
        const out = await applyRetention(w.user_id, s).catch((e) => { console.error(`[Retention ${w.user_id}]`, e?.message ?? e); return null; });
        if (out && Object.values(out).some((n) => n > 0)) {
          await audit({ userId: w.user_id, actor: { type: "system", label: "Data retention" }, action: "privacy.retention", outcome: "done", data: out }).catch(() => {});
        }
      }
      await sweepRecordings();
    } finally {
      await lock.query(`SELECT pg_advisory_unlock(hashtext('plt14-retention'))`).catch(() => {});
    }
  } finally {
    lock.release();
  }
}

let started = false;
export function startRetentionJob() {
  if (started) return;
  started = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runRetentionJob(); } catch (e) { console.error("[Retention]", e); } finally { running = false; }
  };
  setTimeout(tick, 60_000).unref?.();
  setInterval(tick, RETENTION_JOB_MS).unref?.();
}
