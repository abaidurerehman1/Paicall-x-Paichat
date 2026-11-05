/**
 * AGT-04: which knowledge documents answered during a call — recorded on the call in the Inbox
 * (conversation_messages.metadata.sources), the way chat answers keep theirs.
 */
import { pool } from "../db";

const CALL_TABLES = ["twilio_openai_calls", "plivo_calls", "calls", "sip_calls"];

/** Adds the documents behind a knowledge lookup to the call's sources. Never throws. */
export async function recordCallSources(callTable: string, callId: string | null | undefined, knowledgeIds: string[]) {
  if (!callId || !CALL_TABLES.includes(callTable) || !knowledgeIds.length) return;
  try {
    const chatIds = knowledgeIds.filter((k) => k.startsWith("chat:")).map((k) => k.slice(5));
    const voiceIds = knowledgeIds.filter((k) => !k.startsWith("chat:"));
    const { rows } = await pool.query<{ name: string }>(
      `SELECT DISTINCT name FROM (
         SELECT file_name AS name FROM chat_knowledge_base WHERE id = ANY ($1::varchar[])
         UNION SELECT title FROM knowledge_base WHERE id = ANY ($2::varchar[])) x WHERE coalesce(name, '') <> ''`, [chatIds, voiceIds]);
    if (!rows.length) return;
    await pool.query(
      `UPDATE conversation_messages SET metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{sources}',
         (SELECT coalesce(jsonb_agg(DISTINCT v), '[]'::jsonb) FROM jsonb_array_elements_text(coalesce(metadata -> 'sources', '[]'::jsonb) || $3::jsonb) v))
       WHERE source_type = $1 AND source_id = $2 AND kind = 'call'`, [callTable, callId, JSON.stringify(rows.map((r) => r.name))]);
  } catch (e: any) {
    console.warn("[Knowledge] call sources not recorded:", e?.message ?? e);
  }
}
