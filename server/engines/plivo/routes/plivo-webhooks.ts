"use strict";
/**
 * ============================================================
 * Plivo Webhook Routes
 * 
 * Handles incoming webhooks from Plivo:
 * - Answer URL: Returns XML with Stream instruction
 * - Status callback: Call status updates
 * - Recording callback: Recording ready notification
 * - KYC callback: Document verification status
 * ============================================================
 */

import type { Express, Request, Response } from "express";
import { getWebhookUrl, getStreamUrl, generateTransferXML, generateHangupXML } from "../config/plivo-config";
import { PlivoCallService } from "../services/plivo-call.service";
import { CallSummarizationService } from "../services/call-summarization.service";
import { AudioBridgeService } from "../services/audio-bridge.service";
import { db } from "../../../db";
import { plivoCalls, plivoPhoneNumbers, plivoCredentials, agents, users, flowExecutions } from "@shared/schema";
import { eq } from "drizzle-orm";
import { OpenAIPoolService } from "../services/openai-pool.service";
import type { PlivoCallStatus } from "../types";
import { logger } from "../../../utils/logger";
import { webhookDeliveryService } from "../../../services/webhook-delivery";
import { verifyPlivoWebhookSignature } from "../../../middleware/plivoWebhookValidation";
import plivo from "plivo";

/**
 * Plivo folds the sorted POST fields into the V3 digest, but the shared verifier hashes the URL
 * on its own, so a genuinely signed callback that carries a body reads as "invalid" there.
 * Re-check with the body before rejecting: this can only turn a real Plivo HMAC into a pass,
 * never an unsigned or forged one, and without it rejecting unverified requests would reject
 * Plivo itself.
 */
function isPlivoV3SignatureValidForBody(req: Request, authToken: string, fullUrl: string): boolean {
  const signature = req.headers["x-plivo-signature-v3"] as string | undefined;
  const nonce = req.headers["x-plivo-signature-v3-nonce"] as string | undefined;
  if (!signature || !nonce) {
    return false;
  }
  const params =
    req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  try {
    return !!plivo.validateV3Signature("POST", fullUrl, nonce, authToken, signature, params);
  } catch (error: any) {
    logger.error(`[Plivo Signature] V3 verification error: ${error.message}`, error, "PlivoWebhook");
    return false;
  }
}

/**
 * Plivo still sends the deprecated V2 header alongside V3, and the V2 digest covers only the URL
 * and the nonce - no body - so it cannot be broken by any difference between how Plivo serialised
 * the POST fields and how Express parsed them back. The shared verifier returns as soon as V3
 * headers are present and never falls back to V2, so try V2 here before rejecting. Like the V3
 * retry this is still HMAC-gated on the tenant's auth token: it can only turn a genuine Plivo
 * request into a pass, never an unsigned or forged one, and it is what keeps a single
 * body-encoding edge case from 403ing every real call once verification fails closed.
 */
function isPlivoV2SignatureValid(req: Request, authToken: string, fullUrl: string): boolean {
  const signature = req.headers["x-plivo-signature-v2"] as string | undefined;
  const nonce = req.headers["x-plivo-signature-v2-nonce"] as string | undefined;
  if (!signature || !nonce) {
    return false;
  }
  try {
    return !!plivo.validateSignature(fullUrl, nonce, signature, authToken);
  } catch (error: any) {
    logger.error(`[Plivo Signature] V2 verification error: ${error.message}`, error, "PlivoWebhook");
    return false;
  }
}

/**
 * Verifies a Plivo webhook using the auth token for the given credential, and returns whether
 * the caller should proceed. Plivo signs every callback it sends, so a request with no signature
 * header is not "an account that hasn't turned signing on" - it is someone who is not Plivo.
 * These routes sit outside the /api auth gate and a tenant's phone number is public, so letting
 * an unverifiable request through lets anyone start billed AI calls on that tenant's number,
 * drain their credits, hold a conversation with their agent and finalize their live calls.
 * Every branch therefore fails closed: missing signature, bad digest, or a credential we cannot
 * resolve an auth token for.
 */
export async function isPlivoWebhookAuthentic(
  req: Request,
  credentialId: string | null | undefined,
  fullUrl: string,
  context: string
): Promise<boolean> {
  if (!credentialId) {
    logger.error(`[Plivo Signature] No credential associated with ${context}, cannot verify - rejecting`, undefined, "PlivoWebhook");
    return false;
  }
  const [credential] = await db
    .select()
    .from(plivoCredentials)
    .where(eq(plivoCredentials.id, credentialId))
    .limit(1);
  if (!credential?.authToken) {
    logger.error(`[Plivo Signature] Credential ${credentialId} has no auth token, cannot verify - rejecting`, undefined, "PlivoWebhook");
    return false;
  }
  const result = verifyPlivoWebhookSignature(req, credential.authToken, fullUrl);
  if (
    result === "valid" ||
    isPlivoV3SignatureValidForBody(req, credential.authToken, fullUrl) ||
    isPlivoV2SignatureValid(req, credential.authToken, fullUrl)
  ) {
    return true;
  }
  logger.error(
    `[Plivo Signature] ${result === "missing" ? "No signature header" : "Invalid signature"} on ${context} - rejecting`,
    undefined,
    "PlivoWebhook"
  );
  return false;
}

/**
 * Resolves the Plivo credential behind an existing call row, so the per-call callbacks
 * (/voice/:callId, /status/:callId) can be signature-checked the same way the inbound ones are.
 * Outbound calls record the credential in metadata; inbound rows fall back to the credential on
 * the phone number the call came in on.
 */
async function getCallWebhookCredential(callId: string): Promise<{ exists: boolean; credentialId: string | null }> {
  const [call] = await db
    .select({ metadata: plivoCalls.metadata, plivoPhoneNumberId: plivoCalls.plivoPhoneNumberId })
    .from(plivoCalls)
    .where(eq(plivoCalls.id, callId))
    .limit(1);

  if (!call) {
    return { exists: false, credentialId: null };
  }

  const metadataCredentialId = (call.metadata as Record<string, unknown> | null)?.plivoCredentialId;
  if (typeof metadataCredentialId === "string" && metadataCredentialId) {
    return { exists: true, credentialId: metadataCredentialId };
  }

  if (call.plivoPhoneNumberId) {
    const [phoneRecord] = await db
      .select({ plivoCredentialId: plivoPhoneNumbers.plivoCredentialId })
      .from(plivoPhoneNumbers)
      .where(eq(plivoPhoneNumbers.id, call.plivoPhoneNumberId))
      .limit(1);
    return { exists: true, credentialId: phoneRecord?.plivoCredentialId || null };
  }

  return { exists: true, credentialId: null };
}

/**
 * The recording callbacks carry a URL that we store on the call and later hand to the tenant's
 * UI and to the server-side recording fetch, so it is untrusted input: only keep URLs on hosts
 * Plivo actually serves recordings from (media on plivo.com, or the S3 buckets its <Record>
 * callbacks hand back), otherwise a forged callback repoints a tenant's call history somewhere
 * of the attacker's choosing. Mirrors the host check the recording fetcher applies on read.
 */
function isPlivoRecordingUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (host === "plivo.com" || host.endsWith(".plivo.com")) {
    return true;
  }
  return /(^|\.)s3([.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host);
}

export function setupPlivoWebhooks(app: Express, baseUrl: string): void {
  /**
   * Answer URL - Called when a call is initiated or received
   * Returns XML to connect the call to the audio stream
   * 
   * For outbound calls: callId is in the URL path
   * For inbound calls: lookup by phone number
   */
  app.post("/api/plivo/voice/answer", async (req: Request, res: Response) => {
    try {
      const { CallUUID, From, To, Direction } = req.body;
      
      logger.info(`Answer: ${CallUUID} from ${From} to ${To} (${Direction})`, undefined, "PlivoWebhook");

      const streamUrl = getStreamUrl(baseUrl, CallUUID);

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">
    ${streamUrl}
  </Stream>
</Response>`;

      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Answer error", error, "PlivoWebhook");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
  });

  /**
   * Answer URL with call ID path - for outbound calls
   */
  app.post("/api/plivo/voice/:callId", async (req: Request, res: Response) => {
    try {
      const { callId } = req.params;
      const { CallUUID, From, To, Direction } = req.body;
      
      logger.info(`Answer for call ${callId}: ${CallUUID} from ${From} to ${To} (${Direction})`, undefined, "PlivoWebhook");

      // Update the call record with Plivo UUID
      if (callId && CallUUID) {
        // The write below stamps a caller-supplied CallUUID onto an existing call row - the same
        // UUID the media stream is later resolved by - so without a signature check anyone could
        // repoint another tenant's in-flight call at a UUID of their choosing. A callId matching
        // no row writes nothing either way, so leave that path alone.
        const callCredential = await getCallWebhookCredential(callId);
        if (callCredential.exists) {
          const authentic = await isPlivoWebhookAuthentic(
            req,
            callCredential.credentialId,
            getWebhookUrl(baseUrl, `/voice/${callId}`),
            `answer callback for call ${callId}`
          );
          if (!authentic) {
            res.set("Content-Type", "text/xml");
            return res.status(403).send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
          }

          await db
            .update(plivoCalls)
            .set({ plivoCallUuid: CallUUID })
            .where(eq(plivoCalls.id, callId));
        }
      }

      const streamUrl = getStreamUrl(baseUrl, CallUUID);

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">
    ${streamUrl}
  </Stream>
</Response>`;

      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Answer error", error, "PlivoWebhook");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
  });

  /**
   * Status callback - Called when call status changes
   */
  app.post("/api/plivo/voice/status", async (req: Request, res: Response) => {
    try {
      const { CallUUID, CallStatus, Duration, HangupCause, From, To } = req.body;
      
      logger.info(`Status: ${CallUUID} -> ${CallStatus} (duration: ${Duration}s, cause: ${HangupCause})`, undefined, "PlivoWebhook");

      // Find call by Plivo UUID
      const call = await PlivoCallService.getCallByUuid(CallUUID);

      if (call) {
        let credentialIdForCall: string | null = null;
        if (call.plivoPhoneNumberId) {
          const [phoneRecord] = await db
            .select({ plivoCredentialId: plivoPhoneNumbers.plivoCredentialId })
            .from(plivoPhoneNumbers)
            .where(eq(plivoPhoneNumbers.id, call.plivoPhoneNumberId))
            .limit(1);
          credentialIdForCall = phoneRecord?.plivoCredentialId || null;
        }
        const authentic = await isPlivoWebhookAuthentic(
          req,
          credentialIdForCall,
          getWebhookUrl(baseUrl, "/voice/status"),
          `status callback for call ${call.id}`
        );
        if (!authentic) {
          return res.sendStatus(403);
        }

        // Map Plivo status to our status enum
        const statusMap: Record<string, PlivoCallStatus> = {
          "ringing": "ringing",
          "answered": "in-progress",
          "in-progress": "in-progress",
          "completed": "completed",
          "busy": "busy",
          "failed": "failed",
          "no-answer": "no-answer",
          "canceled": "canceled",
        };

        const normalizedStatus = statusMap[CallStatus.toLowerCase()] || CallStatus.toLowerCase();
        
        await PlivoCallService.handleCallStatus(call.id, normalizedStatus as PlivoCallStatus, {
          hangupCause: HangupCause,
          rawDuration: Duration,
          from: From,
          to: To,
        });

        if (normalizedStatus === "completed") {
          CallSummarizationService.summarizeCall(call.id).catch(err => {
            logger.error(`Summarization error for ${call.id}: ${err.message}`, err, "PlivoWebhook");
          });
        }
        
        // Update flow execution status for terminal call states
        if (["completed", "failed", "busy", "no-answer", "canceled", "cancelled"].includes(normalizedStatus)) {
          try {
            const [flowExec] = await db
              .select()
              .from(flowExecutions)
              .where(eq(flowExecutions.callId, call.id))
              .limit(1);
            
            if (flowExec && (flowExec.status === "running" || flowExec.status === "pending")) {
              const execStatus = normalizedStatus === "completed" ? "completed" : "failed";
              await db
                .update(flowExecutions)
                .set({
                  status: execStatus,
                  completedAt: new Date(),
                  error: normalizedStatus !== "completed" ? `Call ended with status: ${normalizedStatus}` : null,
                })
                .where(eq(flowExecutions.id, flowExec.id));
              logger.info(`Updated flow execution ${flowExec.id} to ${execStatus}`, undefined, "PlivoWebhook");
            }
          } catch (flowExecError: any) {
            logger.warn(`Failed to update flow execution status: ${flowExecError.message}`, undefined, "PlivoWebhook");
          }
        }
      } else {
        logger.warn(`Call not found for UUID: ${CallUUID}`, undefined, "PlivoWebhook");
      }

      res.sendStatus(200);
    } catch (error: any) {
      logger.error("Status error", error, "PlivoWebhook");
      res.sendStatus(200); // Always return 200 to prevent retries
    }
  });

  /**
   * Status callback with call ID path
   */
  app.post("/api/plivo/status/:callId", async (req: Request, res: Response) => {
    try {
      const { callId } = req.params;
      const { CallUUID, CallStatus, Duration, HangupCause, From, To } = req.body;
      
      logger.info(`Status for ${callId}: ${CallStatus} (duration: ${Duration}s, cause: ${HangupCause})`, undefined, "PlivoWebhook");

      // handleCallStatus finalizes the call: it releases the OpenAI slot, fires the owner's
      // call.* webhooks and deducts credits from the call's owner. Unsigned, that is a way to
      // cut a tenant's live call short and bill them for it, so require Plivo's signature the
      // same way /voice/status does.
      const { credentialId: statusCredentialId } = await getCallWebhookCredential(callId);
      const authentic = await isPlivoWebhookAuthentic(
        req,
        statusCredentialId,
        getWebhookUrl(baseUrl, `/status/${callId}`),
        `status callback for call ${callId}`
      );
      if (!authentic) {
        return res.sendStatus(403);
      }

      // Map Plivo status to our status enum
      const statusMap: Record<string, PlivoCallStatus> = {
        "ringing": "ringing",
        "answered": "in-progress",
        "in-progress": "in-progress",
        "completed": "completed",
        "busy": "busy",
        "failed": "failed",
        "no-answer": "no-answer",
        "canceled": "canceled",
      };

      const normalizedStatus = statusMap[CallStatus?.toLowerCase()] || CallStatus?.toLowerCase() || "failed";
      
      await PlivoCallService.handleCallStatus(callId, normalizedStatus as PlivoCallStatus, {
        hangupCause: HangupCause,
        rawDuration: Duration,
        from: From,
        to: To,
        plivoCallUuid: CallUUID,
      });

      if (normalizedStatus === "completed") {
        CallSummarizationService.summarizeCall(callId).catch(err => {
          logger.error(`Summarization error for ${callId}: ${err.message}`, err, "PlivoWebhook");
        });
      }
      
      // Update flow execution status for terminal call states
      if (["completed", "failed", "busy", "no-answer", "canceled", "cancelled"].includes(normalizedStatus)) {
        try {
          const [flowExec] = await db
            .select()
            .from(flowExecutions)
            .where(eq(flowExecutions.callId, callId))
            .limit(1);
          
          if (flowExec && (flowExec.status === "running" || flowExec.status === "pending")) {
            const execStatus = normalizedStatus === "completed" ? "completed" : "failed";
            await db
              .update(flowExecutions)
              .set({
                status: execStatus,
                completedAt: new Date(),
                error: normalizedStatus !== "completed" ? `Call ended with status: ${normalizedStatus}` : null,
              })
              .where(eq(flowExecutions.id, flowExec.id));
            logger.info(`Updated flow execution ${flowExec.id} to ${execStatus}`, undefined, "PlivoWebhook");
          }
        } catch (flowExecError: any) {
          logger.warn(`Failed to update flow execution status: ${flowExecError.message}`, undefined, "PlivoWebhook");
        }
      }

      res.sendStatus(200);
    } catch (error: any) {
      logger.error("Status error", error, "PlivoWebhook");
      res.sendStatus(200);
    }
  });

  /**
   * Recording callback - Called when recording is ready
   */
  app.post("/api/plivo/voice/recording", async (req: Request, res: Response) => {
    try {
      const { CallUUID, RecordUrl, RecordingDuration } = req.body;
      
      logger.info(`Recording: ${CallUUID} -> ${RecordUrl} (${RecordingDuration}s)`, undefined, "PlivoWebhook");

      // Find call by Plivo UUID
      const call = await PlivoCallService.getCallByUuid(CallUUID);
      
      if (call) {
        if (!isPlivoRecordingUrl(RecordUrl)) {
          logger.warn(`Ignoring recording callback for ${CallUUID} with non-Plivo URL`, undefined, "PlivoWebhook");
        } else {
          await PlivoCallService.handleRecordingReady(
            call.id,
            RecordUrl,
            parseInt(RecordingDuration) || 0
          );
        }
      } else {
        logger.warn(`Call not found for recording UUID: ${CallUUID}`, undefined, "PlivoWebhook");
      }

      res.sendStatus(200);
    } catch (error: any) {
      logger.error("Recording error", error, "PlivoWebhook");
      res.sendStatus(200);
    }
  });

  /**
   * Recording callback with call ID path
   */
  app.post("/api/plivo/recording/:callId", async (req: Request, res: Response) => {
    try {
      const { callId } = req.params;
      const { CallUUID, RecordUrl, RecordingDuration } = req.body;
      
      logger.info(`Recording for ${callId}: ${RecordUrl} (${RecordingDuration}s)`, undefined, "PlivoWebhook");

      if (!isPlivoRecordingUrl(RecordUrl)) {
        logger.warn(`Ignoring recording callback for ${callId} with non-Plivo URL`, undefined, "PlivoWebhook");
        return res.sendStatus(200);
      }

      await PlivoCallService.handleRecordingReady(
        callId,
        RecordUrl,
        parseInt(RecordingDuration) || 0
      );

      res.sendStatus(200);
    } catch (error: any) {
      logger.error("Recording error", error, "PlivoWebhook");
      res.sendStatus(200);
    }
  });

  /**
   * Recording callback endpoint (new pattern)
   * Called by PlivoRecordingService when recording is ready
   * Plivo sends application/x-www-form-urlencoded with a 'response' field containing JSON string
   */
  app.post("/api/plivo/recording/callback/:callRecordId", async (req: Request, res: Response) => {
    try {
      const { callRecordId } = req.params;
      
      // Log raw request for debugging
      logger.info(`[Recording] ===== CALLBACK RECEIVED =====`, undefined, "PlivoWebhook");
      logger.info(`[Recording] Content-Type: ${req.headers["content-type"]}`, undefined, "PlivoWebhook");
      logger.info(`[Recording] Raw Body: ${JSON.stringify(req.body)}`, undefined, "PlivoWebhook");
      logger.info(`[Recording] Call Record ID: ${callRecordId}`, undefined, "PlivoWebhook");
      
      // Plivo sends data wrapped in a 'response' field as a JSON string
      // e.g., {"response": "{\"record_url\":\"...\",\"recording_id\":\"...\"}"}
      let data = req.body;
      
      // Check if data is wrapped in 'response' field as JSON string
      if (req.body.response && typeof req.body.response === "string") {
        try {
          data = JSON.parse(req.body.response);
          logger.info(`[Recording] Parsed response JSON successfully`, undefined, "PlivoWebhook");
        } catch (parseError) {
          logger.warn(`[Recording] Failed to parse response JSON: ${parseError}`, undefined, "PlivoWebhook");
        }
      }
      
      // Plivo uses snake_case in the parsed response
      const {
        CallUUID,
        RecordUrl,
        RecordingID,
        RecordingDuration,
        RecordingDurationMs,
        // snake_case variants (actual Plivo format)
        call_uuid,
        record_url,
        recording_id,
        recording_url,
        recording_duration,
        recording_duration_ms
      } = data;
      
      // Resolve field values with fallbacks
      const callUuid = call_uuid || CallUUID;
      const recordingUrl = record_url || recording_url || RecordUrl;
      const recordingIdValue = recording_id || RecordingID;
      const durationSec = parseInt(recording_duration) || parseInt(RecordingDuration) || 
                          Math.round((parseInt(recording_duration_ms) || parseInt(RecordingDurationMs) || 0) / 1000);
      
      logger.info(`[Recording] Plivo Call UUID: ${callUuid}`, undefined, "PlivoWebhook");
      logger.info(`[Recording] Recording URL: ${recordingUrl}`, undefined, "PlivoWebhook");
      logger.info(`[Recording] Recording ID: ${recordingIdValue}`, undefined, "PlivoWebhook");
      logger.info(`[Recording] Duration: ${durationSec}s`, undefined, "PlivoWebhook");

      if (recordingUrl && !isPlivoRecordingUrl(recordingUrl)) {
        logger.warn(`[Recording] Ignoring non-Plivo recording URL for ${callRecordId}`, undefined, "PlivoWebhook");
      } else if (recordingUrl) {
        await PlivoCallService.handleRecordingReady(
          callRecordId,
          recordingUrl,
          durationSec
        );
        logger.info(`[Recording] ✓ Recording saved for ${callRecordId}`, undefined, "PlivoWebhook");
      } else {
        logger.warn(`[Recording] No recording URL in callback for ${callRecordId}`, undefined, "PlivoWebhook");
        logger.warn(`[Recording] Available fields: ${Object.keys(data).join(", ")}`, undefined, "PlivoWebhook");
      }

      res.sendStatus(200);
    } catch (error: any) {
      logger.error(`[Recording] Callback error: ${error.message}`, error, "PlivoWebhook");
      res.sendStatus(200);
    }
  });

  /**
   * Transfer webhook - Returns XML to dial the transfer target
   * Called when a call is redirected for transfer
   * Supports both GET and POST methods for Plivo compatibility
   */
  const handleTransferWebhook = async (req: Request, res: Response) => {
    try {
      const { target, callerId } = req.query;
      const CallUUID = req.body?.CallUUID || req.query?.CallUUID || "unknown";
      
      logger.info(`[Transfer XML] ===== PLIVO REQUESTED TRANSFER XML =====`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Call UUID: ${CallUUID}`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Target: ${target}`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Caller ID: ${callerId}`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Method: ${req.method}`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Query params: ${JSON.stringify(req.query)}`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Body: ${JSON.stringify(req.body)}`, undefined, "PlivoWebhook");
      logger.info(`[Transfer XML] Headers: ${JSON.stringify(req.headers)}`, undefined, "PlivoWebhook");

      if (!target || typeof target !== "string") {
        logger.error("[Transfer XML] Target missing!", undefined, "PlivoWebhook");
        res.set("Content-Type", "text/xml");
        res.send(generateHangupXML("Sorry, transfer could not be completed."));
        return;
      }

      const callerIdStr = (callerId as string) || "";
      const xml = generateTransferXML(target, callerIdStr);
      
      logger.info(`[Transfer XML] Returning XML:`, undefined, "PlivoWebhook");
      logger.info(xml, undefined, "PlivoWebhook");
      
      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("[Transfer XML] Error generating XML", error, "PlivoWebhook");
      res.set("Content-Type", "text/xml");
      res.send(generateHangupXML("Sorry, an error occurred during transfer."));
    }
  };
  
  // Support both GET and POST for transfer webhook
  app.get("/api/plivo/voice/transfer", handleTransferWebhook);
  app.post("/api/plivo/voice/transfer", handleTransferWebhook);

  /**
   * Hangup webhook - Returns XML to end the call gracefully
   */
  app.post("/api/plivo/voice/hangup", async (req: Request, res: Response) => {
    try {
      const { message } = req.query;
      const { CallUUID } = req.body;
      
      logger.info(`Hangup request for ${CallUUID}`, undefined, "PlivoWebhook");

      const messageStr = typeof message === "string" ? message : "Thank you for calling. Goodbye!";
      const xml = generateHangupXML(messageStr);
      
      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Hangup error", error, "PlivoWebhook");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
  });

  /**
   * Health check for incoming endpoint - allows testing if URL is reachable
   */
  app.get("/api/plivo/incoming", async (req: Request, res: Response) => {
    logger.info("Incoming endpoint health check (GET)", undefined, "PlivoWebhook");
    res.json({ status: "ok", endpoint: "/api/plivo/incoming", method: "GET", message: "Plivo incoming webhook endpoint is accessible" });
  });

  /**
   * Incoming call handler - Routes inbound calls to appropriate agents
   */
  app.post("/api/plivo/incoming", async (req: Request, res: Response) => {
    try {
      // Log raw request for debugging
      console.log("📞 [Plivo Incoming] Raw request received:", {
        body: req.body,
        headers: {
          "content-type": req.headers["content-type"],
          "user-agent": req.headers["user-agent"],
        },
      });
      
      const { CallUUID, From, To, Direction } = req.body;
      
      logger.info(`Incoming call: ${CallUUID} from ${From} to ${To}`, undefined, "PlivoWebhook");

      // Normalize phone numbers - trim whitespace and remove + prefix
      const normalizedTo = (To || "").toString().trim().replace(/^\+/, "");
      const normalizedFrom = (From || "").toString().trim().replace(/^\+/, "");
      
      logger.info(`Normalized To: ${normalizedTo}`, undefined, "PlivoWebhook");

      // Find the phone number and associated agent
      const [phoneNumber] = await db
        .select()
        .from(plivoPhoneNumbers)
        .where(eq(plivoPhoneNumbers.phoneNumber, normalizedTo))
        .limit(1);

      // The webhook-signature check and the agent lookup both depend only on the phone-number
      // row just fetched above (not on each other), so run them concurrently rather than
      // sequentially. The agent lookup result is only used later, after the auth check passes.
      let agent: any;
      if (phoneNumber) {
        const [authentic, agentRows] = await Promise.all([
          isPlivoWebhookAuthentic(
            req,
            phoneNumber.plivoCredentialId,
            getWebhookUrl(baseUrl, "/incoming"),
            `incoming call to ${normalizedTo}`
          ),
          phoneNumber.assignedAgentId
            ? db.select().from(agents).where(eq(agents.id, phoneNumber.assignedAgentId)).limit(1)
            : Promise.resolve([] as any[])
        ]);
        if (!authentic) {
          res.set("Content-Type", "text/xml");
          return res.status(403).send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
        }
        agent = agentRows[0];
      }

      // Trigger inbound_call.received early if we have a phone record. Not awaited: this
      // delivers a real outbound HTTP POST to the customer's webhook URL (up to 3 retries,
      // 30s timeout each) and must never block the call-answer XML response.
      if (phoneNumber?.userId) {
        webhookDeliveryService.triggerEvent(phoneNumber.userId, "inbound_call.received", {
          callId: null,
          callSid: CallUUID,
          direction: "inbound",
          status: "received",
          fromNumber: normalizedFrom,
          toNumber: normalizedTo,
          agentId: phoneNumber.assignedAgentId || null,
          phoneNumberId: phoneNumber.id,
        })
          .then(() => logger.info(`Triggered inbound_call.received webhook for incoming call ${CallUUID}`, undefined, "PlivoWebhook"))
          .catch((webhookError: any) => logger.error(`Failed to trigger inbound_call.received webhook: ${webhookError.message}`, undefined, "PlivoWebhook"));
      }

      if (!phoneNumber) {
        logger.error(`Phone number not found: ${normalizedTo} (raw: ${To})`, undefined, "PlivoWebhook");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, this number is not configured. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }

      // Check if there's an assigned agent
      if (!phoneNumber.assignedAgentId) {
        logger.error(`No agent assigned to phone: ${To}`, undefined, "PlivoWebhook");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, this line is not currently available. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }

      if (!agent) {
        logger.error(`Agent not found: ${phoneNumber.assignedAgentId}`, undefined, "PlivoWebhook");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, the agent is not available. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }

      // Get user for credit check
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, agent.userId))
        .limit(1);

      if (!user || user.credits < 1) {
        logger.error("User has insufficient credits", undefined, "PlivoWebhook");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, the service is temporarily unavailable. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }

      // Reserve an OpenAI slot
      const tier = OpenAIPoolService.getModelTierForUser(user.planType);
      const openaiCredential = await OpenAIPoolService.reserveSlot(tier);

      if (!openaiCredential) {
        logger.error("No OpenAI capacity available", undefined, "PlivoWebhook");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>We are experiencing high demand. Please try again later.</Speak>
  <Hangup/>
</Response>`);
        return;
      }

      // Create incoming call record
      let callRecord: any = null;
      try {
        callRecord = await PlivoCallService.createIncomingCall({
          fromNumber: normalizedFrom,
          toNumber: normalizedTo,
          plivoCallUuid: CallUUID,
          agentId: agent.id,
          plivoPhoneNumberId: phoneNumber.id,
          userId: agent.userId,
          openaiCredentialId: openaiCredential.id,
          plivoCredentialId: phoneNumber.plivoCredentialId || undefined,
        });
      } catch (createError: any) {
        // Release the slot if call record creation fails
        await OpenAIPoolService.releaseSlot(openaiCredential.id);
        throw createError;
      }

      // Trigger inbound_call.answered webhook - call has been answered by AI agent.
      // Not awaited - see comment on the inbound_call.received trigger above.
      webhookDeliveryService.triggerEvent(agent.userId, "inbound_call.answered", {
        callId: callRecord?.id || null,
        callSid: CallUUID,
        direction: "inbound",
        status: "in-progress",
        fromNumber: normalizedFrom,
        toNumber: normalizedTo,
        agentId: agent.id,
        phoneNumberId: phoneNumber.id,
      })
        .then(() => logger.info(`Triggered inbound_call.answered webhook for call ${CallUUID}`, undefined, "PlivoWebhook"))
        .catch((webhookError: any) => logger.error(`Failed to trigger inbound_call.answered webhook: ${webhookError.message}`, undefined, "PlivoWebhook"));

      // Return stream XML
      const streamUrl = getStreamUrl(baseUrl, CallUUID);

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">
    ${streamUrl}
  </Stream>
</Response>`;

      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Incoming call error", error, "PlivoWebhook");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, an error occurred. Goodbye.</Speak>
  <Hangup/>
</Response>`);
    }
  });

  /**
   * Transfer XML endpoint - Called by Plivo Transfer API
   * Returns Dial XML to connect the call to the transfer target
   */
  app.get("/api/plivo/voice/transfer", (req: Request, res: Response) => {
    const { target, callerId } = req.query;
    
    logger.info(`[TransferXML] ===== TRANSFER XML ENDPOINT CALLED =====`, undefined, "PlivoWebhook");
    logger.info(`[TransferXML] Target: ${target}`, undefined, "PlivoWebhook");
    logger.info(`[TransferXML] Caller ID: ${callerId}`, undefined, "PlivoWebhook");
    
    if (!target) {
      logger.error(`[TransferXML] No target number provided!`, undefined, "PlivoWebhook");
      res.set("Content-Type", "application/xml");
      return res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
    
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Dial callerId="${callerId || ""}" timeout="30" timeLimit="3600">
    <Number>${target}</Number>
  </Dial>
</Response>`;
    
    logger.info(`[TransferXML] Returning Dial XML:`, undefined, "PlivoWebhook");
    logger.info(xml, undefined, "PlivoWebhook");
    logger.info(`[TransferXML] ===== TRANSFER XML SENT =====`, undefined, "PlivoWebhook");
    
    res.set("Content-Type", "application/xml");
    res.send(xml);
  });

  /**
   * Post-stream webhook - Fallback handler (kept for compatibility)
   * With the new Transfer API + Stop Stream approach, this is rarely needed
   */
  app.post("/api/plivo/voice/post-stream", (req: Request, res: Response) => {
    const callUuid = req.query.callUuid as string;
    const { CallUUID, StreamAction } = req.body;
    
    logger.info(`[PostStream] ===== POST-STREAM CALLBACK RECEIVED =====`, undefined, "PlivoWebhook");
    logger.info(`[PostStream] Query callUuid: ${callUuid}`, undefined, "PlivoWebhook");
    logger.info(`[PostStream] Body CallUUID: ${CallUUID}`, undefined, "PlivoWebhook");
    logger.info(`[PostStream] StreamAction: ${StreamAction}`, undefined, "PlivoWebhook");
    logger.info(`[PostStream] Full body: ${JSON.stringify(req.body)}`, undefined, "PlivoWebhook");
    
    // Use query param callUuid or body CallUUID
    const effectiveCallUuid = callUuid || CallUUID;
    
    if (!effectiveCallUuid) {
      logger.error(`[PostStream] No call UUID provided!`, undefined, "PlivoWebhook");
      res.set("Content-Type", "application/xml");
      return res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
    
    const pendingTransfer = AudioBridgeService.getPendingTransfer(effectiveCallUuid);
    
    if (pendingTransfer) {
      logger.info(`[PostStream] ===== PENDING TRANSFER FOUND =====`, undefined, "PlivoWebhook");
      logger.info(`[PostStream] Target: ${pendingTransfer.targetNumber}`, undefined, "PlivoWebhook");
      logger.info(`[PostStream] Caller ID: ${pendingTransfer.callerId}`, undefined, "PlivoWebhook");
      
      // Clear the pending transfer before responding
      AudioBridgeService.clearPendingTransfer(effectiveCallUuid);
      
      // Return Dial XML to transfer the call
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Dial callerId="${pendingTransfer.callerId}">
    <Number>${pendingTransfer.targetNumber}</Number>
  </Dial>
</Response>`;
      
      logger.info(`[PostStream] Returning Dial XML:`, undefined, "PlivoWebhook");
      logger.info(xml, undefined, "PlivoWebhook");
      logger.info(`[PostStream] ===== TRANSFER XML SENT =====`, undefined, "PlivoWebhook");
      
      res.set("Content-Type", "application/xml");
      return res.send(xml);
    }
    
    logger.info(`[PostStream] No pending transfer found, returning Hangup`, undefined, "PlivoWebhook");
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Hangup/>
</Response>`;
    
    res.set("Content-Type", "application/xml");
    res.send(xml);
  });

  logger.info("Plivo webhook routes registered", undefined, "PlivoWebhook");
}
