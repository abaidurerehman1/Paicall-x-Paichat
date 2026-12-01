/**
 * AGT-04: the shared knowledge library (chat_knowledge_base + pgvector chunks) — every AI employee, chatbot and voice
 * agent reads from it.
 *
 *   Items     uploads (PDF, Word, text, images: /api/chat-platform/knowledge/upload), web pages, text, and structured
 *             entries edited as forms: FAQ, products & prices, opening hours, policies (shared/knowledge.ts).
 *   Index     a saved entry is re-indexed at once (a price change answers correctly seconds later); items left
 *             "pending" (e.g. migrated voice text) are indexed by the job.
 *   Re-crawl  web pages set to daily / weekly are fetched again and re-indexed only when the text changed.
 *   Voice     agents list items as "chat:<id>"; the voice search (server/services/rag-knowledge.ts) also maps their
 *             old voice items to the migrated library items (legacy_voice_id).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import {
  KnowledgeInputError, KNOWLEDGE_KINDS, normalizeStructured, refreshDue, structuredText, textHash, type Structured,
} from "@shared/knowledge";

const JOB_MS = Math.max(Number(process.env.KNOWLEDGE_JOB_MS) || 60_000, 1000);

export class KnowledgeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;

async function chatKnowledge() {
  return import("../modules/chat/chat-knowledge");
}

/** The library with where each item is used (AI employees, chatbots, voice agents). */
export async function listLibrary(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT k.id, k.file_name, k.file_type, k.kind, k.status, k.source_url, k.refresh, k.refreshed_at, k.structured, k.legacy_voice_id,
            k.created_at, k.updated_at, (SELECT count(*)::int FROM chat_knowledge_chunks c WHERE c.knowledge_id = k.id) AS chunks,
            coalesce((SELECT json_agg(json_build_object('id', e.id, 'name', e.name)) FROM ai_employees e WHERE e.user_id = k.user_id AND k.id = ANY (e.knowledge_ids)), '[]') AS employees,
            coalesce((SELECT json_agg(json_build_object('id', b.id, 'name', b.name)) FROM chat_chatbot_knowledge ck JOIN chat_chatbots b ON b.id = ck.chatbot_id WHERE ck.knowledge_id = k.id), '[]') AS chatbots,
            coalesce((SELECT json_agg(json_build_object('id', a.id, 'name', a.name)) FROM agents a WHERE a.user_id = k.user_id
                        AND (('chat:' || k.id) = ANY (a.knowledge_base_ids) OR (k.legacy_voice_id IS NOT NULL AND k.legacy_voice_id = ANY (a.knowledge_base_ids)))), '[]') AS agents
     FROM chat_knowledge_base k WHERE k.user_id = $1 ORDER BY k.updated_at DESC`, [userId]);
  return rows.map((r) => ({
    id: r.id, name: r.file_name, fileType: r.file_type, kind: r.kind, status: r.status, sourceUrl: r.source_url, refresh: r.refresh,
    refreshedAt: r.refreshed_at, structured: r.structured, migratedFromVoice: Boolean(r.legacy_voice_id), legacyVoiceId: r.legacy_voice_id ?? null, chunks: r.chunks,
    usedBy: { employees: r.employees, chatbots: r.chatbots, agents: r.agents },
    createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}

async function own(userId: string, id: string) {
  if (!ID.test(id)) throw new KnowledgeError(404, "Knowledge item not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM chat_knowledge_base WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new KnowledgeError(404, "Knowledge item not found");
  return rows[0];
}

const parse = (kind: unknown, raw: unknown): Structured => {
  try {
    return normalizeStructured(kind, raw);
  } catch (e) {
    if (e instanceof KnowledgeInputError) throw new KnowledgeError(400, e.message);
    throw e;
  }
};

/** Indexes an item now: structured entries as their text, web pages fetched again. Returns the item. */
async function index(userId: string, id: string, title: string, s: Structured) {
  const { processKnowledge, extractTextFromUrl } = await chatKnowledge();
  try {
    if (s.kind === "website") {
      const text = await extractTextFromUrl(s.url);
      await processKnowledge({ knowledgeId: id, userId, type: "text", content: text });
      await utcQuery(pool, `UPDATE chat_knowledge_base SET content_hash = $2, refreshed_at = now() WHERE id = $1`, [id, textHash(text)]);
    } else {
      const text = structuredText(title, s);
      await processKnowledge({ knowledgeId: id, userId, type: "text", content: text });
      await utcQuery(pool, `UPDATE chat_knowledge_base SET content_hash = $2 WHERE id = $1`, [id, textHash(text)]);
    }
  } catch (e: any) {
    // The item stays (status "failed") so the owner sees why; the old chunks were kept by processKnowledge.
    throw new KnowledgeError(422, `Saved, but it could not be indexed: ${String(e?.message ?? e).slice(0, 200)}`);
  }
}

export async function createItem(userId: string, raw: any) {
  const kind = raw?.kind;
  if (!(KNOWLEDGE_KINDS as readonly string[]).includes(kind) || kind === "document") throw new KnowledgeError(400, "Upload documents as files; choose another kind here");
  const s = parse(kind, raw?.structured ?? raw);
  const title = String(raw?.name ?? "").trim().slice(0, 200) || (s.kind === "website" ? new URL(s.url).host : "Knowledge");
  const { rows } = await utcQuery(pool,
    `INSERT INTO chat_knowledge_base (user_id, file_name, file_type, file_url, status, kind, structured, source_url, refresh)
     VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8) RETURNING id`,
    [userId, title, s.kind === "website" ? "URL" : "TEXT", s.kind === "website" ? s.url : null, s.kind, JSON.stringify(s),
      s.kind === "website" ? s.url : null, s.kind === "website" ? s.refresh : "off"]);
  await index(userId, rows[0].id, title, s);
  return (await listLibrary(userId)).find((x) => x.id === rows[0].id);
}

/** Saves a structured entry (or a web page's address / re-crawl) and re-indexes it at once. */
export async function updateItem(userId: string, id: string, raw: any) {
  const item = await own(userId, id);
  if (!item.structured && item.kind !== "website") {
    if (raw?.name === undefined) throw new KnowledgeError(400, "Only the name of an uploaded document can change; upload a new version instead");
  }
  const title = raw?.name === undefined ? item.file_name : String(raw.name).trim().slice(0, 200) || item.file_name;
  if (item.structured || item.kind === "website") {
    const s = parse(item.kind, raw?.structured ?? { ...(item.structured ?? {}), url: item.source_url, refresh: item.refresh, ...raw });
    await utcQuery(pool,
      `UPDATE chat_knowledge_base SET file_name = $2, structured = $3, source_url = $4, file_url = coalesce($4, file_url), refresh = $5, updated_at = now() WHERE id = $1`,
      [id, title, JSON.stringify(s), s.kind === "website" ? s.url : null, s.kind === "website" ? s.refresh : "off"]);
    await index(userId, id, title, s);
  } else {
    await utcQuery(pool, `UPDATE chat_knowledge_base SET file_name = $2, updated_at = now() WHERE id = $1`, [id, title]);
  }
  return (await listLibrary(userId)).find((x) => x.id === id);
}

/** Re-index an item now (a document is processed again from its file). */
export async function reindexItem(userId: string, id: string) {
  const item = await own(userId, id);
  if (item.structured) return updateItem(userId, id, {});
  const { processKnowledge } = await chatKnowledge();
  try {
    if (item.file_url && item.file_type !== "URL" && item.file_type !== "TEXT") await processKnowledge({ knowledgeId: id, userId, type: "document" });
    else if (item.source_url || item.file_type === "URL") await processKnowledge({ knowledgeId: id, userId, type: "url", url: item.source_url ?? item.file_url });
    else await processKnowledge({ knowledgeId: id, userId, type: "text", content: item.source_content ?? "" });
  } catch (e: any) {
    throw new KnowledgeError(422, `It could not be indexed: ${String(e?.message ?? e).slice(0, 200)}`);
  }
  await utcQuery(pool, `UPDATE chat_knowledge_base SET updated_at = now() WHERE id = $1`, [id]);
  return (await listLibrary(userId)).find((x) => x.id === id);
}

/** Deletes an item everywhere: chunks, chatbot links, employees' and voice agents' lists. */
export async function deleteItem(userId: string, id: string) {
  const item = await own(userId, id);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE ai_employees SET knowledge_ids = array_remove(knowledge_ids, $2), updated_at = now() WHERE user_id = $1 AND $2 = ANY (knowledge_ids)`, [userId, id]);
    await client.query(`UPDATE agents SET knowledge_base_ids = array_remove(knowledge_base_ids, $2) WHERE user_id = $1 AND $2 = ANY (knowledge_base_ids)`, [userId, `chat:${id}`]);
    await client.query(`DELETE FROM chat_knowledge_base WHERE id = $1 AND user_id = $2`, [id, userId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  if (item.file_url && !/^https?:\/\//i.test(item.file_url)) {
    const [{ CHAT_UPLOADS_DIR }, path, fs] = await Promise.all([chatKnowledge(), import("path"), import("fs/promises")]);
    await fs.unlink(path.join(CHAT_UPLOADS_DIR, path.basename(item.file_url))).catch(() => {});
  }
  return { id };
}

// ── Job: pending items, web page re-crawls ───────────────────────────────────────────

export async function runKnowledgeJob() {
  const { processKnowledge, extractTextFromUrl } = await chatKnowledge();
  // Migrated or interrupted items with text but no index.
  const { rows: pending } = await utcQuery(pool,
    `SELECT id, user_id, file_name, kind, structured, source_content FROM chat_knowledge_base
     WHERE status = 'pending' AND (structured IS NOT NULL OR coalesce(source_content, '') <> '') AND updated_at < now() - interval '1 minute'
     ORDER BY updated_at LIMIT 10`);
  for (const k of pending) {
    try {
      const content = k.structured ? structuredText(k.file_name, normalizeStructured(k.kind, k.structured)) : String(k.source_content);
      await processKnowledge({ knowledgeId: k.id, userId: k.user_id, type: "text", content });
    } catch (e: any) {
      console.warn(`[Knowledge] ${k.id} not indexed:`, e?.message ?? e);
    }
  }
  const { rows: sites } = await utcQuery(pool,
    `SELECT id, user_id, source_url, refresh, refreshed_at, content_hash FROM chat_knowledge_base
     WHERE kind = 'website' AND refresh IN ('daily', 'weekly') AND source_url IS NOT NULL ORDER BY refreshed_at NULLS FIRST LIMIT 20`);
  for (const k of sites) {
    if (!refreshDue(k.refresh, k.refreshed_at ? new Date(k.refreshed_at) : null)) continue;
    try {
      const text = await extractTextFromUrl(k.source_url);
      const hash = textHash(text);
      if (hash !== k.content_hash) await processKnowledge({ knowledgeId: k.id, userId: k.user_id, type: "text", content: text });
      await utcQuery(pool, `UPDATE chat_knowledge_base SET content_hash = $2, refreshed_at = now(), updated_at = CASE WHEN $3 THEN now() ELSE updated_at END WHERE id = $1`,
        [k.id, hash, hash !== k.content_hash]);
    } catch (e: any) {
      await utcQuery(pool, `UPDATE chat_knowledge_base SET refreshed_at = now() WHERE id = $1`, [k.id]); // try again next period
      console.warn(`[Knowledge] re-crawl of ${k.source_url} failed:`, e?.message ?? e);
    }
  }
}

let started = false;
export function startKnowledgeJob() {
  if (started) return;
  started = true;
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    // One instance at a time; the lock lives on this connection, so it is taken and released on the same one.
    const lock = await pool.connect().catch(() => null);
    try {
      if (lock && (await lock.query(`SELECT pg_try_advisory_lock(hashtext('agt04-knowledge')) AS ok`)).rows[0]?.ok) {
        try { await runKnowledgeJob(); } finally { await lock.query(`SELECT pg_advisory_unlock(hashtext('agt04-knowledge'))`).catch(() => {}); }
      }
    } catch (e) {
      console.error("[Knowledge]", e);
    } finally {
      lock?.release();
      running = false;
    }
  }, JOB_MS).unref?.();
}
