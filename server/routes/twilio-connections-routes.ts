"use strict";

import { Router, Response } from "express";
import { RouteContext, AuthRequest } from "./common";
import { eq, and } from "drizzle-orm";
import { userTwilioCredentials, phoneNumbers } from "@shared/schema";
import { getTwilioClientFromCredentials } from "../services/twilio-connector";
import { ElevenLabsPoolService } from "../services/elevenlabs-pool";
import { sealTwilioAuthToken, openTwilioAuthToken } from "../services/twilio-credential-secret";

const UNREADABLE_TOKEN = "This Twilio account's saved auth token can no longer be read. Disconnect it and connect it again.";

async function verifyTwilioCredentials(accountSid: string, authToken: string): Promise<{ ok: true; accountName: string } | { ok: false; error: string }> {
  try {
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}.json`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    const text = await response.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      // non-JSON error body — fall through to the generic message below
    }
    if (response.ok && data) {
      return { ok: true, accountName: data.friendly_name || accountSid };
    }
    return { ok: false, error: data?.message || `Twilio rejected these credentials (${response.status})` };
  } catch (error: any) {
    return { ok: false, error: error.message || "Could not reach Twilio to verify these credentials" };
  }
}

/** Never return the auth token to the client once saved — same convention as every other
 * credential list endpoint in this app (admin settings masks secrets before responding). */
function toPublicCredential(row: typeof userTwilioCredentials.$inferSelect) {
  return {
    id: row.id,
    friendlyName: row.friendlyName,
    accountSid: row.accountSid,
    isActive: row.isActive,
    createdAt: row.createdAt,
  };
}

export function createTwilioConnectionsRoutes(ctx: RouteContext): Router {
  const router = Router();
  const { db, authenticateHybrid, strictRateLimiter } = ctx;

  router.get("/api/twilio-connections", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const rows = await db.select().from(userTwilioCredentials).where(eq(userTwilioCredentials.userId, req.userId!));
      res.json(rows.map(toPublicCredential));
    } catch (error: any) {
      console.error("[Twilio Connections] List error:", error);
      res.status(500).json({ error: "Failed to list connected Twilio accounts" });
    }
  });

  router.post("/api/twilio-connections", strictRateLimiter, authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { accountSid, authToken, friendlyName } = req.body as { accountSid?: string; authToken?: string; friendlyName?: string };
      if (!accountSid?.trim() || !authToken?.trim()) {
        return res.status(400).json({ error: "Account SID and Auth Token are required" });
      }

      const verification = await verifyTwilioCredentials(accountSid.trim(), authToken.trim());
      if (!verification.ok) {
        return res.status(400).json({ error: `Could not verify these Twilio credentials: ${verification.error}` });
      }

      const [row] = await db
        .insert(userTwilioCredentials)
        .values({
          userId: req.userId!,
          accountSid: accountSid.trim(),
          authToken: sealTwilioAuthToken(authToken.trim()),
          friendlyName: friendlyName?.trim() || verification.accountName,
        })
        .returning();

      res.status(201).json(toPublicCredential(row));
    } catch (error: any) {
      console.error("[Twilio Connections] Create error:", error);
      res.status(500).json({ error: "Failed to connect Twilio account" });
    }
  });

  router.delete("/api/twilio-connections/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const [row] = await db
        .select({ id: userTwilioCredentials.id })
        .from(userTwilioCredentials)
        .where(and(eq(userTwilioCredentials.id, req.params.id), eq(userTwilioCredentials.userId, req.userId!)))
        .limit(1);
      if (!row) {
        return res.status(404).json({ error: "Connected Twilio account not found" });
      }

      // Numbers already imported under this credential keep working (phoneNumbers.twilioCredentialId
      // is ON DELETE SET NULL) — they just fall back to the platform's global Twilio credential for
      // any future webhook updates, same as a purchased number. Deleting here never touches Twilio
      // itself or removes the numbers from this platform.
      await db.delete(userTwilioCredentials).where(eq(userTwilioCredentials.id, req.params.id));
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Twilio Connections] Delete error:", error);
      res.status(500).json({ error: "Failed to disconnect Twilio account" });
    }
  });

  // Lists numbers in the user's connected Twilio account, flagging which are already
  // imported into this platform so the UI can grey those out.
  router.get("/api/twilio-connections/:id/numbers", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const [credential] = await db
        .select()
        .from(userTwilioCredentials)
        .where(and(eq(userTwilioCredentials.id, req.params.id), eq(userTwilioCredentials.userId, req.userId!)))
        .limit(1);
      if (!credential) {
        return res.status(404).json({ error: "Connected Twilio account not found" });
      }
      const authToken = openTwilioAuthToken(credential.authToken);
      if (!authToken) {
        return res.status(409).json({ error: UNREADABLE_TOKEN });
      }

      const client = getTwilioClientFromCredentials(credential.accountSid, authToken);
      const twilioNumbers = await client.incomingPhoneNumbers.list({ limit: 200 });

      // Membership check against every SID already in this platform — realistically a few
      // hundred rows at most, so a full-table SID fetch + client-side Set lookup is simpler
      // than building an IN(...) clause here.
      const allExistingSids = new Set(
        (await db.select({ twilioSid: phoneNumbers.twilioSid }).from(phoneNumbers)).map((r) => r.twilioSid)
      );

      res.json(
        twilioNumbers.map((n) => ({
          sid: n.sid,
          phoneNumber: n.phoneNumber,
          friendlyName: n.friendlyName,
          capabilities: n.capabilities,
          alreadyImported: allExistingSids.has(n.sid),
        }))
      );
    } catch (error: any) {
      console.error("[Twilio Connections] List numbers error:", error);
      res.status(500).json({ error: "Failed to list numbers from this Twilio account. The credentials may have been revoked." });
    }
  });

  router.post("/api/twilio-connections/:id/import", strictRateLimiter, authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const [credential] = await db
        .select()
        .from(userTwilioCredentials)
        .where(and(eq(userTwilioCredentials.id, req.params.id), eq(userTwilioCredentials.userId, req.userId!)))
        .limit(1);
      if (!credential) {
        return res.status(404).json({ error: "Connected Twilio account not found" });
      }

      const { sid } = req.body as { sid?: string };
      if (!sid) {
        return res.status(400).json({ error: "sid is required" });
      }
      const authToken = openTwilioAuthToken(credential.authToken);
      if (!authToken) {
        return res.status(409).json({ error: UNREADABLE_TOKEN });
      }

      const [alreadyImported] = await db.select({ id: phoneNumbers.id }).from(phoneNumbers).where(eq(phoneNumbers.twilioSid, sid)).limit(1);
      if (alreadyImported) {
        return res.status(409).json({ error: "This number has already been imported" });
      }

      // Confirm the number is actually in this Twilio account (not just any SID the client sent).
      const client = getTwilioClientFromCredentials(credential.accountSid, authToken);
      let twilioNumber;
      try {
        twilioNumber = await client.incomingPhoneNumbers(sid).fetch();
      } catch {
        return res.status(404).json({ error: "That number was not found in this Twilio account" });
      }

      const [dbPhoneNumber] = await db
        .insert(phoneNumbers)
        .values({
          userId: req.userId!,
          phoneNumber: twilioNumber.phoneNumber,
          twilioSid: twilioNumber.sid,
          twilioCredentialId: credential.id,
          friendlyName: twilioNumber.friendlyName || twilioNumber.phoneNumber,
          // Twilio's incoming-phone-number resource doesn't return a country field on
          // fetch() — the schema column already defaults to "US" for the same reason.
          capabilities: {
            voice: !!twilioNumber.capabilities?.voice,
            sms: !!twilioNumber.capabilities?.sms,
            mms: !!twilioNumber.capabilities?.mms,
          },
          status: "active",
        })
        .returning();

      // Best-effort sync to ElevenLabs so this number is immediately usable by ElevenLabs-engine
      // agents too (the same as a purchased number gets synced at purchase time), using the
      // caller's OWN Twilio credentials rather than the platform's global one. Not fatal if it
      // fails — the number is still usable by OpenAI/twilio_openai-engine agents either way, and
      // the ElevenLabs incoming-connections flow will retry the sync when a user connects an
      // ElevenLabs agent to it.
      try {
        const elevenLabsResolved = await ElevenLabsPoolService.resolveApiKeyForAgentCreation(req.userId!);
        if (elevenLabsResolved) {
          const { ElevenLabsService } = await import("../services/elevenlabs");
          const elevenLabsService = new ElevenLabsService(elevenLabsResolved.apiKey);
          const synced = await elevenLabsService.syncPhoneNumberToElevenLabs({
            phoneNumber: twilioNumber.phoneNumber,
            twilioAccountSid: credential.accountSid,
            twilioAuthToken: authToken,
            label: dbPhoneNumber.friendlyName || twilioNumber.phoneNumber,
          });
          await db
            .update(phoneNumbers)
            .set({ elevenLabsPhoneNumberId: synced.phone_number_id, elevenLabsCredentialId: elevenLabsResolved.credentialId })
            .where(eq(phoneNumbers.id, dbPhoneNumber.id));
        }
      } catch (syncError: any) {
        console.error("[Twilio Connections] Non-fatal ElevenLabs sync failure on import:", syncError.message);
      }

      res.status(201).json({ success: true, phoneNumber: dbPhoneNumber });
    } catch (error: any) {
      console.error("[Twilio Connections] Import error:", error);
      res.status(500).json({ error: "Failed to import this number" });
    }
  });

  return router;
}
