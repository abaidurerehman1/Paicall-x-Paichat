/**
 * CHT-01: what happens when a customer writes on WhatsApp (called by the messaging plugin after
 * the message is stored, so a slow step never delays Meta's webhook):
 *
 *   1. STOP / START: opt out or back in (consent on the contact, PLT-05), with a confirmation.
 *      Any other first message records the opt-in.
 *   2. Media is downloaded to private storage; voice notes are transcribed (Whisper) and the
 *      transcript becomes the message text.
 *   3. Field staff (OPS-03) and suppliers (HHO-10 / HHO-13) answering about their task, quote or job.
 *   4. HHO-07: a holiday-home guest (phone matches a current stay) reporting a problem gets
 *      troubleshooting steps or a maintenance ticket, and the host is alerted for emergencies.
 *   5. If the account switched the AI on and no person handles the conversation (CHT-04):
 *      the handover rules may pass it to staff; otherwise the AI answers from the chatbot's
 *      knowledge base. Quick bursts of messages are answered once, conversations one at a time.
 */
import fs from "fs/promises";
import path from "path";
import { pool } from "../db";
import { importPlugin } from "../utils/plugin-import";
import { runChat } from "../modules/chat/chat-engine";
import { aiHistory } from "../conversations-ai/history";
import { chatbotFor } from "../conversations-ai/routing";
import { forCustomer, getOpenAIBaseUrl, getOpenAIKey, isNoAnswerReply, noAnswerStreak } from "../modules/chat/chat-text";
import { formatReply } from "@shared/chat-format";
import { detectHandover } from "../handover/detect";
import { getHandoverSettings, isAiPaused, startHandover } from "../handover/service";
import { addDnc } from "../calling/dnc";
import { resubscribe, suppress } from "../messaging-compliance/suppressions";
import { stayForPhone } from "../holiday-homes/guest-channel";
import { triageGuestMessage } from "../holiday-homes/issues/triage";
import { handleStaffMessage } from "../staff/replies";
import { handleBackupButton } from "../holiday-homes/cleaning";
import { handleSupplierMessage } from "../holiday-homes/maintenance/supplier-inbound";
import { conciergeReply } from "../holiday-homes/concierge";

export interface InboundEvent { userId: string; messagingConversationId: string; messageId: string; from: string; message: any }

const STOP = /^\s*(stop|stop all|unsubscribe|cancel|end|quit|opt[\s-]?out)\s*[.!]*\s*$/i;
const START = /^\s*(start|unstop|subscribe|opt[\s-]?in)\s*[.!]*\s*$/i;
const MEDIA_TYPES = new Set(["image", "audio", "video", "document", "sticker"]);
const DEBOUNCE_MS = Number(process.env.WHATSAPP_AI_DEBOUNCE_MS) || 1200;
/** How the AI writes on WhatsApp (the other channels have theirs); any Markdown it still uses is converted on sending. */
const WHATSAPP_STYLE =
  "You are replying on WhatsApp: friendly and short (2–5 sentences, or a short list). No Markdown: for bold use *one asterisk on each side*, no headings or tables, and write links as plain URLs.";
export const MEDIA_ROOT = path.join(process.cwd(), "data", "whatsapp-media");

const plugin = async () => {
  const [{ metaWhatsAppService }, { whatsAppConversationService }] = await Promise.all([
    importPlugin("plugins/messaging/services/meta-whatsapp.service.ts"),
    importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts"),
  ]);
  return { meta: metaWhatsAppService, store: whatsAppConversationService };
};

async function unifiedConversation(userId: string, messagingConversationId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM conversations WHERE user_id = $1 AND source_type = 'messaging_conversation' AND source_id = $2`,
    [userId, messagingConversationId],
  );
  return rows[0] ?? null;
}

async function setConsent(userId: string, contactId: string | null, status: "granted" | "denied", source: string, onlyIfUnset = false) {
  if (!contactId) return;
  await pool.query(
    `UPDATE global_contacts SET consent = consent || jsonb_build_object('whatsapp', jsonb_build_object('status', $3::text, 'at', now(), 'source', $4::text)), updated_at = now()
     WHERE id = $1 AND user_id = $2 AND (NOT $5::boolean OR NOT (consent ? 'whatsapp'))`,
    [contactId, userId, status, source, onlyIfUnset],
  );
}

/** Sends a WhatsApp text and stores it in the thread (shows in the inbox like any reply). */
async function sendAndStore(e: InboundEvent, text: string, sender: "agent" | "system", meta: Record<string, unknown>, opts: { allowOptedOut?: boolean } = {}) {
  const { meta: svc, store } = await plugin();
  const sent = await svc.sendText(e.userId, e.from, text, opts);
  await store.addMessage({
    conversationId: e.messagingConversationId, userId: e.userId, direction: "outbound", senderType: sender,
    messageType: "text", content: text, metaMessageId: sent.messageId, status: "sent", metadata: meta,
  });
}

// ── Media & voice notes ──────────────────────────────────────────────────────────────

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a",
  "audio/aac": "aac", "audio/amr": "amr", "video/mp4": "mp4", "application/pdf": "pdf",
};

async function transcribe(data: Buffer, mimeType: string): Promise<string | null> {
  const key = getOpenAIKey();
  if (!key) return null;
  const form = new FormData();
  form.append("file", new Blob([data], { type: mimeType }), `voice.${EXT[mimeType.split(";")[0]] ?? "ogg"}`);
  form.append("model", process.env.WHATSAPP_TRANSCRIBE_MODEL || "whisper-1");
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/audio/transcriptions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`transcription failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json: any = await res.json();
  return typeof json.text === "string" && json.text.trim() ? json.text.trim() : null;
}

/** Stores the file privately; returns where, and for voice notes the transcript (the message text becomes it). */
async function handleMedia(e: InboundEvent): Promise<{ transcript: string | null; file: { path: string; mimeType: string; name: string } } | null> {
  const m = e.message;
  const media = m?.[m.type];
  if (!media?.id) return null;
  const { meta: svc } = await plugin();
  const file = await svc.downloadMedia(e.userId, String(media.id));
  const mime = file.mimeType.split(";")[0];
  const dir = path.join(MEDIA_ROOT, e.userId);
  await fs.mkdir(dir, { recursive: true });
  const name = `${e.messageId}.${EXT[mime] ?? "bin"}`;
  await fs.writeFile(path.join(dir, name), file.data);

  let transcript: string | null = null;
  const isVoice = m.type === "audio";
  if (isVoice) {
    try {
      transcript = await transcribe(file.data, mime);
    } catch (err: any) {
      console.warn("[WhatsApp] voice note not transcribed:", err?.message ?? err);
    }
  }
  const mediaMeta = { file: name, mimeType: mime, size: file.data.length, filename: media.filename ?? null, caption: media.caption ?? null };
  await pool.query(
    `UPDATE messaging_messages SET metadata = coalesce(metadata, '{}'::jsonb) || $2::jsonb,
       content = CASE WHEN $3::text IS NULL THEN content ELSE $3 END, updated_at = now()
     WHERE id = $1`,
    [e.messageId, JSON.stringify({ media: mediaMeta, ...(transcript ? { transcript } : {}) }), transcript ? `[Voice note] ${transcript}` : null],
  );
  // Keep the unified thread's attachment list in step (the conversation sync copies text, not files).
  await pool.query(
    `UPDATE conversation_messages SET attachments = $2::jsonb, updated_at = now() WHERE source_type = 'messaging_message' AND source_id = $1`,
    [e.messageId, JSON.stringify([{ type: m.type, url: `/api/whatsapp/media/${e.messageId}`, name: media.filename ?? name, mimeType: mime }])],
  );
  return { transcript, file: { path: path.join(dir, name), mimeType: mime, name: media.filename ?? name } };
}

// ── AI reply ─────────────────────────────────────────────────────────────────────────

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();

/** Answers once after a short pause (customers often send several lines), one conversation at a time. */
function scheduleAnswer(e: InboundEvent) {
  const key = e.messagingConversationId;
  const prev = timers.get(key);
  if (prev) clearTimeout(prev);
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    const before = running.get(key) ?? Promise.resolve();
    const next = before.then(() => answer(e)).catch((err) => console.error("[WhatsApp] AI reply failed:", err?.message ?? err))
      .finally(() => { if (running.get(key) === next) running.delete(key); });
    running.set(key, next);
  }, DEBOUNCE_MS));
}

async function aiSettings(userId: string): Promise<{ enabled: boolean; chatbotId: string | null }> {
  const { rows } = await pool.query(`SELECT ai_enabled, ai_chatbot_id FROM messaging_whatsapp_settings WHERE user_id = $1 AND provider = 'meta'`, [userId]);
  return { enabled: Boolean(rows[0]?.ai_enabled && rows[0]?.ai_chatbot_id), chatbotId: rows[0]?.ai_chatbot_id ?? null };
}

async function answer(e: InboundEvent) {
  const conv = await unifiedConversation(e.userId, e.messagingConversationId);
  const ai = await aiSettings(e.userId);
  if (!conv || !ai.enabled || isAiPaused(conv)) return;
  // The main WhatsApp employee, or the employee ticked beside it that this conversation was routed to.
  const chatbotId = await chatbotFor({ userId: e.userId, channel: "whatsapp", conversationId: conv.id, mainChatbotId: ai.chatbotId! });

  // From after the last reply another employee wrote, so a newly assigned employee doesn't repeat the previous one.
  const rows = await aiHistory(conv.id, chatbotId, "occurred_at");
  if (!rows.length || rows[rows.length - 1].direction !== "inbound") return; // already answered (by staff or a previous run)
  // CHT-04: staff turns are labelled so the AI can answer about what the team said.
  const hasStaff = rows.some((m) => m.sender_type === "staff");
  const messages = rows.map((m) => ({
    role: m.direction === "inbound" ? "user" : "assistant",
    content: m.sender_type === "staff" ? `[Team member]: ${String(m.body)}` : String(m.body),
  }));

  // INB-06: the AI asks the lead's open qualification questions.
  const { qualificationPrompt } = await import("../inbound/qualification");
  const qualify = await qualificationPrompt(e.userId, conv.global_contact_id ?? null).catch(() => null);
  const instructions = [WHATSAPP_STYLE, qualify].filter(Boolean).join("\n\n");
  const result: any = await runChat({
    chatbotId, messages, trustedChannel: true, stream: false, conversationHasStaff: hasStaff, instructions,
    // CHT-06: the chatbot's actions, with the number they wrote from as their verified phone.
    toolContext: { channel: "whatsapp", conversationId: conv.id, contactPhone: `+${String(e.from).replace(/\D/g, "")}` },
  });
  const text = String(result?.response ?? "").trim();
  if (!text) return;

  // CHT-04 low confidence: N "could not find it" answers in a row → a person takes over instead.
  const noAnswer = isNoAnswerReply(text);
  if (noAnswer) {
    const settings = await getHandoverSettings(e.userId);
    if (settings.enabled && settings.onLowConfidence && noAnswerStreak(rows) + 1 >= settings.lowConfidenceAfter) {
      await handOver(e, conv.id, { reason: "low_confidence", detail: "The AI could not answer" }, settings.message);
      return;
    }
  }

  // Staff may have taken over while the AI was thinking.
  const fresh = await unifiedConversation(e.userId, e.messagingConversationId);
  if (isAiPaused(fresh)) return;
  // AGT-04: the knowledge documents the answer came from (shown in the Inbox); a "no answer" has none.
  const { answerSources } = await import("@shared/knowledge");
  const sources = noAnswer ? [] : answerSources(result?.sources);
  // WhatsApp shows its own formatting (*bold*), not Markdown ("**bold**").
  await sendAndStore(e, formatReply(forCustomer(text), "whatsapp"), "agent", { source: "ai", chatbotId, ...(sources.length ? { sources } : {}) });
}

async function handOver(e: InboundEvent, conversationId: string, hit: { reason: any; detail: string }, notice: string) {
  // The notice first: as an outgoing message it would otherwise move the status off "waiting on staff".
  await sendAndStore(e, notice, "system", { source: "handover", event: "started", reason: hit.reason }).catch((err) =>
    console.warn("[WhatsApp] handover notice not sent:", err?.message ?? err));
  await startHandover({ userId: e.userId, conversationId, reason: hit.reason, detail: hit.detail });
}

// ── Entry point ──────────────────────────────────────────────────────────────────────

export async function handleInbound(e: InboundEvent) {
  const conv = await unifiedConversation(e.userId, e.messagingConversationId);
  const contactId: string | null = conv?.global_contact_id ?? null;
  const m = e.message ?? {};
  let text: string = m.type === "text" ? String(m.text?.body ?? "") : m.type === "button" ? String(m.button?.text ?? "")
    : m.type === "interactive" ? String(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "") : "";

  if (STOP.test(text)) {
    await setConsent(e.userId, contactId, "denied", "whatsapp_stop");
    // CMP-02: on the WhatsApp suppression list, so every sender (campaigns, automations, inbox) skips them.
    await suppress(e.userId, { channel: "whatsapp", address: String(e.from), reason: "stop", source: "WhatsApp reply", detail: text.trim().slice(0, 40) })
      .catch((err) => console.warn("[WhatsApp] STOP not added to the suppression list:", err?.message ?? err));
    // CAL-01: STOP also means "don't call me": the number goes on the workspace's DNC list.
    await addDnc(e.userId, `+${String(e.from).replace(/\D/g, "")}`, { source: "whatsapp_stop", reason: "Replied STOP on WhatsApp", sourceRef: `whatsapp:${e.messageId}` })
      .catch((err) => console.warn("[WhatsApp] STOP not added to the do-not-call list:", err?.message ?? err));
    await sendAndStore(e, "You are unsubscribed and will not get more WhatsApp messages from us. Reply START to subscribe again.", "system",
      { source: "opt_out" }, { allowOptedOut: true }).catch((err) => console.warn("[WhatsApp] STOP confirmation not sent:", err?.message ?? err));
    return;
  }
  if (START.test(text)) {
    await setConsent(e.userId, contactId, "granted", "whatsapp_start");
    await resubscribe(e.userId, "whatsapp", String(e.from), { method: "start", source: "WhatsApp reply", proof: text.trim().slice(0, 40) })
      .catch((err) => console.warn("[WhatsApp] START not recorded:", err?.message ?? err));
    await sendAndStore(e, "You are subscribed again. How can we help?", "system", { source: "opt_in" })
      .catch((err) => console.warn("[WhatsApp] START confirmation not sent:", err?.message ?? err));
    return;
  }
  // Writing to the business is an opt-in for answers (recorded once; a later STOP overrides it).
  await setConsent(e.userId, contactId, "granted", "inbound_message", true);

  let media: { path: string; mimeType: string; name: string } | null = null;
  if (MEDIA_TYPES.has(m.type)) {
    try {
      const stored = await handleMedia(e);
      media = stored?.file ?? null;
      if (stored?.transcript) text = stored.transcript;
      else if (m[m.type]?.caption) text = String(m[m.type].caption);
    } catch (err: any) {
      console.warn("[WhatsApp] media not stored:", err?.message ?? err);
    }
  } else if (m.type === "location") {
    text = `My location: ${m.location?.name ?? ""} ${m.location?.address ?? ""} (${m.location?.latitude}, ${m.location?.longitude})`.trim();
  }

  // HHO-15: the host handing a turnover to the suggested backup cleaner ("Give to Rita").
  const tapped = m.interactive?.button_reply?.id;
  if (typeof tapped === "string" && tapped.startsWith("tbk:")) {
    await handleBackupButton(e.userId, String(e.from), tapped).catch((err) => console.error("[WhatsApp] backup button failed:", err?.message ?? err));
    return;
  }

  // OPS-03: field staff answering about their task (buttons, "running late", photos) — never the customer AI.
  const staffHandled = await handleStaffMessage({
    userId: e.userId, channel: "whatsapp", from: String(e.from), text, buttonId: m.interactive?.button_reply?.id ?? null, media,
  }).catch((err) => { console.error("[WhatsApp] staff reply failed:", err?.message ?? err); return false; });
  if (staffHandled) return;

  // HHO-10 / HHO-13: a supplier answering a quote request or about a booked job — kept on the ticket.
  const supplierHandled = await handleSupplierMessage({
    userId: e.userId, from: String(e.from), text, buttonId: m.interactive?.button_reply?.id ?? null, media,
  }).catch((err) => { console.error("[WhatsApp] supplier reply failed:", err?.message ?? err); return false; });
  if (supplierHandled) return;

  // HHO-07: a guest with a current stay reporting a problem → troubleshooting / ticket / host alert first.
  if (conv && text.trim()) {
    const stay = await stayForPhone(e.userId, String(e.from)).catch(() => null);
    if (stay) {
      const triage = await triageGuestMessage({ userId: e.userId, conversationId: conv.id, propertyId: stay.propertyId, reservationId: stay.reservationId, text })
        .catch((err) => { console.error("[WhatsApp] issue triage failed:", err?.message ?? err); return { handled: false }; });
      if (triage.handled) return;
      // HHO-05: the guest concierge (Wi-Fi from the property's data, out-of-policy requests to the host).
      const concierge = await conciergeReply({ userId: e.userId, conversationId: conv.id, reservationId: stay.reservationId, propertyId: stay.propertyId, text })
        .catch((err) => { console.error("[WhatsApp] concierge step failed:", err?.message ?? err); return false; });
      if (concierge) return;
    }
  }

  const ai = await aiSettings(e.userId);
  if (!conv || !ai.enabled || isAiPaused(conv) || !text.trim()) return;

  const settings = await getHandoverSettings(e.userId);
  const hit = detectHandover(text, settings);
  if (hit) {
    await handOver(e, conv.id, hit, settings.message);
    return;
  }
  scheduleAnswer(e);
}
