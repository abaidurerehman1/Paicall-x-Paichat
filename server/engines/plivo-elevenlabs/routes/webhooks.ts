"use strict";
/**
 * ============================================================
 * Plivo-ElevenLabs SIP Trunk - Webhook Routes
 * 
 * Handles Plivo SIP trunk webhooks for ElevenLabs integration.
 * ISOLATED from Twilio+ElevenLabs and Plivo+OpenAI systems.
 * ============================================================
 */

import type { Express, Request, Response } from "express";
import { getSipStreamUrl } from "../config/config";
import { ElevenLabsBridgeService } from "../services/elevenlabs-bridge.service";
import { db } from "../../../db";
import { agents, plivoPhoneNumbers, sipPhoneNumbers, sipTrunks, plivoCredentials, users, flowExecutions, plivoCalls } from "@shared/schema";
import { eq } from "drizzle-orm";
import { logger } from "../../../utils/logger";
import { ElevenLabsPoolService } from "../../../services/elevenlabs-pool";
import { verifyPlivoWebhookSignature } from "../../../middleware/plivoWebhookValidation";
import plivo from "plivo";
import { elevenLabsKey } from "../../../services/platform-keys";
import { takesFirstMessageOverride } from "../../../services/elevenlabs";

/**
 * Plivo folds the sorted POST fields into the V3 digest, but the shared verifier hashes the URL
 * on its own (it passes no params to validateV3Signature), so a genuinely signed callback that
 * carries a body reads as "invalid" there - and because that verifier checks V3 before V2, it
 * never falls back either. Rejecting on that alone would 403 every real Plivo callback.
 * Re-check with the body before rejecting: this can only turn a real Plivo HMAC into a pass,
 * never an unsigned or forged one. Mirrors isPlivoV3SignatureValidForBody in the sibling
 * server/engines/plivo/routes/plivo-webhooks.ts.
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
    logger.error(`[Plivo-ElevenLabs Signature] V3 verification error: ${error.message}`, error, "PlivoElevenLabs");
    return false;
  }
}

/**
 * Collects every Plivo auth token that could legitimately have signed a webhook for this call:
 * - the credential mapped to the dialled number via plivoPhoneNumbers.plivoCredentialId (the same
 *   lookup the sibling Plivo+OpenAI engine uses),
 * - the Plivo SIP trunk that owns the number - numbers that exist only in sipPhoneNumbers carry no
 *   plivoCredentialId, and their callbacks are signed with the trunk's own auth token
 *   (sipTrunks.password, the same value outbound-call.service.ts calls Plivo with),
 * - the trunk behind an in-flight outbound session, whose `To` is the callee and therefore resolves
 *   to nothing on our side - the session's fromNumber is our SIP number,
 * - and finally the platform's active Plivo credentials, for accounts whose numbers aren't mapped
 *   in either table.
 * Empty means the request is unverifiable and the caller must reject it.
 */
async function resolvePlivoAuthTokens(
  toNumber: string | undefined,
  sessionKey: string | undefined,
  preFetchedCredentialId?: string | null
): Promise<string[]> {
  const tokens = new Set<string>();

  // Allow callers that already fetched the plivoPhoneNumbers row (e.g. the incoming-call
  // handler, which needs the full row for agent routing anyway) to pass the credential id
  // through directly instead of us re-querying the same row here.
  let plivoCredentialId = preFetchedCredentialId;
  if (plivoCredentialId === undefined && toNumber) {
    const [phone] = await db
      .select({ plivoCredentialId: plivoPhoneNumbers.plivoCredentialId })
      .from(plivoPhoneNumbers)
      .where(eq(plivoPhoneNumbers.phoneNumber, toNumber))
      .limit(1);
    plivoCredentialId = phone?.plivoCredentialId ?? null;
  }
  if (plivoCredentialId) {
    const [credential] = await db
      .select()
      .from(plivoCredentials)
      .where(eq(plivoCredentials.id, plivoCredentialId))
      .limit(1);
    if (credential?.authToken) {
      tokens.add(credential.authToken);
    }
  }

  const trunkNumbers: string[] = [];
  if (toNumber) {
    trunkNumbers.push(toNumber);
  }
  if (sessionKey) {
    const session = ElevenLabsBridgeService.getSession(sessionKey);
    if (session?.fromNumber) {
      trunkNumbers.push(session.fromNumber);
    }
  }
  for (const number of trunkNumbers) {
    const [trunk] = await db
      .select({ provider: sipTrunks.provider, password: sipTrunks.password })
      .from(sipPhoneNumbers)
      .innerJoin(sipTrunks, eq(sipPhoneNumbers.sipTrunkId, sipTrunks.id))
      .where(eq(sipPhoneNumbers.phoneNumber, number))
      .limit(1);
    if (trunk?.provider === "plivo" && trunk.password) {
      tokens.add(trunk.password);
    }
  }

  const platformCredentials = await db
    .select({ authToken: plivoCredentials.authToken })
    .from(plivoCredentials)
    .where(eq(plivoCredentials.isActive, true));
  for (const credential of platformCredentials) {
    if (credential.authToken) {
      tokens.add(credential.authToken);
    }
  }

  return Array.from(tokens);
}

/**
 * Verifies a Plivo webhook against every auth token that could legitimately have signed it.
 * These routes are mounted before the /api auth gate, and /incoming in particular opens a billed
 * ElevenLabs conversation with a tenant's agent, so anything we can't tie to a Plivo account is
 * anonymous traffic and gets rejected: an unsigned request, a signature that matches no token, or
 * a call we can resolve no auth token for at all. Plivo signs every callback it sends, so a
 * missing signature header means the request didn't come from Plivo.
 */
async function isPlivoWebhookAuthentic(
  req: Request,
  toNumber: string | undefined,
  fullUrl: string,
  context: string,
  preFetchedCredentialId?: string | null,
  sessionKey?: string
): Promise<boolean> {
  const authTokens = await resolvePlivoAuthTokens(toNumber, sessionKey, preFetchedCredentialId);
  if (authTokens.length === 0) {
    logger.error(`[Plivo-ElevenLabs Signature] No Plivo auth token resolvable for ${toNumber || "unknown number"} on ${context} - rejecting`, undefined, "PlivoElevenLabs");
    return false;
  }
  for (const authToken of authTokens) {
    const result = verifyPlivoWebhookSignature(req, authToken, fullUrl);
    if (result === "valid" || isPlivoV3SignatureValidForBody(req, authToken, fullUrl)) {
      return true;
    }
    if (result === "missing") {
      // Header presence doesn't depend on which token we try, so stop at the first answer.
      logger.error(`[Plivo-ElevenLabs Signature] No signature header on ${context} - rejecting`, undefined, "PlivoElevenLabs");
      return false;
    }
  }
  logger.error(`[Plivo-ElevenLabs Signature] Invalid signature on ${context}`, undefined, "PlivoElevenLabs");
  return false;
}

export function setupPlivoElevenLabsWebhooks(app: Express, rawBaseUrl: string): void {
  // The signature is computed over the EXACT callback URL, so a trailing slash on APP_DOMAIN
  // (which getDomain() passes through verbatim) would build ".../plivo-elevenlabs//incoming"
  // and make every genuine callback fail verification. Normalize it away.
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");

  /**
   * Answer URL for SIP trunk calls
   * Returns XML with Stream instruction to connect to our WebSocket
   */
  app.post("/api/plivo-elevenlabs/voice/answer", async (req: Request, res: Response) => {
    try {
      const { CallUUID, From, To, Direction } = req.body;

      const authentic = await isPlivoWebhookAuthentic(req, To, `${baseUrl}/api/plivo-elevenlabs/voice/answer`, "voice/answer");
      if (!authentic) {
        res.set("Content-Type", "text/xml");
        res.status(403).send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
        return;
      }

      logger.info(`Answer: ${CallUUID} from ${From} to ${To} (${Direction})`, undefined, "PlivoElevenLabs");

      const streamUrl = getSipStreamUrl(CallUUID);

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">
    ${streamUrl}
  </Stream>
</Response>`;

      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Answer error", error, "PlivoElevenLabs");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
  });

  /**
   * Status callback. Registered under two paths, and BEFORE the generic /voice/:callId route
   * below - Express matches path params against any segment value, so registering /voice/:callId
   * first would swallow requests to literal /voice/status (callId would just be "status") and
   * this handler would never run:
   * - /voice/status/:callId - used for outbound calls, where :callId is the ID the bridge
   *   session was actually registered under (see outbound-call.service.ts). Plivo's own
   *   CallUUID in the body is a different identifier and can't be used to find that session.
   * - /voice/status - used for inbound calls, whose bridge session IS keyed by Plivo's real
   *   CallUUID from the start (see the /incoming handler below), so CallUUID works there.
   */
  const handleStatusCallback = async (req: Request, res: Response) => {
    try {
      const { callId } = req.params as { callId?: string };
      const { CallUUID, CallStatus, Duration, HangupCause, To } = req.body;
      const sessionKey = callId || CallUUID;

      const authentic = await isPlivoWebhookAuthentic(req, To, `${baseUrl}/api/plivo-elevenlabs/voice/status${callId ? `/${callId}` : ""}`, "voice/status", undefined, sessionKey);
      if (!authentic) {
        res.sendStatus(403);
        return;
      }

      logger.info(`Status: ${CallUUID} -> ${CallStatus} (duration: ${Duration}s, cause: ${HangupCause})`, undefined, "PlivoElevenLabs");

      if (CallStatus === "completed" || CallStatus === "failed" || CallStatus === "busy" || CallStatus === "no-answer") {
        const result = await ElevenLabsBridgeService.endSession(sessionKey);
        logger.info(`Session ended: duration=${result.duration}s, transcript parts=${result.transcript.length}`, undefined, "PlivoElevenLabs");
        
        // Update flow execution status - find the call by Plivo UUID first
        try {
          const [call] = await db
            .select()
            .from(plivoCalls)
            .where(eq(plivoCalls.plivoCallUuid, CallUUID))
            .limit(1);
          
          if (call) {
            const [flowExec] = await db
              .select()
              .from(flowExecutions)
              .where(eq(flowExecutions.callId, call.id))
              .limit(1);
            
            if (flowExec && (flowExec.status === "running" || flowExec.status === "pending")) {
              const execStatus = CallStatus === "completed" ? "completed" : "failed";
              await db
                .update(flowExecutions)
                .set({
                  status: execStatus,
                  completedAt: new Date(),
                  error: CallStatus !== "completed" ? `Call ended with status: ${CallStatus}` : null,
                })
                .where(eq(flowExecutions.id, flowExec.id));
              logger.info(`Updated flow execution ${flowExec.id} to ${execStatus}`, undefined, "PlivoElevenLabs");
            }
          }
        } catch (flowExecError: any) {
          logger.warn(`Failed to update flow execution status: ${flowExecError.message}`, undefined, "PlivoElevenLabs");
        }
      }
      
      res.sendStatus(200);
    } catch (error: any) {
      logger.error("Status error", error, "PlivoElevenLabs");
      res.sendStatus(200);
    }
  };
  app.post("/api/plivo-elevenlabs/voice/status/:callId", handleStatusCallback);
  app.post("/api/plivo-elevenlabs/voice/status", handleStatusCallback);

  /**
   * Answer URL with call ID path (for outbound calls). Must be registered after the /voice/status
   * routes above (see comment there on Express route-matching order).
   *
   * The stream URL MUST be built from `callId` (the ID we generated and registered the bridge
   * session under in outbound-call.service.ts), not Plivo's own `CallUUID` from the request body
   * - those are two different identifiers. Using CallUUID here meant the WebSocket stream Plivo
   * connects to never matched any session in ElevenLabsBridgeService, so hasSession() returned
   * false and every audio chunk for the entire call was silently dropped (caller and AI agent
   * never heard each other).
   */
  app.post("/api/plivo-elevenlabs/voice/:callId", async (req: Request, res: Response) => {
    try {
      const { callId } = req.params;
      const { CallUUID, From, To, Direction } = req.body;

      const authentic = await isPlivoWebhookAuthentic(req, To, `${baseUrl}/api/plivo-elevenlabs/voice/${callId}`, "voice/:callId", undefined, callId);
      if (!authentic) {
        res.set("Content-Type", "text/xml");
        res.status(403).send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
        return;
      }

      logger.info(`Answer for ${callId}: ${CallUUID} from ${From} to ${To} (${Direction})`, undefined, "PlivoElevenLabs");

      const streamUrl = getSipStreamUrl(callId);

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">
    ${streamUrl}
  </Stream>
</Response>`;

      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Answer error", error, "PlivoElevenLabs");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
    }
  });

  /**
   * Incoming call handler for SIP trunk
   */
  app.post("/api/plivo-elevenlabs/incoming", async (req: Request, res: Response) => {
    try {
      const { CallUUID, From, To, Direction } = req.body;

      // Fetch the phone number row once - it's needed both for signature verification
      // (credential lookup) and for agent routing below, so avoid querying it twice.
      const [plivoPhone] = await db
        .select()
        .from(plivoPhoneNumbers)
        .where(eq(plivoPhoneNumbers.phoneNumber, To))
        .limit(1);

      const authentic = await isPlivoWebhookAuthentic(req, To, `${baseUrl}/api/plivo-elevenlabs/incoming`, "incoming", plivoPhone?.plivoCredentialId ?? null);
      if (!authentic) {
        res.set("Content-Type", "text/xml");
        res.status(403).send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
        return;
      }

      logger.info(`Incoming SIP call: ${CallUUID} from ${From} to ${To}`, undefined, "PlivoElevenLabs");

      let assignedAgentId: string | null = null;

      if (plivoPhone?.assignedAgentId) {
        assignedAgentId = plivoPhone.assignedAgentId;
      } else {
        const [sipPhone] = await db
          .select()
          .from(sipPhoneNumbers)
          .where(eq(sipPhoneNumbers.phoneNumber, To))
          .limit(1);
        if (sipPhone?.agentId) {
          assignedAgentId = sipPhone.agentId;
        }
      }
      
      if (!assignedAgentId) {
        logger.error(`Phone not configured: ${To}`, undefined, "PlivoElevenLabs");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, this number is not configured. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }
      
      const [agent] = await db
        .select()
        .from(agents)
        .where(eq(agents.id, assignedAgentId))
        .limit(1);
      
      if (!agent || !agent.elevenLabsAgentId) {
        logger.error(`Agent not found or no ElevenLabs ID: ${assignedAgentId}`, undefined, "PlivoElevenLabs");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Sorry, the agent is not available. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }
      
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, agent.userId))
        .limit(1);
      
      if (!user || Number(user.credits) < 1) {
        logger.error("Insufficient credits", undefined, "PlivoElevenLabs");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Service temporarily unavailable. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }
      
      const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
      const elevenLabsApiKey = credential?.apiKey || elevenLabsKey();
      if (!elevenLabsApiKey) {
        logger.error("ElevenLabs API key not configured (no pool credential, Admin setting or env var)", undefined, "PlivoElevenLabs");
        res.set("Content-Type", "text/xml");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>Service configuration error. Goodbye.</Speak>
  <Hangup/>
</Response>`);
        return;
      }
      
      await ElevenLabsBridgeService.createSession({
        callUuid: CallUUID,
        agentId: agent.elevenLabsAgentId,
        elevenLabsApiKey,
        agentConfig: {
          agentId: agent.elevenLabsAgentId,
          // A flow agent's workflow opens the call itself (ElevenLabs drops calls that override it).
          firstMessage: (takesFirstMessageOverride(agent) && agent.firstMessage) || undefined,
          language: agent.language || "en",
        },
        fromNumber: From,
        toNumber: To,
        direction: "inbound",
      });
      
      const streamUrl = getSipStreamUrl(CallUUID);
      
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">
    ${streamUrl}
  </Stream>
</Response>`;
      
      res.set("Content-Type", "text/xml");
      res.send(xml);
    } catch (error: any) {
      logger.error("Incoming call error", error, "PlivoElevenLabs");
      res.set("Content-Type", "text/xml");
      res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Speak>An error occurred. Goodbye.</Speak>
  <Hangup/>
</Response>`);
    }
  });
  
  logger.info("Plivo-ElevenLabs SIP trunk webhook routes registered", undefined, "PlivoElevenLabs");
}
