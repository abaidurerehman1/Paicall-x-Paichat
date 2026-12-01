/**
 * Full ElevenLabs native inbound sync for a connection (SaaS: no manual ElevenLabs UI when APIs succeed):
 * 1) PATCH ConvAI phone — assign inbound agent + supports_inbound
 * 2) Point the workspace post-call webhook at /api/webhooks/elevenlabs (uses APP_DOMAIN / getDomain()),
 *    creating it when missing and storing its signing secret on the pool credential
 * 3) Resolve Twilio SID from account if missing, then set Voice URL to ElevenLabs’ fixed inbound URL
 */
import { eq } from "drizzle-orm";
import { db } from "../db";
import { incomingConnections, agents, phoneNumbers } from "@shared/schema";
import { ElevenLabsPoolService } from "./elevenlabs-pool";
import { ElevenLabsService } from "./elevenlabs";
import { twilioService } from "./twilio";
import { getDomain } from "../utils/domain";

export type ElevenLabsNativeSyncResult =
  | { ok: true; connectionId: string; phoneNumber: string; steps: string[] }
  | { ok: false; connectionId?: string; phoneNumber?: string; error: string; code: string };

function isElevenLabsNativeProvider(p: string | null | undefined): boolean {
  return !p || p === "twilio";
}

/** True when we should try Twilio API to resolve a real PN SID from E.164 */
function needsTwilioSidLookup(sid: string | null | undefined): boolean {
  if (!sid) return true;
  if (sid.startsWith("imported-")) return true;
  return false;
}

export async function syncElevenLabsNativeInboundForConnection(
  connectionId: string,
): Promise<ElevenLabsNativeSyncResult> {
  const rows = await db
    .select({
      connectionId: incomingConnections.id,
      phoneNumberId: phoneNumbers.id,
      agentId: agents.id,
      agentName: agents.name,
      elevenLabsAgentId: agents.elevenLabsAgentId,
      elevenLabsCredentialId: agents.elevenLabsCredentialId,
      telephonyProvider: agents.telephonyProvider,
      twilioSid: phoneNumbers.twilioSid,
      phoneE164: phoneNumbers.phoneNumber,
      elevenLabsPhoneNumberId: phoneNumbers.elevenLabsPhoneNumberId,
    })
    .from(incomingConnections)
    .innerJoin(agents, eq(incomingConnections.agentId, agents.id))
    .innerJoin(phoneNumbers, eq(incomingConnections.phoneNumberId, phoneNumbers.id))
    .where(eq(incomingConnections.id, connectionId))
    .limit(1);

  if (!rows.length) {
    return { ok: false, error: "Connection not found", code: "NOT_FOUND" };
  }

  const row = rows[0];

  if (!isElevenLabsNativeProvider(row.telephonyProvider)) {
    const label =
      row.telephonyProvider === "twilio_openai"
        ? "Twilio+OpenAI"
        : String(row.telephonyProvider || "unknown");
    return {
      ok: false,
      connectionId: row.connectionId,
      phoneNumber: row.phoneE164,
      error: `This connection uses ${label}, not ElevenLabs native. Remove the ${label} incoming connection and create a standard incoming connection, or run npm run resync:twilio-openai-webhooks for OpenAI engine.`,
      code: "WRONG_ENGINE",
    };
  }

  if (!row.elevenLabsAgentId || !row.elevenLabsPhoneNumberId) {
    return {
      ok: false,
      connectionId: row.connectionId,
      phoneNumber: row.phoneE164,
      error: "Missing ElevenLabs agent ID or phone number ID — sync agent and phone in the app first.",
      code: "MISSING_IDS",
    };
  }

  if (!row.elevenLabsCredentialId) {
    return {
      ok: false,
      connectionId: row.connectionId,
      phoneNumber: row.phoneE164,
      error: "Agent has no ElevenLabs credential assigned.",
      code: "NO_CREDENTIAL",
    };
  }

  const credential = await ElevenLabsPoolService.getCredentialById(row.elevenLabsCredentialId);
  if (!credential?.isActive) {
    return {
      ok: false,
      connectionId: row.connectionId,
      phoneNumber: row.phoneE164,
      error: "ElevenLabs credential missing or inactive.",
      code: "BAD_CREDENTIAL",
    };
  }

  const steps: string[] = [];
  const elevenLabsService = new ElevenLabsService(credential.apiKey);

  await elevenLabsService.assignAgentToPhoneNumber(row.elevenLabsPhoneNumberId, row.elevenLabsAgentId);
  steps.push("elevenlabs_phone_inbound_assigned");

  // An existing webhook can only be reused when we hold its signing secret; otherwise a new one is
  // created so incoming webhooks can be verified.
  const postCall = await elevenLabsService.ensurePostCallWebhook(`${getDomain()}/api/webhooks/elevenlabs`, {
    reuseExisting: !!credential.webhookSecret,
    onCreated: async ({ webhookId, webhookSecret }) => {
      if (webhookSecret) {
        await ElevenLabsPoolService.setWebhookSecret(credential.id, webhookSecret);
      } else {
        console.warn(`⚠️  ElevenLabs returned no secret for webhook ${webhookId}; set it in Admin → ElevenLabs Pool`);
      }
    },
  });
  if (postCall.created) steps.push("elevenlabs_post_call_webhook_created");
  steps.push(postCall.selected ? "elevenlabs_post_call_webhook_selected" : "elevenlabs_post_call_webhook_already_selected");

  let twilioSid = row.twilioSid;
  if (needsTwilioSidLookup(twilioSid)) {
    const resolved = await twilioService.findIncomingPhoneSidByE164(row.phoneE164);
    if (resolved) {
      await db
        .update(phoneNumbers)
        .set({ twilioSid: resolved })
        .where(eq(phoneNumbers.id, row.phoneNumberId));
      twilioSid = resolved;
      steps.push("twilio_sid_auto_resolved");
    }
  }

  if (twilioSid && !needsTwilioSidLookup(twilioSid)) {
    await twilioService.configurePhoneWebhookForElevenLabs(twilioSid, row.phoneE164);
    steps.push("twilio_voice_to_elevenlabs_inbound_call");
  } else {
    steps.push("twilio_skipped_no_twilio_sid");
  }

  return {
    ok: true,
    connectionId: row.connectionId,
    phoneNumber: row.phoneE164,
    steps,
  };
}

function normalizeE164(phone: string): string {
  let cleaned = phone.replace(/[\s\-\(\)]/g, "");
  if (!cleaned.startsWith("+")) cleaned = `+${  cleaned}`;
  return cleaned;
}

/**
 * Find a connection by E.164 phone number (first match).
 */
export async function findConnectionIdByPhoneE164(
  phoneE164: string,
): Promise<string | null> {
  const normalized = normalizeE164(phoneE164);
  const rows = await db
    .select({ id: incomingConnections.id, phone: phoneNumbers.phoneNumber })
    .from(incomingConnections)
    .innerJoin(phoneNumbers, eq(incomingConnections.phoneNumberId, phoneNumbers.id))
    .where(eq(phoneNumbers.phoneNumber, normalized))
    .limit(1);

  return rows.length ? rows[0].id : null;
}
