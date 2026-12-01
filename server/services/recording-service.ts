"use strict";
import http from "http";
import https from "https";
import { URL } from "url";
import { db } from "../db";
import { agents, campaigns, incomingConnections, plivoCredentials } from "@shared/schema";
import type { Call, ElevenLabsCredential } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { widgetStorage } from "../modules/widget/widget-storage";
import { ElevenLabsService, elevenLabsService } from "./elevenlabs";
import { ElevenLabsPoolService } from "./elevenlabs-pool";
import { getTwilioClient } from "./twilio-connector";
import { storage } from "../storage";
import { validateWebhookUrl } from "../utils/url-validator";
import { deleteRecording, readRecording, saveRecording } from "./recording-store";

/**
 * A stored Plivo recordingUrl is not a trusted value: the Plivo recording callbacks that persist
 * it are unauthenticated webhook routes, so anyone can POST an arbitrary URL onto a call row.
 * Since this service fetches that URL server-side and the audio is streamed straight back to the
 * caller, an unconstrained fetch turns the recording endpoint into an arbitrary-URL read
 * primitive (cloud metadata, 127.0.0.1, anything on the private network). Only Plivo's own media
 * hosts are ever a legitimate origin for these files.
 */
const RECORDING_FETCH_TIMEOUT_MS = 20000;
const MAX_RECORDING_BYTES = 100 * 1024 * 1024;
const MAX_RECORDING_REDIRECTS = 3;

function isAllowedPlivoRecordingHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (host === "plivo.com" || host.endsWith(".plivo.com")) return true;
  // Plivo's <Record> callbacks hand back S3-hosted media URLs rather than a plivo.com host.
  if (/(^|\.)s3([.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host)) return true;
  return false;
}

/**
 * Upstream sets the Content-Type we would otherwise echo back on our own origin, so anything
 * that is not audio gets normalised rather than handed to the browser as-is.
 */
function safeAudioContentType(rawContentType: string | null | undefined): string {
  const mime = (rawContentType || "").split(";")[0].trim().toLowerCase();
  return /^audio\/[a-z0-9.+-]+$/.test(mime) ? mime : "audio/mpeg";
}

interface PinnedAudioResponse {
  status: number;
  location?: string;
  contentType: string;
  buffer: Buffer;
}

/**
 * GET the recording against the IP that validation already resolved, instead of letting the HTTP
 * client re-resolve the hostname - that would reopen a DNS-rebinding window between the check and
 * the request. Redirects are surfaced to the caller so every hop can be re-validated, and the
 * response is size- and time-capped so a hostile endpoint cannot exhaust the process.
 */
function fetchPinnedAudio(url: string, resolvedIp: string): Promise<PinnedAudioResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === "https:";
    const transport = isHttps ? https : http;
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

    const req = transport.request(
      {
        host: resolvedIp,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        headers: { Host: hostname },
        servername: isHttps ? hostname : undefined,
        timeout: RECORDING_FETCH_TIMEOUT_MS,
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;

        if (status >= 300 && status < 400 && location) {
          res.resume();
          resolve({ status, location, contentType: "", buffer: Buffer.alloc(0) });
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_RECORDING_BYTES) {
            req.destroy(new Error("Recording exceeded the maximum allowed size"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            status,
            contentType: safeAudioContentType(res.headers["content-type"]),
            buffer: Buffer.concat(chunks),
          });
        });
        res.on("error", reject);
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Recording fetch timed out"));
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * Result of a recording fetch operation
 */
export interface RecordingResult {
  audioBuffer: Buffer;
  contentType: string;
  source: "disk" | "elevenlabs" | "twilio" | "plivo" | "url";
}

/**
 * Error result when recording is not available
 */
export interface RecordingError {
  error: string;
  details?: string;
}

/**
 * RecordingService handles fetching call recordings from ElevenLabs and Twilio.
 * 
 * This service implements a dual-source recording strategy:
 * 1. ElevenLabs first (if conversation ID exists) - URLs are time-limited, so always fetch fresh
 * 2. Twilio fallback - stable URLs, used when ElevenLabs fails or has no audio
 * 
 * The service also handles credential resolution for the multi-key ElevenLabs pool,
 * ensuring recordings are fetched using the correct API key for each call.
 */
export class RecordingService {
  /**
   * Get recording audio for a call using the dual-source strategy.
   * Tries ElevenLabs first (if available), then falls back to Twilio.
   * 
   * @param call - The call record to fetch recording for
   * @returns RecordingResult with audio buffer and metadata, or RecordingError if not available
   * 
   * @example
   * ```typescript
   * const result = await recordingService.getRecordingAudio(call);
   * if ('audioBuffer' in result) {
   *   res.setHeader('Content-Type', result.contentType);
   *   res.send(result.audioBuffer);
   * } else {
   *   res.status(404).json(result);
   * }
   * ```
   */
  async getRecordingAudio(call: Call): Promise<RecordingResult | RecordingError> {
    // PLT-14: removed by the retention policy or a privacy request — never fetched from the provider again.
    if ((call.metadata as any)?.recordingDeletedAt) {
      return { error: "This recording was deleted", details: "Removed under the account's data retention policy or a privacy request" };
    }

    // The copy on our disk first: it stays when the provider no longer has the call.
    const stored = await readRecording(call.id).catch((e) => {
      console.warn(`[Recording] Saved recording for call ${call.id} not readable:`, e?.message ?? e);
      return null;
    });
    if (stored) return { ...stored, source: "disk" };

    const result = await this.fetchRecordingFromProvider(call);
    if ("audioBuffer" in result) {
      await saveRecording(call.id, result.audioBuffer, result.contentType).catch((e) =>
        console.warn(`[Recording] Recording for call ${call.id} not saved:`, e?.message ?? e),
      );
    }
    return result;
  }

  /** The recording from where the provider keeps it (ElevenLabs first, then Twilio). */
  private async fetchRecordingFromProvider(call: Call): Promise<RecordingResult | RecordingError> {
    // Check for ElevenLabs conversation ID in the dedicated field or in metadata (for widget calls)
    const elevenLabsConvId = call.elevenLabsConversationId || 
      (call.metadata as any)?.conversationId;
    
    // Check if this is an OpenAI widget call (no recording available)
    const engine = (call.metadata as any)?.engine;
    if (engine === "openai" && (call.metadata as any)?.source === "widget") {
      return {
        error: "Recording not available for OpenAI widget calls",
        details: "OpenAI Realtime API does not provide post-call recordings"
      };
    }
    
    if (elevenLabsConvId) {
      console.log(`🎙️ [Recording] Fetching ElevenLabs recording for call ${call.id} (conversation: ${elevenLabsConvId})`);
      
      const elevenLabsResult = await this.fetchElevenLabsRecording(
        elevenLabsConvId,
        call
      );
      
      if (elevenLabsResult) {
        return elevenLabsResult;
      }
      
      console.log(`📞 [Recording] Trying Twilio fallback...`);
      
      if (call.twilioSid) {
        const twilioResult = await this.fetchTwilioRecordingBySid(call.twilioSid);
        if (twilioResult) {
          return twilioResult;
        }
      } else {
        console.log(`⚠️ [Recording] No Twilio SID stored for fallback`);
      }
      
      return {
        error: "Recording not available. The call may still be processing or no recording was captured.",
        details: "Neither ElevenLabs nor Twilio have a recording available"
      };
    }
    
    if (call.recordingUrl) {
      const twilioResult = await this.fetchTwilioRecordingByUrl(call.recordingUrl);
      if (twilioResult) {
        return twilioResult;
      }
      return {
        error: "Failed to fetch recording from Twilio",
        details: "Recording URL exists but fetch failed"
      };
    }
    
    return {
      error: "No recording available for this call"
    };
  }

  /**
   * Fetch recording audio from ElevenLabs Conversational AI.
   * Resolves the correct API credential based on the call's associated agent.
   * 
   * @param conversationId - The ElevenLabs conversation ID
   * @param call - The call record (used to resolve credentials)
   * @returns RecordingResult if successful, null if recording not available
   * 
   * @remarks
   * ElevenLabs recording URLs are time-limited, so this method always fetches
   * fresh rather than using cached URLs. The audio is returned as a buffer
   * to be streamed directly to the client.
   */
  /**
   * PLT-14: deletes a call's recording from our disk and where the provider keeps it — the ElevenLabs conversation (audio and
   * transcript) and / or the Twilio recording. Best effort: returns what happened, never throws.
   */
  async deleteRecordingAtProvider(call: Pick<Call, "id" | "elevenLabsConversationId" | "recordingUrl" | "metadata"> & Partial<Call>): Promise<string[]> {
    const done: string[] = [];
    try {
      if (await deleteRecording(call.id)) done.push("disk");
    } catch (e: any) {
      console.warn(`[Recording] Saved recording for call ${call.id} not deleted:`, e?.message ?? e);
    }
    const conversationId = call.elevenLabsConversationId || (call.metadata as any)?.conversationId;
    if (conversationId) {
      try {
        const credential = await this.resolveCredentialForCall(call as Call);
        await (credential ? new ElevenLabsService(credential.apiKey) : elevenLabsService).deleteConversation(String(conversationId));
        done.push("elevenlabs");
      } catch (e: any) {
        console.warn(`[Recording] ElevenLabs conversation ${conversationId} not deleted:`, e?.message ?? e);
      }
    }
    const sid = RecordingService.twilioRecordingSid(call.recordingUrl);
    if (sid) {
      done.push(...(await RecordingService.deleteTwilioRecording(sid)));
    }
    return done;
  }

  /** The Twilio recording SID in a recording URL (…/Recordings/RE…), or null. */
  static twilioRecordingSid(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
      const u = new URL(url);
      if (u.hostname !== "api.twilio.com" && !u.hostname.endsWith(".twilio.com")) return null;
    } catch {
      return null;
    }
    return /\/Recordings\/(RE[0-9a-f]{32})/i.exec(url)?.[1] ?? null;
  }

  static async deleteTwilioRecording(sid: string): Promise<string[]> {
    try {
      const client = await getTwilioClient();
      await client.recordings(sid).remove();
      return ["twilio"];
    } catch (e: any) {
      if (e?.status === 404) return ["twilio"]; // already gone
      console.warn(`[Recording] Twilio recording ${sid} not deleted:`, e?.message ?? e);
      return [];
    }
  }

  async fetchElevenLabsRecording(
    conversationId: string,
    call: Call
  ): Promise<RecordingResult | null> {
    try {
      const credential = await this.resolveCredentialForCall(call);
      const service = credential 
        ? new ElevenLabsService(credential.apiKey) 
        : elevenLabsService;
      
      if (credential) {
        console.log(`🎙️ [Recording] Using credential: ${credential.name}`);
      }
      
      const audioResult = await service.getConversationAudio(conversationId);
      
      if (audioResult.audioBuffer) {
        return {
          audioBuffer: audioResult.audioBuffer,
          contentType: audioResult.contentType,
          source: "elevenlabs"
        };
      }
      
      console.log(`⚠️ [Recording] No audio from ElevenLabs for call ${call.id}: ${audioResult.error}`);
      return null;
    } catch (error: any) {
      console.error(`❌ [Recording] ElevenLabs recording fetch error:`, error.message);
      throw error;
    }
  }

  /**
   * Fetch recording audio from Twilio using the call SID.
   * Lists recordings for the call and fetches the audio content.
   * 
   * @param twilioSid - The Twilio call SID
   * @returns RecordingResult if successful, null if no recording found
   * 
   * @remarks
   * This method queries Twilio for recordings associated with the call SID,
   * which is more reliable than using stored recording URLs that may become stale.
   */
  async fetchTwilioRecordingBySid(twilioSid: string): Promise<RecordingResult | null> {
    try {
      const twilioClient = await getTwilioClient();
      
      console.log(`   Fetching recordings for Twilio call SID: ${twilioSid}`);
      const recordings = await twilioClient.recordings.list({
        callSid: twilioSid,
        limit: 1
      });
      
      if (recordings.length === 0) {
        console.log(`⚠️ [Recording] No Twilio recordings found for call`);
        return null;
      }
      
      const recording = recordings[0];
      console.log(`✅ [Recording] Found Twilio recording: ${recording.sid}`);
      const mediaUrl = `https://api.twilio.com${recording.uri.replace(".json", ".mp3")}`;
      
      const response = await fetch(mediaUrl, {
        headers: {
          "Authorization": `Basic ${  Buffer.from(
            `${twilioClient.username}:${twilioClient.password}`
          ).toString("base64")}`
        }
      });
      
      if (!response.ok) {
        console.log(`⚠️ [Recording] Twilio fetch failed: ${response.status}`);
        return null;
      }
      
      const buffer = await response.arrayBuffer();
      return {
        audioBuffer: Buffer.from(buffer),
        contentType: "audio/mpeg",
        source: "twilio"
      };
    } catch (error: any) {
      console.warn(`⚠️ [Recording] Twilio fallback failed: ${error.message}`);
      return null;
    }
  }

  /**
   * Fetch recording audio from Twilio using a recording URL.
   * Extracts the recording SID from the URL and fetches the audio content.
   * 
   * @param recordingUrl - The Twilio recording URL
   * @returns RecordingResult if successful, null if fetch failed
   * 
   * @remarks
   * Twilio recording URLs follow the format:
   * https://api.twilio.com/.../.../Recordings/{RecordingSid}
   * This method extracts the SID and fetches the audio using the Twilio SDK.
   */
  async fetchTwilioRecordingByUrl(recordingUrl: string): Promise<RecordingResult | null> {
    try {
      const twilioClient = await getTwilioClient();
      
      const urlWithoutQuery = recordingUrl.split("?")[0];
      const recordingSid = urlWithoutQuery.split("/").pop()?.split(".")[0];
      
      if (!recordingSid) {
        console.error(`❌ [Recording] Invalid recording URL: ${recordingUrl}`);
        return null;
      }
      
      const recording = await twilioClient.recordings(recordingSid).fetch();
      const mediaUrl = `https://api.twilio.com${recording.uri.replace(".json", ".mp3")}`;
      
      const response = await fetch(mediaUrl, {
        headers: {
          "Authorization": `Basic ${  Buffer.from(
            `${twilioClient.username}:${twilioClient.password}`
          ).toString("base64")}`
        }
      });
      
      if (!response.ok) {
        console.error(`❌ [Recording] Failed to fetch recording: ${response.statusText}`);
        return null;
      }
      
      const buffer = await response.arrayBuffer();
      return {
        audioBuffer: Buffer.from(buffer),
        contentType: "audio/mpeg",
        source: "twilio"
      };
    } catch (error: any) {
      console.error(`❌ [Recording] Twilio recording fetch error:`, error.message);
      return null;
    }
  }

  /**
   * Resolve the ElevenLabs credential for a call based on its associated agent.
   * 
   * Credential resolution order:
   * 1. If call has campaignId → get campaign's agent → use agent's credential
   * 2. If call has incomingConnectionId → get connection's agent → use agent's credential
   * 3. Fall back to default (null) if no credential found
   * 
   * @param call - The call record to resolve credentials for
   * @returns The ElevenLabsCredential if found, null otherwise
   * 
   * @remarks
   * This method is essential for the multi-key pool system. Each agent is assigned
   * to a specific ElevenLabs API key, and recordings must be fetched using that
   * same key to ensure proper authentication.
   */
  async resolveCredentialForCall(call: Call): Promise<ElevenLabsCredential | null> {
    // Direct agentId check (used by SIP calls which store agentId directly on the record)
    if ((call as any).agentId) {
      try {
        const [agent] = await db
          .select()
          .from(agents)
          .where(eq(agents.id, (call as any).agentId))
          .limit(1);
        
        if (agent?.elevenLabsCredentialId) {
          const credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
          if (credential) {
            console.log(`🎙️ [Recording] Using credential from direct agentId: ${agent.name}`);
            return credential;
          }
        }
      } catch (error) {
        console.error(`🎙️ [Recording] Error resolving credential via direct agentId:`, error);
      }
    }

    if (call.campaignId) {
      const campaign = await storage.getCampaignIncludingDeleted(call.campaignId);
      if (campaign?.agentId) {
        const [agent] = await db
          .select()
          .from(agents)
          .where(eq(agents.id, campaign.agentId))
          .limit(1);
        
        if (agent?.elevenLabsCredentialId) {
          const credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
          if (credential) {
            return credential;
          }
        }
      }
    }
    
    if (call.incomingConnectionId) {
      const [connection] = await db
        .select()
        .from(incomingConnections)
        .where(eq(incomingConnections.id, call.incomingConnectionId))
        .limit(1);
      
      if (connection?.agentId) {
        const [agent] = await db
          .select()
          .from(agents)
          .where(eq(agents.id, connection.agentId))
          .limit(1);
        
        if (agent?.elevenLabsCredentialId) {
          const credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
          if (credential) {
            console.log(`🎙️ [Recording] Using credential from incoming agent: ${agent.name}`);
            return credential;
          }
        }
      }
    }
    
    // Handle widget calls - check widgetId in call record or metadata
    const widgetId = call.widgetId || (call.metadata as any)?.widgetId;
    if (widgetId) {
      try {
        const widget = await widgetStorage.getWidgetById(widgetId);
        if (widget?.agentId) {
          const [agent] = await db
            .select()
            .from(agents)
            .where(eq(agents.id, widget.agentId))
            .limit(1);
          
          if (agent?.elevenLabsCredentialId) {
            const credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
            if (credential) {
              console.log(`🎙️ [Recording] Using credential from widget agent: ${agent.name}`);
              return credential;
            }
          }
        }
      } catch (error) {
        console.error(`🎙️ [Recording] Error resolving widget credential:`, error);
      }
    }
    
    // Check agentId directly from metadata (for widget calls that store it)
    const metadataAgentId = (call.metadata as any)?.agentId;
    if (metadataAgentId) {
      try {
        const [agent] = await db
          .select()
          .from(agents)
          .where(eq(agents.id, metadataAgentId))
          .limit(1);
        
        if (agent?.elevenLabsCredentialId) {
          const credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
          if (credential) {
            console.log(`🎙️ [Recording] Using credential from metadata agentId: ${agent.name}`);
            return credential;
          }
        }
      } catch (error) {
        console.error(`🎙️ [Recording] Error resolving agent credential from metadata:`, error);
      }
    }
    
    // Fallback: try to resolve via ElevenLabs agent ID stored in call metadata
    // The webhook stores the ElevenLabs agent_id in metadata, which maps to agents.elevenLabsAgentId
    const elevenLabsAgentIdFromMeta = (call.metadata as any)?.elevenLabsAgentId || (call.metadata as any)?.agent_id;
    if (elevenLabsAgentIdFromMeta) {
      try {
        const [matchedAgent] = await db
          .select()
          .from(agents)
          .where(eq(agents.elevenLabsAgentId, elevenLabsAgentIdFromMeta))
          .limit(1);
        
        if (matchedAgent?.elevenLabsCredentialId) {
          const credential = await ElevenLabsPoolService.getCredentialById(matchedAgent.elevenLabsCredentialId);
          if (credential) {
            console.log(`🎙️ [Recording] Using credential from ElevenLabs agent ID match: ${matchedAgent.name}`);
            return credential;
          }
        }
      } catch (error) {
        console.error(`🎙️ [Recording] Error resolving credential via ElevenLabs agent ID:`, error);
      }
    }
    
    // No direct linkage resolved a credential for this call. Previously this guessed by grabbing
    // the first ElevenLabs credential from ANY agent belonging to the user, which could resolve
    // to a credential unrelated to the agent that actually handled the call. Guessing wrong here
    // means fetching (or failing to fetch) recordings under the wrong API key/account. Return
    // null and let the caller fall back to Twilio recording lookup instead.
    console.warn(`⚠️ [Recording] Could not resolve an ElevenLabs credential for call ${call.id} via any direct linkage (campaign/connection/metadata/agentId match) - skipping ElevenLabs recording lookup`);
    return null;
  }

  /**
   * Fetch recording audio from Plivo using the call UUID.
   * Lists recordings for the call and fetches the audio content.
   * 
   * @param plivoCallUuid - The Plivo call UUID
   * @param plivoCredentialId - Optional credential ID to use
   * @returns RecordingResult if successful, null if no recording found
   */
  async fetchPlivoRecordingByCallUuid(
    plivoCallUuid: string,
    plivoCredentialId?: string
  ): Promise<RecordingResult | null> {
    try {
      const credential = await this.getPlivoCredential(plivoCredentialId);
      if (!credential) {
        console.log(`⚠️ [Recording] No Plivo credentials found`);
        return null;
      }

      console.log(`🎙️ [Recording] Fetching Plivo recordings for call UUID: ${plivoCallUuid}`);
      
      // List recordings for this call UUID. Both interpolated values are percent-encoded: the
      // call UUID reaches us from Plivo webhook bodies / call metadata, so leaving it raw would
      // let a crafted value inject extra query parameters (or a fragment that truncates the
      // query) into an API call we make with our own Plivo credentials. Real UUIDs and auth IDs
      // are alphanumeric, so encoding is a no-op for every legitimate value.
      const listUrl = `https://api.plivo.com/v1/Account/${encodeURIComponent(credential.authId)}/Recording/?call_uuid=${encodeURIComponent(plivoCallUuid)}`;
      
      const listResponse = await fetch(listUrl, {
        headers: {
          "Authorization": `Basic ${  Buffer.from(
            `${credential.authId}:${credential.authToken}`
          ).toString("base64")}`
        }
      });

      if (!listResponse.ok) {
        console.log(`⚠️ [Recording] Plivo API error: ${listResponse.status}`);
        return null;
      }

      const listData = await listResponse.json() as { objects?: Array<{ recording_url?: string; recording_id?: string }> };
      
      if (!listData.objects || listData.objects.length === 0) {
        console.log(`⚠️ [Recording] No Plivo recordings found for call`);
        return null;
      }

      const recording = listData.objects[0];
      const recordingUrl = recording.recording_url;
      
      if (!recordingUrl) {
        console.log(`⚠️ [Recording] Plivo recording has no URL`);
        return null;
      }

      console.log(`✅ [Recording] Found Plivo recording: ${recording.recording_id}`);
      
      // Fetch the actual recording audio
      const audioResponse = await fetch(recordingUrl);
      
      if (!audioResponse.ok) {
        console.log(`⚠️ [Recording] Failed to fetch Plivo recording audio: ${audioResponse.status}`);
        return null;
      }

      const buffer = await audioResponse.arrayBuffer();
      // The caller streams this straight back on our own origin, so never echo a non-audio
      // Content-Type that a browser would render instead of play.
      const contentType = safeAudioContentType(audioResponse.headers.get("content-type"));
      return {
        audioBuffer: Buffer.from(buffer),
        contentType,
        source: "plivo"
      };
    } catch (error: any) {
      console.warn(`⚠️ [Recording] Plivo recording fetch failed: ${error.message}`);
      return null;
    }
  }

  /**
   * Fetch recording audio from Plivo using a recording URL.
   * 
   * @param recordingUrl - The Plivo recording URL
   * @returns RecordingResult if successful, null if fetch failed
   */
  async fetchPlivoRecordingByUrl(recordingUrl: string): Promise<RecordingResult | null> {
    try {
      console.log(`🎙️ [Recording] Fetching Plivo recording from URL`);

      // The stored URL arrived over an unauthenticated recording callback, so it is treated as
      // untrusted input here: every hop must be a Plivo media host and must not resolve to an
      // internal address, otherwise this fetch (whose bytes are streamed back to the caller)
      // becomes an SSRF read primitive against the app server's own network.
      let currentUrl = recordingUrl;

      for (let hop = 0; hop <= MAX_RECORDING_REDIRECTS; hop++) {
        let parsed: URL;
        try {
          parsed = new URL(currentUrl);
        } catch {
          console.warn(`⚠️ [Recording] Rejected malformed Plivo recording URL`);
          return null;
        }

        if (!["http:", "https:"].includes(parsed.protocol)) {
          console.warn(`⚠️ [Recording] Rejected Plivo recording URL with unsupported scheme: ${parsed.protocol}`);
          return null;
        }

        if (!isAllowedPlivoRecordingHost(parsed.hostname)) {
          console.warn(`⚠️ [Recording] Rejected Plivo recording URL on non-Plivo host: ${parsed.hostname}`);
          return null;
        }

        const validation = await validateWebhookUrl(currentUrl);
        if (!validation.valid || !validation.resolvedIp) {
          console.warn(`⚠️ [Recording] Rejected Plivo recording URL: ${validation.error || "could not be validated"}`);
          return null;
        }

        const response = await fetchPinnedAudio(currentUrl, validation.resolvedIp);

        if (response.location) {
          currentUrl = new URL(response.location, currentUrl).toString();
          continue;
        }

        if (response.status < 200 || response.status >= 300) {
          console.log(`⚠️ [Recording] Failed to fetch Plivo recording: ${response.status}`);
          return null;
        }

        return {
          audioBuffer: response.buffer,
          contentType: response.contentType,
          source: "plivo"
        };
      }

      console.warn(`⚠️ [Recording] Plivo recording URL exceeded the redirect limit`);
      return null;
    } catch (error: any) {
      console.warn(`⚠️ [Recording] Plivo URL fetch failed: ${error.message}`);
      return null;
    }
  }

  /**
   * Fetch a recording from a stored URL for engines with no fixed media host (the SIP engines),
   * where a Plivo-style host allowlist would not apply.
   *
   * The route that serves recordings used to `fetch()` this URL bare and echo the upstream
   * Content-Type straight back, which made it an SSRF read primitive: the stored URL can be
   * written by a call webhook, so pointing it at an internal address returned that response
   * through the app's own origin. Every hop is validated and pinned to its resolved IP, and the
   * Content-Type is clamped to audio/* so the response can never come back as HTML or a script.
   */
  async fetchRecordingByUrl(recordingUrl: string): Promise<RecordingResult | null> {
    try {
      let currentUrl = recordingUrl;

      for (let hop = 0; hop <= MAX_RECORDING_REDIRECTS; hop++) {
        let parsed: URL;
        try {
          parsed = new URL(currentUrl);
        } catch {
          console.warn(`⚠️ [Recording] Rejected malformed recording URL`);
          return null;
        }

        if (!["http:", "https:"].includes(parsed.protocol)) {
          console.warn(`⚠️ [Recording] Rejected recording URL with unsupported scheme: ${parsed.protocol}`);
          return null;
        }

        const validation = await validateWebhookUrl(currentUrl);
        if (!validation.valid || !validation.resolvedIp) {
          console.warn(`⚠️ [Recording] Rejected recording URL: ${validation.error || "could not be validated"}`);
          return null;
        }

        const response = await fetchPinnedAudio(currentUrl, validation.resolvedIp);

        if (response.location) {
          currentUrl = new URL(response.location, currentUrl).toString();
          continue;
        }

        if (response.status < 200 || response.status >= 300) {
          console.log(`⚠️ [Recording] Failed to fetch recording: ${response.status}`);
          return null;
        }

        const contentType = response.contentType?.toLowerCase().startsWith("audio/")
          ? response.contentType
          : "audio/mpeg";

        return { audioBuffer: response.buffer, contentType, source: "url" };
      }

      console.warn(`⚠️ [Recording] Recording URL exceeded the redirect limit`);
      return null;
    } catch (error: any) {
      console.warn(`⚠️ [Recording] URL fetch failed: ${error.message}`);
      return null;
    }
  }

  /**
   * Get Plivo credentials for API authentication
   */
  private async getPlivoCredential(credentialId?: string): Promise<{ authId: string; authToken: string } | null> {
    try {
      let credential;

      if (credentialId) {
        const [cred] = await db
          .select()
          .from(plivoCredentials)
          .where(and(eq(plivoCredentials.id, credentialId), eq(plivoCredentials.isActive, true)))
          .limit(1);
        credential = cred;
      }

      if (!credential) {
        const [primaryCred] = await db
          .select()
          .from(plivoCredentials)
          .where(and(eq(plivoCredentials.isPrimary, true), eq(plivoCredentials.isActive, true)))
          .limit(1);
        credential = primaryCred;
      }

      if (!credential) {
        const [anyCred] = await db
          .select()
          .from(plivoCredentials)
          .where(eq(plivoCredentials.isActive, true))
          .limit(1);
        credential = anyCred;
      }

      if (!credential) {
        return null;
      }

      return {
        authId: credential.authId,
        authToken: credential.authToken
      };
    } catch (error) {
      console.error(`❌ [Recording] Failed to get Plivo credentials:`, error);
      return null;
    }
  }
}

export const recordingService = new RecordingService();
