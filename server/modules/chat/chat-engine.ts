/**
 * Chat platform (merged from PaiChat): retrieval-augmented chat over a chatbot's
 * knowledge, streaming (SSE in OpenAI's format) or plain JSON.
 */
import type { Response } from "express";
import { detectHandover, type HandoverReason } from "../../handover/detect";
import { chatConversation, chatState, getHandoverSettings, isAiPaused, startHandover } from "../../handover/service";
import { pool } from "../../db";
import {
  embedQuery,
  expandSearchQuery,
  getOpenAIBaseUrl,
  getOpenAIKey,
  classifySmallTalk,
  isGreetingOrSmallTalk,
  isKnowledgeInventoryQuestion,
  isOverviewQuestion,
  isProductQuoteQuestion,
  isShortFactQuestion,
  needsExactQuote,
  smallTalkReply,
  NO_CONTEXT_REPLY,
  NO_KNOWLEDGE_INSTRUCTION,
  NO_KNOWLEDGE_REMINDER,
  DOCUMENTS_REMINDER,
  CONVERSATION_HISTORY_INSTRUCTION,
  RAG_DOCS_ONLY_INSTRUCTION,
  RAG_FACT_INSTRUCTION,
  toVectorLiteral,
} from "./chat-text";
import { assertMessageQuota } from "./chat-plans";
import { runTool, toolsFor, type ToolContext } from "../../chat-tools/registry";
import { contextForConversation } from "../../memory/service";

type Chunk = { id: string; knowledge_id: string; content: string; chunk_index: number; rank: number };
export type ChatTurn = { role: string; content: string };

const SEARCH_MIN_SIMILARITY = 0.05;

/**
 * Same order as PaiChat's search_knowledge_chunks(): vector match above the threshold,
 * then a looser 0.40 vector match, then English full-text search.
 */
async function searchKnowledgeChunks(
  userId: string,
  queryText: string,
  knowledgeIds: string[] | null,
  limit: number,
  embedding: number[] | null,
): Promise<Chunk[]> {
  const cappedLimit = Math.max(1, Math.min(limit || 8, 30));
  const scope = `kc.user_id = $1 AND kb.status = 'ready' AND ($2::varchar[] IS NULL OR kc.knowledge_id = ANY($2::varchar[]))`;

  if (embedding) {
    const vector = toVectorLiteral(embedding);
    for (const threshold of [SEARCH_MIN_SIMILARITY, 0.4]) {
      const { rows } = await pool.query(
        `SELECT kc.id, kc.knowledge_id, kc.content, kc.chunk_index,
                (1.0 - (kc.embedding <=> $3::vector))::real AS rank
         FROM chat_knowledge_chunks kc
         INNER JOIN chat_knowledge_base kb ON kb.id = kc.knowledge_id
         WHERE ${scope}
           AND kc.embedding IS NOT NULL
           AND (1.0 - (kc.embedding <=> $3::vector)) >= $4
         ORDER BY kc.embedding <=> $3::vector
         LIMIT $5`,
        [userId, knowledgeIds, vector, threshold, cappedLimit],
      );
      if (rows.length) return rows;
    }
  }

  if (queryText && queryText.trim()) {
    const { rows } = await pool.query(
      `SELECT kc.id, kc.knowledge_id, kc.content, kc.chunk_index,
              ts_rank(to_tsvector('english', kc.content), plainto_tsquery('english', $3))::real AS rank
       FROM chat_knowledge_chunks kc
       INNER JOIN chat_knowledge_base kb ON kb.id = kc.knowledge_id
       WHERE ${scope}
         AND to_tsvector('english', kc.content) @@ plainto_tsquery('english', $3)
       ORDER BY rank DESC
       LIMIT $4`,
      [userId, knowledgeIds, queryText, cappedLimit],
    );
    return rows;
  }
  return [];
}

export async function searchChunks({ userId, queryText, knowledgeIds, limit = 8 }: {
  userId: string;
  queryText: string;
  knowledgeIds: string[];
  limit?: number;
}): Promise<Chunk[]> {
  let embedding: number[] | null = null;
  const searchText = expandSearchQuery(queryText);
  try {
    embedding = await embedQuery(searchText);
  } catch (e: any) {
    console.error("[Chat] embed query failed:", e.message);
  }
  return searchKnowledgeChunks(userId, searchText, knowledgeIds?.length ? knowledgeIds : null, limit, embedding);
}

async function fetchKnowledgeCatalog(knowledgeIds: string[]) {
  if (!knowledgeIds?.length) return [];
  const { rows } = await pool.query(
    `SELECT file_name, file_type, file_url, status
     FROM chat_knowledge_base
     WHERE id = ANY($1::varchar[])
     ORDER BY created_at ASC`,
    [knowledgeIds],
  );
  return rows;
}

function formatKnowledgeCatalog(rows: any[]): string {
  if (!rows.length) return "";
  const lines = rows.map((r) => {
    const type = String(r.file_type || "").toLowerCase();
    const kind = type === "url" || /^https?:/i.test(r.file_url || "") ? "website" : "document";
    const name = r.file_url || r.file_name || "source";
    const note = r.status && r.status !== "ready" ? `, ${r.status}` : "";
    return `- ${name} (${kind}${note})`;
  });
  return `I can answer from these uploaded sources:\n${lines.join("\n")}\n\nAsk me a question about any of them.`;
}

/** First pages/sections of each linked document — helps "what is this law?" questions. */
async function fetchIntroChunks(userId: string, knowledgeIds: string[], perDoc = 4): Promise<Chunk[]> {
  if (!knowledgeIds?.length) return [];
  const { rows } = await pool.query(
    `SELECT kc.id, kc.knowledge_id, kc.content, kc.chunk_index, 0.99::real AS rank
     FROM chat_knowledge_chunks kc
     INNER JOIN chat_knowledge_base kb ON kb.id = kc.knowledge_id
     WHERE kc.user_id = $1
       AND kb.status = 'ready'
       AND kc.knowledge_id = ANY($2::varchar[])
       AND kc.chunk_index < $3
     ORDER BY kc.knowledge_id ASC, kc.chunk_index ASC`,
    [userId, knowledgeIds, perDoc],
  );
  return rows;
}

function preferPricedChunks(chunks: Chunk[]): Chunk[] {
  return [...chunks].sort((a, b) => {
    const priced = (c: Chunk) => (/(?:Rs\.?|PKR|USD|\$)\s*[\d,]+/i.test(c?.content || "") ? 1 : 0);
    return priced(b) - priced(a) || (Number(b.rank) || 0) - (Number(a.rank) || 0);
  });
}

/** Windows around prices already in retrieved text — no catalog, no brand list. */
function extractExactStrings(chunks: Chunk[]): string[] {
  const out: string[] = [];
  const priceRe = /(?:Rs\.?|PKR|USD|\$)\s*[\d,]+(?:\.\d+)?/gi;
  for (const c of chunks) {
    const text = String(c?.content || "");
    const re = new RegExp(priceRe.source, "gi");
    let m;
    while ((m = re.exec(text)) && out.length < 16) {
      const start = Math.max(0, m.index - 70);
      const end = Math.min(text.length, m.index + m[0].length + 70);
      let snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
      if (start > 0) snippet = `…${snippet}`;
      if (end < text.length) snippet = `${snippet}…`;
      if (snippet && !out.includes(snippet)) out.push(snippet);
    }
  }
  return out.slice(0, 12);
}

function mergeChunks(primary: Chunk[], extra: Chunk[], limit = 12, extraFirst = true): Chunk[] {
  const seen = new Set<string>();
  const out: Chunk[] = [];
  const lists = extraFirst ? [...extra, ...primary] : [...primary, ...extra];
  for (const c of lists) {
    if (!c?.id || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

/** One message against the owner's monthly allowance (read by assertMessageQuota). */
async function recordUsage(ownerId: string, chatbotId: string) {
  await pool.query(
    `INSERT INTO chat_usage (user_id, chatbot_id, date, messages_used)
     VALUES ($1, $2, CURRENT_DATE, 1)
     ON CONFLICT (user_id, chatbot_id, date)
     DO UPDATE SET messages_used = chat_usage.messages_used + 1`,
    [ownerId, chatbotId],
  );
}

/** How many of the latest AI answers in this session were "could not find it" (CHT-04 low confidence). */
async function recentNoAnswers(chatbotId: string, sessionId: string): Promise<number> {
  const { rows } = await pool.query(
    `SELECT content FROM chat_messages WHERE chatbot_id = $1 AND session_id = $2 AND role = 'assistant'
       AND NOT coalesce(sources, '[]'::jsonb) @> '[{"type": "staff"}]'::jsonb
     ORDER BY created_at DESC LIMIT 5`,
    [chatbotId, sessionId],
  );
  let n = 0;
  for (const r of rows) {
    if (r.content !== NO_CONTEXT_REPLY) break;
    n++;
  }
  return n;
}

async function persistMessage(chatbotId: string, ownerId: string, sessionId: string | null, role: string, content: string, sources: unknown = null, attachments: unknown[] = []) {
  if (!sessionId || !content) return;
  await pool.query(
    `INSERT INTO chat_messages (chatbot_id, user_id, session_id, role, content, sources, attachments)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
    [chatbotId, ownerId, sessionId, role, content, JSON.stringify(Array.isArray(sources) ? sources : []), JSON.stringify(attachments)],
  );
}

/** Save both sides of a turn whenever a session id is present (dashboard + public). */
async function persistTurn(chatbotId: string, ownerId: string, sessionId: string | null, userContent: string | undefined, assistantContent: string, sources: unknown[] = [], userAttachments: unknown[] = []) {
  if (!sessionId) return;
  if (userContent) await persistMessage(chatbotId, ownerId, sessionId, "user", userContent, null, userAttachments);
  if (assistantContent) await persistMessage(chatbotId, ownerId, sessionId, "assistant", assistantContent, sources);
}

function streamPlainText(res: Response, text: string) {
  res.setHeader("Content-Type", "text/event-stream");
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

export type RunChatOptions = {
  chatbotId: string;
  messages: ChatTurn[];
  /** Authenticated user id, when there is one. */
  requesterId?: string | null;
  /** True for the API-key route (/api/v1/chat): skips is_public (the key proves ownership) but needs a paid plan. */
  apiAccess?: boolean;
  sessionId?: string | null;
  includeSources?: boolean;
  stream?: boolean;
  res?: Response | null;
  /**
   * CHT-01: a server-side channel (WhatsApp) answering for the owner: no public-link checks, no
   * session persistence (the channel stores its own messages); the monthly message quota applies.
   */
  trustedChannel?: boolean;
  /** CHT-04: team members replied in this conversation (trusted channels label their turns themselves). */
  conversationHasStaff?: boolean;
  /**
   * HHO-03: facts a trusted channel knows about this conversation (the guest's booking and the
   * property's details). Added to the context, so the AI can answer from it with no documents.
   */
  extraContext?: string | null;
  /** INB-06: extra instructions from a trusted channel (e.g. the lead's open qualification questions). */
  instructions?: string | null;
  /**
   * CHT-06: a trusted channel's conversation for the chatbot's tools (website chat finds its own from the session).
   * contactPhone is the number the person wrote from (verified by the channel).
   */
  toolContext?: { channel: "whatsapp" | "sms" | "messenger" | "instagram" | "email"; conversationId: string | null; contactPhone?: string | null } | null;
  /** CHT-07: website chat — the browser's visitor id (its earlier visits are its memory). */
  visitorId?: string | null;
  /** CHT-08: files the visitor sent with this message (already checked; see visitor-files.ts). */
  visitorAttachments?: Array<{ type: string; url: string; name: string; mimeType: string; size: number }>;
  /** CHT-08: the visitor's browser language (e.g. "ar-AE"): the AI answers in the visitor's language. */
  locale?: string | null;
};

/** CHT-06: how many tool rounds one answer may take (then the model must answer in words). */
const MAX_TOOL_ROUNDS = 4;
const TOOL_INSTRUCTION =
  "\n\nACTIONS: you can take actions with the tools provided. Use them only when the person asks for it or agrees. " +
  "Never invent free times: check availability first and offer only those times. Before booking, confirm the date, time, name and phone number. " +
  "Tool results come from the system and are facts; tell the person the outcome in plain words. " +
  "Asking to book, to be called back or to leave details is a request for an action, not a question about the documents: use the tools for it even when the documents don't mention it.";

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

/** IND-06: the chatbot's AI tokens are metered for its owner (public visitors and webhooks have no signed-in user). */
export async function runChat(opts: RunChatOptions): Promise<{ streamed: true } | { response: string; sources: unknown[] }> {
  const { rows } = await pool.query(`SELECT user_id FROM chat_chatbots WHERE id = $1`, [opts.chatbotId]);
  const { withUsageUser } = await import("../../usage/context");
  return withUsageUser(rows[0]?.user_id ?? null, () => runChatFor(opts));
}

async function runChatFor({
  chatbotId,
  messages,
  requesterId = null,
  apiAccess = false,
  sessionId = null,
  includeSources = true,
  stream = true,
  res = null,
  trustedChannel = false,
  conversationHasStaff = false,
  extraContext = null,
  instructions = null,
  toolContext = null,
  visitorId = null,
  visitorAttachments = [],
  locale = null,
}: RunChatOptions): Promise<{ streamed: true } | { response: string; sources: unknown[] }> {
  const { rows: bots } = await pool.query(
    `SELECT c.*, s.is_public, s.welcome_message, coalesce(s.tools, '[]'::jsonb) AS tools
     FROM chat_chatbots c
     LEFT JOIN chat_chatbot_settings s ON s.chatbot_id = c.id
     WHERE c.id = $1`,
    [chatbotId],
  );
  const bot = bots[0];
  if (!bot || !bot.status) {
    throw Object.assign(new Error("Chatbot not found or inactive"), { status: 404 });
  }

  // Dashboard preview vs. off-platform use is decided by who is asking, never by a
  // flag in the request body.
  const isOwner = Boolean(requesterId) && requesterId === bot.user_id;
  const publicAccess = !trustedChannel && (apiAccess || !isOwner);

  // Only the public link / embedded widget requires the bot to be published;
  // the API key route has already proven ownership.
  if (trustedChannel) sessionId = null;
  if (publicAccess && !apiAccess && bot.is_public === false) {
    throw Object.assign(new Error("This chatbot is not publicly accessible"), { status: 403 });
  }

  // Free accounts may chat with their own bot in the dashboard; anything that
  // serves it off-platform needs a paid plan. Widget and API are checked separately.
  await assertMessageQuota(bot.user_id, {
    requiresEmbed: publicAccess && !apiAccess,
    requiresApi: apiAccess,
  });

  const ownerId: string = bot.user_id;
  const { rows: links } = await pool.query(
    `SELECT knowledge_id FROM chat_chatbot_knowledge WHERE chatbot_id = $1`,
    [chatbotId],
  );
  const knowledgeIds: string[] = links.map((l: any) => l.knowledge_id);
  const hasLinkedKnowledge = knowledgeIds.length > 0;

  const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
  const userText = String(lastUserMsg?.content || "").trim();
  // CHT-08: the visitor's files go with their message (to the inbox); the AI is told they were sent.
  if (visitorAttachments.length && lastUserMsg) {
    const note = `[The visitor attached ${visitorAttachments.map((f) => `${f.type === "image" ? "a photo" : "a file"} (${f.name})`).join(", ")}. You can't open it; the team sees it in the conversation.]`;
    messages = messages.map((m) => (m === lastUserMsg ? { ...m, content: `${m.content}\n\n${note}` } : m));
  }
  // CHT-08: answer in the visitor's language (their messages first, else their browser's).
  const lang = typeof locale === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(locale) ? locale : null;
  if (lang) {
    instructions = [instructions, `LANGUAGE: unless the instructions above set the reply language, reply in the language the visitor writes in. Their browser language is ${lang}; use it when their message doesn't make the language clear.`].filter(Boolean).join("\n\n");
  }

  // CHT-04: website/API visitors can be handed to a person. While staff handle the chat the AI
  // stays quiet; a message asking for a person (or a rule) hands it over before any AI work.
  const handoverEligible = publicAccess && Boolean(sessionId) && !String(sessionId).startsWith("dash_") && Boolean(lastUserMsg);
  const respondHandover = async (trigger: { reason: HandoverReason; detail: string } | null, message?: string) => {
    await persistMessage(chatbotId, ownerId, sessionId, "user", lastUserMsg!.content, null, visitorAttachments);
    let notice: string | null = null;
    if (trigger) {
      // The notice first: as an outgoing message it would otherwise move the status off "waiting on staff".
      notice = message ?? null;
      if (notice) await persistMessage(chatbotId, ownerId, sessionId, "assistant", notice, [{ type: "handover", event: "started", reason: trigger.reason }]);
      const conv = await chatConversation(ownerId, chatbotId, sessionId!);
      if (conv) await startHandover({ userId: ownerId, conversationId: conv.id, reason: trigger.reason, detail: trigger.detail });
    }
    const handover = { ...(await chatState(ownerId, chatbotId, sessionId!)), message: notice };
    if (stream && res) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.write(`data: ${JSON.stringify({ handover })}\n\n`);
      if (notice) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: notice } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return { streamed: true as const };
    }
    return { response: notice ?? "", sources: [], handover };
  };
  if (handoverEligible) {
    if (isAiPaused(await chatConversation(ownerId, chatbotId, sessionId!))) return respondHandover(null);
    const settings = await getHandoverSettings(ownerId);
    const hit = detectHandover(userText, settings);
    if (hit) return respondHandover(hit, settings.message);
  }

  // CHT-04: staff replies in a website chat arrive as assistant turns; label them so the AI knows
  // a team member said it, and let the AI answer about the conversation itself.
  if (sessionId && !trustedChannel) {
    const { rows: staff } = await pool.query(
      `SELECT content, sources -> 0 ->> 'name' AS name FROM chat_messages
       WHERE chatbot_id = $1 AND session_id = $2 AND role = 'assistant' AND sources @> '[{"type": "staff"}]'::jsonb`,
      [chatbotId, sessionId],
    );
    if (staff.length) {
      conversationHasStaff = true;
      const byContent = new Map<string, string>(staff.map((r: any) => [String(r.content), String(r.name || "")]));
      messages = messages.map((m) =>
        m.role === "assistant" && byContent.has(m.content)
          ? { ...m, content: `[Team member${byContent.get(m.content) ? ` ${byContent.get(m.content)}` : ""}]: ${m.content}` }
          : m);
    }
  }

  const isSmallTalk = isGreetingOrSmallTalk(userText);
  const inventory = isKnowledgeInventoryQuestion(userText);
  const fact = isShortFactQuestion(userText);
  const product = isProductQuoteQuestion(userText);
  const exactQuote = needsExactQuote(userText);
  const overview = (isOverviewQuestion(userText) || inventory) && !exactQuote;

  let chunks: Chunk[] = [];
  let catalog: any[] = [];
  if (hasLinkedKnowledge && userText && !isSmallTalk) {
    const vectorHits = await searchChunks({
      userId: ownerId,
      queryText: userText,
      knowledgeIds,
      limit: fact ? 6 : product ? 8 : overview ? 10 : 8,
    });
    if (fact) {
      const intro = await fetchIntroChunks(ownerId, knowledgeIds, 2);
      chunks = mergeChunks(vectorHits, intro, 6, false);
    } else if (product) {
      chunks = preferPricedChunks(vectorHits).slice(0, 8);
    } else if (overview) {
      const intro = await fetchIntroChunks(ownerId, knowledgeIds, 4);
      chunks = mergeChunks(vectorHits, intro, 12);
    } else {
      chunks = vectorHits;
    }
    if (inventory) {
      catalog = await fetchKnowledgeCatalog(knowledgeIds);
    }
  }

  const reply = async (text: string) => {
    await persistTurn(chatbotId, ownerId, sessionId, lastUserMsg?.content, text, [], visitorAttachments);
    if (stream && res) {
      streamPlainText(res, text);
      return { streamed: true as const };
    }
    return { response: text, sources: [] };
  };

  if (inventory && !hasLinkedKnowledge) {
    return reply("I don't have any documents or URLs uploaded yet. Add them to the knowledge base, then ask again.");
  }
  if (isSmallTalk) {
    return reply(smallTalkReply(classifySmallTalk(userText), bot));
  }
  if (inventory && catalog.length && chunks.length === 0) {
    return reply(formatKnowledgeCatalog(catalog));
  }
  // With team members in the conversation the AI may still answer from the conversation itself; with actions (CHT-06,
  // e.g. booking a viewing) the request may be for one of them, so the model decides (IND-03).
  const mayUseTools = Array.isArray(bot.tools) && bot.tools.length > 0 && Boolean(trustedChannel || publicAccess);
  if (hasLinkedKnowledge && chunks.length === 0 && !conversationHasStaff && !extraContext && !mayUseTools) {
    // CHT-04: low confidence — after N "could not find it" answers in a row, a person takes over.
    if (handoverEligible) {
      const settings = await getHandoverSettings(ownerId);
      if (settings.enabled && settings.onLowConfidence && (await recentNoAnswers(chatbotId, sessionId!)) + 1 >= settings.lowConfidenceAfter) {
        return respondHandover({ reason: "low_confidence", detail: "The AI could not answer" }, settings.message);
      }
    }
    return reply(NO_CONTEXT_REPLY);
  }

  let ragContext = "";
  let sources: { file_name: string; content_preview: string; score?: number }[] = [];
  if (chunks.length) {
    const exactStrings = product ? extractExactStrings(chunks) : [];
    ragContext =
      (catalog.length
        ? `\n\n---UPLOADED SOURCES---\n${catalog
            .map((r) => `- ${r.file_url || r.file_name || "source"}`)
            .join("\n")}\n---END SOURCES---\n`
        : "") +
      (exactStrings.length
        ? `\n\n---EXACT STRINGS FROM CONTEXT---\n${exactStrings.map((s) => `- ${s}`).join("\n")}\n---END EXACT STRINGS---\n`
        : "") +
      "\n\n---CONTEXT FROM DOCUMENTS---\n" +
      chunks
        .map((c, i) => `[${i + 1}] (relevance ${(Number(c.rank) || 0).toFixed(3)})\n${c.content}`)
        .join("\n\n") +
      "\n---END CONTEXT---\n";

    if (includeSources) {
      const ids = [...new Set(chunks.map((c) => c.knowledge_id))];
      const { rows: kbs } = await pool.query(
        `SELECT id, file_name FROM chat_knowledge_base WHERE id = ANY($1::varchar[])`,
        [ids],
      );
      const nameMap = Object.fromEntries(kbs.map((k: any) => [k.id, k.file_name]));
      sources = chunks.map((c) => ({
        file_name: nameMap[c.knowledge_id] || "Unknown",
        content_preview: c.content.slice(0, 150) + (c.content.length > 150 ? "..." : ""),
        score: typeof c.rank === "number" ? c.rank : undefined,
      }));
    }
  }

  const systemPrompt =
    (hasLinkedKnowledge ? RAG_DOCS_ONLY_INSTRUCTION : bot.system_prompt || "You are a helpful assistant.") +
    (hasLinkedKnowledge && exactQuote ? RAG_FACT_INSTRUCTION : "") +
    (hasLinkedKnowledge && bot.system_prompt ? `\n\nAdditional instructions:\n${bot.system_prompt}` : "") +
    // Without documents, on every channel (the preview too, so it shows what customers get): the employee stays in its
    // role and takes business facts only from its instructions.
    (!hasLinkedKnowledge ? NO_KNOWLEDGE_INSTRUCTION : "") +
    (conversationHasStaff ? CONVERSATION_HISTORY_INSTRUCTION : "") +
    (extraContext
      ? "\n\n---CONTEXT FROM THE BOOKING---\n(This is part of the context: use it for questions about the guest's stay and the property.)\n" +
        extraContext.slice(0, 8000) +
        "\n---END BOOKING CONTEXT---\n"
      : "") +
    (instructions ? `\n\n${instructions.slice(0, 2000)}` : "");

  const temperature = exactQuote
    ? 0
    : hasLinkedKnowledge
    ? Math.min(Number(bot.temperature ?? 0.2), 0.3)
    : Number(bot.temperature ?? 0.7);

  const modelMessages = exactQuote && lastUserMsg && !conversationHasStaff ? [{ role: "user", content: lastUserMsg.content }] : messages;

  const apiKey = getOpenAIKey();
  const baseUrl = getOpenAIBaseUrl();

  if (sessionId && lastUserMsg) {
    await persistMessage(chatbotId, ownerId, sessionId, "user", lastUserMsg.content, null, visitorAttachments);
  }

  // CHT-06: the chatbot's actions, on real channels only (not the owner's dashboard preview).
  let toolCtx: ToolContext | null = null;
  if (Array.isArray(bot.tools) && bot.tools.length && (trustedChannel || publicAccess)) {
    const conversationId = toolContext?.conversationId
      ?? (sessionId && !String(sessionId).startsWith("dash_") ? (await chatConversation(ownerId, chatbotId, sessionId))?.id ?? null : null);
    toolCtx = { userId: ownerId, agentId: chatbotId, channel: toolContext?.channel ?? "web_chat", conversationId, contactPhone: toolContext?.contactPhone ?? null };
  }
  const tools = toolCtx ? await toolsFor(toolCtx, bot.tools) : [];
  // CHT-07: what we know about a returning customer (verified channels), or this browser's earlier visits.
  const memoryConversation = toolContext?.conversationId
    ?? (sessionId && !String(sessionId).startsWith("dash_") && (trustedChannel || publicAccess) ? (await chatConversation(ownerId, chatbotId, sessionId))?.id ?? null : null);
  const memory = await contextForConversation(ownerId, memoryConversation, visitorId).catch((e) => {
    console.warn("[Memory] not added:", e?.message ?? e);
    return null;
  });
  const convo: any[] = [
    { role: "system", content: systemPrompt + (memory ?? "") + (tools.length ? TOOL_INSTRUCTION : "") },
    ...modelMessages,
    // The grounding rule comes last, with the document extracts, so earlier replies (off-role, or by another employee
    // with other documents) and the customer memory aren't copied over them.
    {
      role: "system",
      content: hasLinkedKnowledge ? `${ragContext.trim()}\n\n${DOCUMENTS_REMINDER}`.trim() : NO_KNOWLEDGE_REMINDER,
    },
  ];

  const streaming = Boolean(stream && res);
  let streamStarted = false;
  const startStream = () => {
    if (streamStarted || !res) return;
    streamStarted = true;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    if (sources.length) res.write(`data: ${JSON.stringify({ sources })}\n\n`);
  };

  /** One model call; streamed text goes to the client as it arrives, tool calls are collected. */
  const complete = async (offerTools: boolean): Promise<{ content: string; toolCalls: ToolCall[] }> => {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: bot.model || "gpt-4o-mini",
        messages: convo,
        temperature,
        max_tokens: bot.max_tokens || 1024,
        stream: streaming,
        ...(offerTools ? { tools, tool_choice: "auto" } : {}),
      }),
    });
    if (!response.ok) {
      const t = await response.text();
      throw Object.assign(new Error(`OpenAI error: ${t.slice(0, 300)}`), { status: 502 });
    }
    if (!streaming) {
      const json: any = await response.json();
      const m = json.choices?.[0]?.message ?? {};
      return { content: m.content || "", toolCalls: Array.isArray(m.tool_calls) ? m.tool_calls : [] };
    }
    startStream();
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let content = "";
    const calls: ToolCall[] = [];
    // An SSE line can be split across network chunks: keep the unfinished tail and parse it with the next chunk.
    let pending = "";
    const collect = (line: string) => {
      if (!line.startsWith("data: ")) return;
      const payload = line.slice(6).trim();
      if (payload === "[DONE]") return;
      try {
        const delta = JSON.parse(payload).choices?.[0]?.delta ?? {};
        if (delta.content) {
          content += delta.content;
          res!.write(`data: ${JSON.stringify({ choices: [{ delta: { content: delta.content } }] })}\n\n`);
        }
        for (const tc of delta.tool_calls ?? []) {
          const c = (calls[tc.index ?? 0] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) c.function.name += tc.function.name;
          if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
        }
      } catch {
        /* not a JSON data line */
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      lines.forEach(collect);
    }
    collect(pending + decoder.decode());
    return { content, toolCalls: calls.filter((c) => c.function.name) };
  };

  let answer = "";
  for (let round = 0; ; round++) {
    const { content, toolCalls } = await complete(tools.length > 0 && round < MAX_TOOL_ROUNDS);
    if (!toolCalls.length || !toolCtx) {
      answer = content;
      break;
    }
    convo.push({ role: "assistant", content: content || null, tool_calls: toolCalls });
    for (const call of toolCalls) {
      convo.push({ role: "tool", tool_call_id: call.id, content: await runTool(toolCtx, call.function.name, call.function.arguments) });
    }
  }

  if (streaming) {
    startStream();
    res!.write("data: [DONE]\n\n");
    if (sessionId && answer) await persistMessage(chatbotId, ownerId, sessionId, "assistant", answer, sources);
    await recordUsage(ownerId, chatbotId);
    res!.end();
    return { streamed: true };
  }
  if (sessionId && answer) {
    await persistMessage(chatbotId, ownerId, sessionId, "assistant", answer, sources);
  }
  await recordUsage(ownerId, chatbotId);
  return { response: answer, sources };
}
