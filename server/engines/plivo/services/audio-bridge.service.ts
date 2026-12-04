"use strict";
/**
 * ============================================================
 * Audio Bridge Service
 * 
 * Bridges audio between Plivo and OpenAI Realtime API:
 * - Receives mulaw 8kHz audio from Plivo WebSocket
 * - Converts to PCM16 24kHz for OpenAI Realtime API
 * - Sends back converted audio to Plivo
 * - Handles tool calls, transcripts, and interruptions
 * ============================================================
 */

import { noteProviderError } from "../../../services/provider-health";
import { pronunciationInstruction } from "@shared/voice";
import { BargeInGate, DEFAULT_BARGE_IN_CONFIRM_MS } from "../../../calling/barge-in";
import { firstWords } from "../../../calling/greeting";
import WebSocket from "ws";
import * as plivo from "plivo";
import axios from "axios";
import type { AgentConfig, AgentTool, OpenAIVoice, OpenAIRealtimeModel } from "../types";
import { logger } from "../../../utils/logger";
import { getDomain } from "../../../utils/domain";
import { liveHub } from "../../../live-calls/hub";
import { startWarmTransfer } from "../../../live-calls/warm-transfer";
import { getTransferWebhookUrl } from "../config/plivo-config";
import { PlivoRecordingService } from "./plivo-recording.service";
import { db } from "../../../db";
import { plivoCredentials, plivoCalls, agents, appointments } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { openaiPoolManager } from "../../../infrastructure";
// Optional messaging plugin (plugins/messaging): resolved from the project root, .ts in dev / .js in production
import { importPlugin } from "../../../utils/plugin-import";

/**
 * Mulaw decoding table (256 entries for byte values 0-255)
 */
const MULAW_DECODE_TABLE: Int16Array = new Int16Array([
  -32124, -31100, -30076, -29052, -28028, -27004, -25980, -24956,
  -23932, -22908, -21884, -20860, -19836, -18812, -17788, -16764,
  -15996, -15484, -14972, -14460, -13948, -13436, -12924, -12412,
  -11900, -11388, -10876, -10364, -9852, -9340, -8828, -8316,
  -7932, -7676, -7420, -7164, -6908, -6652, -6396, -6140,
  -5884, -5628, -5372, -5116, -4860, -4604, -4348, -4092,
  -3900, -3772, -3644, -3516, -3388, -3260, -3132, -3004,
  -2876, -2748, -2620, -2492, -2364, -2236, -2108, -1980,
  -1884, -1820, -1756, -1692, -1628, -1564, -1500, -1436,
  -1372, -1308, -1244, -1180, -1116, -1052, -988, -924,
  -876, -844, -812, -780, -748, -716, -684, -652,
  -620, -588, -556, -524, -492, -460, -428, -396,
  -372, -356, -340, -324, -308, -292, -276, -260,
  -244, -228, -212, -196, -180, -164, -148, -132,
  -120, -112, -104, -96, -88, -80, -72, -64,
  -56, -48, -40, -32, -24, -16, -8, 0,
  32124, 31100, 30076, 29052, 28028, 27004, 25980, 24956,
  23932, 22908, 21884, 20860, 19836, 18812, 17788, 16764,
  15996, 15484, 14972, 14460, 13948, 13436, 12924, 12412,
  11900, 11388, 10876, 10364, 9852, 9340, 8828, 8316,
  7932, 7676, 7420, 7164, 6908, 6652, 6396, 6140,
  5884, 5628, 5372, 5116, 4860, 4604, 4348, 4092,
  3900, 3772, 3644, 3516, 3388, 3260, 3132, 3004,
  2876, 2748, 2620, 2492, 2364, 2236, 2108, 1980,
  1884, 1820, 1756, 1692, 1628, 1564, 1500, 1436,
  1372, 1308, 1244, 1180, 1116, 1052, 988, 924,
  876, 844, 812, 780, 748, 716, 684, 652,
  620, 588, 556, 524, 492, 460, 428, 396,
  372, 356, 340, 324, 308, 292, 276, 260,
  244, 228, 212, 196, 180, 164, 148, 132,
  120, 112, 104, 96, 88, 80, 72, 64,
  56, 48, 40, 32, 24, 16, 8, 0
]);

/**
 * Session state for each active audio bridge
 */
export interface AudioBridgeSession {
  callUuid: string;
  openaiSessionId: string;
  status: "connecting" | "connected" | "disconnected" | "error";
  startedAt: Date;
  endedAt: Date | null;
  openaiWs: WebSocket | null;
  plivoWs: WebSocket | null;
  streamSid: string | null;
  agentConfig: AgentConfig;
  transcriptParts: { role: "user" | "assistant"; text: string; timestamp: Date }[];
  toolHandlers: Map<string, (params: Record<string, unknown>) => Promise<unknown>>;
  processedToolCallIds: Set<string>;
  onTranscriptCallback: ((text: string, isFinal: boolean) => void) | null;
  onToolCallback: ((toolName: string, params: Record<string, unknown>) => Promise<unknown>) | null;
  onAudioCallback: ((audioBase64: string) => void) | null;
  onEndCallback: (() => void) | null;
  inputAudioBuffer: Buffer[];
  lastUserSpeechTime: number;
  /** Decides when the caller's sound really interrupts the agent (calling/barge-in.ts); created on first speech. */
  bargeIn?: BargeInGate;
  fromNumber?: string;
  toNumber?: string;
  plivoCredentialId?: string;
  callDirection?: "inbound" | "outbound";
  firstMessageSent: boolean;
  plivoStreamReady: boolean;
  recordingId: string | null;
  recordingStartTime: Date | null;
  recordingActive: boolean;
  callRecordId: string | null;
  /** Timer for the delayed recording-start kicked off in markStreamReady; cleared in endSession so it can't fire after teardown. */
  recordingStartTimer: NodeJS.Timeout | null;
  /** True once the most recently started response has finished streaming audio (or none is in flight). Used to wait for the AI to finish speaking before acting on a tool call, e.g. transfer, without a blind sleep. */
  audioPlaybackDone: boolean;
  audioDoneWaiters: Array<() => void>;
}

/**
 * Parameters for creating an audio bridge session
 */
export interface CreateSessionParams {
  callUuid: string;
  openaiApiKey: string;
  agentConfig: AgentConfig;
  plivoWs?: WebSocket;
  streamSid?: string;
  fromNumber?: string;
  toNumber?: string;
  plivoCredentialId?: string;
  callDirection?: "inbound" | "outbound";
  callRecordId?: string;
}

export class AudioBridgeService {
  private static activeSessions: Map<string, AudioBridgeSession> = new Map();
  private static pendingTransfers: Map<string, { targetNumber: string; callerId: string }> = new Map();
  private static readonly OPENAI_REALTIME_URL = "wss://api.openai.com/v1/realtime";
  private static readonly INPUT_SAMPLE_RATE = 8000;  // Plivo mulaw
  private static readonly OUTPUT_SAMPLE_RATE = 24000; // OpenAI Realtime
  private static readonly MAX_PROCESSED_TOOL_CALL_IDS = 500; // cap dedup set to bound memory on long calls

  static setPendingTransfer(callUuid: string, data: { targetNumber: string; callerId: string }): void {
    this.pendingTransfers.set(callUuid, data);
    logger.info(`[Transfer] Stored pending transfer for ${callUuid} to ${data.targetNumber}`, undefined, "AudioBridge");
  }

  static getPendingTransfer(callUuid: string): { targetNumber: string; callerId: string } | undefined {
    return this.pendingTransfers.get(callUuid);
  }

  static clearPendingTransfer(callUuid: string): void {
    this.pendingTransfers.delete(callUuid);
  }

  /**
   * Create a new audio bridge session between Plivo and OpenAI
   */
  static async createSession(params: CreateSessionParams): Promise<AudioBridgeSession> {
    const { callUuid, openaiApiKey, agentConfig, plivoWs, streamSid, fromNumber, toNumber, plivoCredentialId, callDirection } = params;
    
    logger.info(`Creating session for call ${callUuid}`, undefined, "AudioBridge");
    logger.info(`Voice: ${agentConfig.voice}, Model: ${agentConfig.model}`, undefined, "AudioBridge");

    // Ensure pool manager settings are loaded
    if (!openaiPoolManager.isSettingsLoaded()) {
      await openaiPoolManager.loadSettings();
    }

    // Check if we can reserve a slot in the OpenAI pool
    const credentialId = plivoCredentialId || "default";
    if (!openaiPoolManager.canReserveSlot(credentialId)) {
      logger.warn(`OpenAI pool limit reached for credential ${credentialId}`, undefined, "AudioBridge");
      throw new Error("OpenAI connection limit reached. Please try again later.");
    }

    const session: AudioBridgeSession = {
      callUuid,
      openaiSessionId: "",
      status: "connecting",
      startedAt: new Date(),
      endedAt: null,
      openaiWs: null,
      plivoWs: plivoWs || null,
      streamSid: streamSid || null,
      agentConfig,
      transcriptParts: [],
      toolHandlers: new Map(),
      processedToolCallIds: new Set<string>(),
      onTranscriptCallback: null,
      onToolCallback: null,
      onAudioCallback: null,
      onEndCallback: null,
      inputAudioBuffer: [],
      lastUserSpeechTime: Date.now(),
      fromNumber,
      toNumber,
      plivoCredentialId,
      callDirection,
      firstMessageSent: false,
      plivoStreamReady: false,
      recordingId: null,
      recordingStartTime: null,
      recordingActive: false,
      recordingStartTimer: null,
      callRecordId: params.callRecordId || null,
      audioPlaybackDone: true,
      audioDoneWaiters: [],
    };

    // Register tool handlers from agent config
    if (agentConfig.tools) {
      for (const tool of agentConfig.tools) {
        session.toolHandlers.set(tool.name, tool.handler);
      }
    }

    this.activeSessions.set(callUuid, session);

    try {
      // Connect to OpenAI Realtime API
      await this.connectToOpenAI(session, openaiApiKey);
      return session;
    } catch (error: any) {
      logger.error(`Failed to create session: ${error.message}`, error, "AudioBridge");
      session.status = "error";
      // Don't leak the map entry: without this, a failed connect leaves the session in
      // activeSessions forever, which also means the Plivo WS's own 'close' handler (whose
      // cleanup/billing/CRM logic depends on endSession finding this entry) never runs its
      // real finalization, and the reserved OpenAI pool slot is never released.
      this.activeSessions.delete(callUuid);
      throw error;
    }
  }

  /**
   * Connect to OpenAI Realtime API WebSocket
   */
  private static async connectToOpenAI(session: AudioBridgeSession, apiKey: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const { agentConfig, callUuid } = session;
      
      // Build WebSocket URL with model
      const wsUrl = `${this.OPENAI_REALTIME_URL}?model=${agentConfig.model}`;
      
      logger.info(`Connecting to OpenAI Realtime: ${agentConfig.model}`, undefined, "AudioBridge");
      
      const ws = new WebSocket(wsUrl, {
        headers: {
          "Authorization": `Bearer ${apiKey}`,
        },
      });

      session.openaiWs = ws;

      ws.on("open", () => {
        logger.info(`OpenAI WebSocket connected for ${callUuid}`, undefined, "AudioBridge");
        session.status = "connected";
        
        // Register connection with the pool manager
        openaiPoolManager.addConnection(
          session.callUuid,
          ws,
          session.openaiSessionId,
          session.plivoCredentialId || "default"
        );
        
        // Configure the session
        this.configureSession(session);
        resolve();
      });

      ws.on("message", (data) => {
        this.handleOpenAIMessage(session, data.toString());
      });

      ws.on("error", (error) => {
        logger.error(`OpenAI WebSocket error for ${callUuid}`, error, "AudioBridge");
        noteProviderError("openai", { message: error?.message });
        session.status = "error";
        openaiPoolManager.removeConnection(session.callUuid);
        reject(error);
      });

      ws.on("close", async (code, reason) => {
        logger.info(`OpenAI WebSocket closed for ${callUuid}: ${code} ${reason}`, undefined, "AudioBridge");
        session.status = "disconnected";
        openaiPoolManager.removeConnection(session.callUuid);
        
        // Stop recording on session end
        await AudioBridgeService.stopSessionRecording(session);
        
        if (session.onEndCallback) {
          session.onEndCallback();
        }
      });

      // Timeout for connection
      setTimeout(() => {
        if (session.status === "connecting") {
          reject(new Error("OpenAI WebSocket connection timeout"));
        }
      }, 10000);
    });
  }

  /**
   * Configure the OpenAI Realtime session
   */
  private static configureSession(session: AudioBridgeSession): void {
    const { agentConfig, openaiWs } = session;
    if (!openaiWs || openaiWs.readyState !== WebSocket.OPEN) return;

    // Build tools array for OpenAI
    const tools: any[] = [];
    if (agentConfig.tools) {
      for (const tool of agentConfig.tools) {
        tools.push({
          type: "function",
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        });
      }
    }

    // VAD configuration with semantic VAD support
    // Improved defaults for better call quality - less aggressive interruption
    const vadSettings = agentConfig.vadSettings || {};
    const vadType = vadSettings.type ?? "server_vad";
    const vadThreshold = vadSettings.threshold ?? 0.6;
    const vadPrefixPaddingMs = vadSettings.prefixPaddingMs ?? 400;
    const vadSilenceDurationMs = vadSettings.silenceDurationMs ?? 700;
    const vadEagerness = vadSettings.eagerness ?? "medium";

    logger.info(`VAD settings: type=${vadType}, threshold=${vadThreshold}, prefix=${vadPrefixPaddingMs}ms, silence=${vadSilenceDurationMs}ms`, undefined, "AudioBridge");

    const turnDetection = vadType === "semantic_vad"
      ? {
          type: "semantic_vad",
          eagerness: vadEagerness,
          create_response: true,
          interrupt_response: false,
        }
      : {
          type: "server_vad",
          threshold: vadThreshold,
          prefix_padding_ms: vadPrefixPaddingMs,
          silence_duration_ms: vadSilenceDurationMs,
          create_response: true,
          interrupt_response: false,
        };
    // The bridge stops the agent once a sound has lasted long enough to be speech (BargeInGate), not OpenAI on every
    // sound; line noise is filtered before the detector hears it.
    const noiseReduction = vadSettings.noiseReduction ?? "near_field";

    // Append mandatory function calling requirements to system prompt
    const functionCallingRequirements = `

IMPORTANT FUNCTION CALLING REQUIREMENTS:
1. After collecting all form information from the user, you MUST call the submit_form function with the collected data. Do NOT just say "I have recorded your information" - you MUST actually call the submit_form function to save the data.
2. After completing the main task (like form submission), say a friendly closing message and ask if there's anything else. Wait for the user to respond.
3. Only call the end_call function AFTER the user confirms they are done or says goodbye. Do not hang up immediately after completing a task - give the user a chance to respond.
4. When the user says goodbye or confirms they are done, THEN call the end_call function to disconnect.
5. These function calls are MANDATORY. Data will NOT be saved unless you call the functions.`;

    // AGT-07: the workspace's pronunciations (this engine speaks the model's own text).
    const enhancedInstructions = agentConfig.systemPrompt + functionCallingRequirements + pronunciationInstruction(agentConfig.pronunciations ?? []);

    const sessionConfig = {
      type: "session.update",
      session: {
        type: "realtime",
        instructions: enhancedInstructions,
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            transcription: { model: "whisper-1" },
            turn_detection: turnDetection,
            ...(noiseReduction !== "off" ? { noise_reduction: { type: noiseReduction } } : {}),
          },
          output: {
            format: { type: "audio/pcm", rate: 24000 },
            voice: agentConfig.voice,
          },
        },
        tools,
        tool_choice: tools.length > 0 ? "auto" : "none",
      },
    };

    logger.info(`Configuring session with ${tools.length} tools`, undefined, "AudioBridge");
    openaiWs.send(JSON.stringify(sessionConfig));

    // First message is now sent when Plivo stream starts (see markStreamReady)
    // This ensures the audio is not lost before the stream is ready
    if (agentConfig.firstMessage) {
      logger.info(`First message configured, will send when Plivo stream is ready for ${session.callUuid}`, undefined, "AudioBridge");
    }
  }

  /**
   * Mark the Plivo stream as ready and attempt to send the first message
   * This should be called when the 'start' event is received from Plivo
   */
  static markStreamReady(callUuid: string): void {
    const session = this.activeSessions.get(callUuid);
    if (!session) return;

    session.plivoStreamReady = true;
    logger.info(`Plivo stream marked as ready for ${callUuid}`, undefined, "AudioBridge");
    this.registerLive(session);
    this.trySendFirstMessage(session);
    
    // Start recording after 2 seconds to let call stabilize
    if (session.callRecordId) {
      session.recordingStartTimer = setTimeout(async () => {
        session.recordingStartTimer = null;
        if (session.status !== "connected") {
          logger.info(`[AudioBridge] Session no longer connected, skipping recording for ${callUuid}`, undefined, "AudioBridge");
          return;
        }
        
        logger.info(`[AudioBridge] Recording enabled for ${callUuid}`, undefined, "AudioBridge");
        
        const plivoCallUuid = session.callUuid;
        const result = await PlivoRecordingService.startRecording({
          callUuid: plivoCallUuid,
          callRecordId: session.callRecordId!,
          plivoCredentialId: session.plivoCredentialId,
        });
        
        if (result.success) {
          // Plivo's async API may not return recordingId immediately - it comes via callback
          // Mark the session as recording active so we know to stop it later
          session.recordingStartTime = new Date();
          session.recordingActive = true;
          logger.info(`[AudioBridge] ✓ Recording started for ${callUuid}`, undefined, "AudioBridge");
          
          if (result.recordingId) {
            session.recordingId = result.recordingId;
            logger.info(`[AudioBridge] Recording ID: ${result.recordingId}`, undefined, "AudioBridge");
            
            // Update database with recording ID if provided
            if (session.callRecordId) {
              try {
                await db.update(plivoCalls)
                  .set({ recordingId: result.recordingId })
                  .where(eq(plivoCalls.id, session.callRecordId));
              } catch (err: any) {
                logger.error(`[AudioBridge] Failed to save recording ID: ${err.message}`, err, "AudioBridge");
              }
            }
          } else {
            logger.info(`[AudioBridge] Recording ID will be provided via callback for ${callUuid}`, undefined, "AudioBridge");
          }
        } else {
          logger.error(`[AudioBridge] Failed to start recording for ${callUuid}: ${result.error}`, undefined, "AudioBridge");
        }
      }, 2000);
    }
  }

  /**
   * Attempt to send the first message if all conditions are met:
   * - Not already sent
   * - Plivo stream is ready
   * - OpenAI session is connected
   * - Agent has a first message configured
   */
  private static trySendFirstMessage(session: AudioBridgeSession): void {
    if (session.firstMessageSent) return;
    if (!session.plivoStreamReady) return;
    if (session.status !== "connected") return;
    // CAL-02: the AI disclosure / recording notice comes first, on every call.
    const text = firstWords(session.agentConfig.complianceGreeting, session.agentConfig.firstMessage);
    if (!text) return;

    session.firstMessageSent = true;
    logger.info(`Plivo stream ready, sending first message for ${session.callUuid}`, undefined, "AudioBridge");
    this.sendAgentMessage(session, text);
  }

  /**
   * Send a text message for the agent to speak
   * Uses response.create with instructions to speak the exact greeting text
   * per official OpenAI Realtime API documentation
   */
  private static sendAgentMessage(session: AudioBridgeSession, text: string): void {
    const { openaiWs, callUuid } = session;
    if (!openaiWs || openaiWs.readyState !== WebSocket.OPEN) return;

    logger.info(`Sending first message for ${callUuid}: "${text.substring(0, 50)}..."`, undefined, "AudioBridge");

    // Use response.create with instructions to speak the exact greeting
    // This is the official way to have the agent say a specific first message
    // After speaking this greeting, the agent MUST wait for user input before responding again
    openaiWs.send(JSON.stringify({
      type: "response.create",
      response: {
        instructions: `IMPORTANT: Say ONLY the following greeting message word-for-word, then STOP and WAIT for the user to respond. Do NOT add any follow-up questions or additional content. Just say this exact message and wait: "${text}"`,
      },
    }));
  }

  /**
   * Handle messages from OpenAI Realtime API
   */
  private static async handleOpenAIMessage(session: AudioBridgeSession, data: string): Promise<void> {
    try {
      const message = JSON.parse(data);
      const { callUuid } = session;

      switch (message.type) {
        case "session.created":
          session.openaiSessionId = message.session?.id || `session-${Date.now()}`;
          logger.info(`Session created: ${session.openaiSessionId}`, undefined, "AudioBridge");
          break;

        case "session.updated":
          logger.info(`Session updated for ${callUuid}`, undefined, "AudioBridge");
          break;

        case "response.created":
          // A new response is starting. Mark audio as "not done yet" here (before any
          // content streams) rather than waiting for the first audio delta - a response
          // can emit its function_call output before its audio delta depending on model
          // ordering, and waitForAudioDone() must not resolve early just because the
          // *previous* response's audio had already finished.
          session.audioPlaybackDone = false;
          break;

        case "response.audio.delta":
        case "response.output_audio.delta":
          // Receive audio chunk from OpenAI (PCM16 24kHz base64)
          session.audioPlaybackDone = false;
          if (message.delta) {
            const pcmBase64 = message.delta;
            const pcmBuffer = Buffer.from(pcmBase64, "base64");
            
            // Convert PCM16 24kHz to mulaw 8kHz for Plivo
            const mulawBuffer = this.pcm16ToMulaw(pcmBuffer);
            const mulawBase64 = mulawBuffer.toString("base64");
            // CAL-10: while a supervisor has the call, the AI's audio is dropped.
            if (liveHub.isTakenOver(callUuid)) break;
            liveHub.agentAudio(callUuid, mulawBase64);
            
            // Send to Plivo via callback
            if (session.onAudioCallback) {
              session.onAudioCallback(mulawBase64);
            }
            
            // Send directly to Plivo WebSocket
            // Plivo bidirectional streams use 'playAudio' event (not 'media' like Twilio)
            if (session.plivoWs && session.plivoWs.readyState === WebSocket.OPEN) {
              const mediaMessage: Record<string, unknown> = {
                event: "playAudio",
                media: {
                  contentType: "audio/x-mulaw",
                  sampleRate: 8000,
                  payload: mulawBase64,
                },
              };
              session.plivoWs.send(JSON.stringify(mediaMessage));
            }
          }
          break;

        case "response.audio.done":
        case "response.output_audio.done":
          logger.info(`Audio response complete for ${callUuid}`, undefined, "AudioBridge");
          session.audioPlaybackDone = true;
          if (session.audioDoneWaiters.length > 0) {
            const waiters = session.audioDoneWaiters;
            session.audioDoneWaiters = [];
            waiters.forEach(resolve => resolve());
          }
          break;

        case "response.audio_transcript.delta":
        case "response.output_audio_transcript.delta":
          // Agent speech transcript (streaming)
          if (message.delta && session.onTranscriptCallback) {
            session.onTranscriptCallback(message.delta, false);
          }
          break;

        case "response.audio_transcript.done":
        case "response.output_audio_transcript.done":
          // Agent speech transcript (final)
          if (message.transcript) {
            session.transcriptParts.push({
              role: "assistant",
              text: message.transcript,
              timestamp: new Date(),
            });
            if (session.onTranscriptCallback) {
              session.onTranscriptCallback(message.transcript, true);
            }
            liveHub.transcript(callUuid, "assistant", message.transcript);
            logger.info(`Agent said: "${message.transcript.substring(0, 100)}..."`, undefined, "AudioBridge");
          }
          break;

        case "conversation.item.input_audio_transcription.completed":
          // User speech transcript
          if (message.transcript) {
            session.transcriptParts.push({
              role: "user",
              text: message.transcript,
              timestamp: new Date(),
            });
            liveHub.transcript(callUuid, "user", message.transcript);
            logger.info(`User said: "${message.transcript.substring(0, 100)}..."`, undefined, "AudioBridge");
          }
          break;

        case "input_audio_buffer.speech_started":
          session.lastUserSpeechTime = Date.now();
          // Interrupts the agent only if the sound goes on long enough to be speech (calling/barge-in.ts).
          session.bargeIn ??= new BargeInGate(
            session.agentConfig.vadSettings?.bargeInConfirmMs ?? DEFAULT_BARGE_IN_CONFIRM_MS,
            () => this.handleBargeIn(session),
          );
          session.bargeIn.speechStarted();
          logger.info("User started speaking", undefined, "AudioBridge");
          break;

        case "input_audio_buffer.speech_stopped":
          logger.info(session.bargeIn?.speechStopped() ? "Short sound ignored (not an interruption)" : "User stopped speaking", undefined, "AudioBridge");
          break;

        case "response.function_call_arguments.done":
          // Tool call from agent - this is the ONLY place we handle tool calls
          // Do NOT also handle in response.done to avoid duplicate execution
          await this.handleToolCall(session, message);
          break;

        case "response.done":
          // Response complete - tool calls are already handled by response.function_call_arguments.done
          // Do NOT iterate output here as it causes duplicate tool execution
          {
            const outputItems = message.response?.output || [];
            const outputTypes = outputItems.map((o: any) => o.type).join(", ");
            const status = message.response?.status || "unknown";
            const statusDetails = message.response?.status_details;
            if (statusDetails?.error) {
              logger.error(`Response failed for ${callUuid}: ${statusDetails.error.type} - ${statusDetails.error.message}`, undefined, "AudioBridge");
            } else {
              logger.info(`Response complete for ${callUuid} (status: ${status}, outputs: ${outputTypes || "none"})`, undefined, "AudioBridge");
            }
          }
          // response.done fires unconditionally, even for a response with no audio output
          // at all (e.g. a tool call with no spoken announcement) - release any
          // waitForAudioDone() waiters here too, rather than relying solely on
          // response.audio.done (which never fires in that case) or the timeout ceiling.
          session.audioPlaybackDone = true;
          if (session.audioDoneWaiters.length > 0) {
            const waiters = session.audioDoneWaiters;
            session.audioDoneWaiters = [];
            waiters.forEach(resolve => resolve());
          }
          break;

        case "error":
          // Suppress harmless error that occurs during barge-in when trying to cancel an already completed response
          if (message.error?.code === "response_cancel_not_active") {
            logger.info(`Ignored benign error during barge-in for ${callUuid}: ${message.error.message}`, undefined, "AudioBridge");
          } else {
            logger.error(`OpenAI error for ${callUuid}`, message.error, "AudioBridge");
            noteProviderError("openai", { code: message.error?.code, message: message.error?.message, body: message.error });
          }
          break;

        default:
          // Log other message types for debugging
          if (message.type && !message.type.includes("delta")) {
            logger.info(`Event: ${message.type}`, undefined, "AudioBridge");
          }
      }
      // Update activity for pool manager
      openaiPoolManager.updateActivity(session.callUuid);
    } catch (error: any) {
      logger.error("Error handling OpenAI message", error, "AudioBridge");
    }
  }

  /**
   * Handle tool calls from OpenAI agent
   */
  private static async handleToolCall(
    session: AudioBridgeSession, 
    message: { name?: string; call_id?: string; arguments?: string }
  ): Promise<void> {
    const { callUuid } = session;
    const toolName = message.name;
    const callId = message.call_id;
    
    if (!toolName || !callId) {
      logger.warn(`Invalid tool call for ${callUuid}`, undefined, "AudioBridge");
      return;
    }

    // Deduplicate: skip if we've already processed this tool call
    if (session.processedToolCallIds.has(callId)) {
      logger.info(`Skipping duplicate tool call: ${toolName} (${callId})`, undefined, "AudioBridge");
      return;
    }
    session.processedToolCallIds.add(callId);

    // Bound the dedup set so very long or tool-call-heavy sessions don't grow it forever.
    // Sets iterate in insertion order, so the oldest entries come first.
    if (session.processedToolCallIds.size > this.MAX_PROCESSED_TOOL_CALL_IDS) {
      const excess = session.processedToolCallIds.size - this.MAX_PROCESSED_TOOL_CALL_IDS;
      const it = session.processedToolCallIds.values();
      for (let i = 0; i < excess; i++) {
        session.processedToolCallIds.delete(it.next().value as string);
      }
    }

    logger.info(`Tool call: ${toolName} for ${callUuid}`, undefined, "AudioBridge");

    try {
      // Parse arguments
      let params: Record<string, unknown> = {};
      if (message.arguments) {
        try {
          params = JSON.parse(message.arguments);
        } catch (e) {
          logger.warn("Failed to parse tool arguments", undefined, "AudioBridge");
        }
      }

      // Execute tool handler
      let result: unknown;

      // AGT-03: the agent's permission for this action (off / needs approval / autonomous, daily limit), read now.
      const toolDef = session.agentConfig.tools?.find((t) => t.name === toolName);
      const toolCtx = ((session.agentConfig as unknown as { toolContext?: { userId?: string; agentId?: string; callId?: string } }).toolContext)
        ?? this.getMessagingContext(session, toolName);
      const { gateVoiceTool } = await import("../../../agent-permissions/voice");
      const blocked = await gateVoiceTool(toolCtx, toolName, toolDef, params).catch((e) => {
        console.error(`[Voice permissions] check failed for ${toolName}:`, e?.message ?? e);
        return { success: false, blocked: true, message: "That can't be done right now. Tell the caller a team member will follow up." };
      });
      
      if (blocked) {
        result = blocked;
      }
      // Handle end_call as a special built-in tool (same as Twilio bridge)
      else if (toolName === "end_call") {
        logger.info(`Built-in end_call tool invoked for ${callUuid}`, undefined, "AudioBridge");
        result = { 
          action: "end_call", 
          reason: (params.reason as string) || "Call ended by agent",
          ...params 
        };
      } 
      // Handle transfer_call and transfer_* as built-in tools for flow agents
      else if (toolName === "transfer_call" || toolName.startsWith("transfer_")) {
        logger.info(`Built-in transfer tool invoked: ${toolName} for ${callUuid}`, undefined, "AudioBridge");
        
        // Get target number from params or tool metadata
        // Flow transfer nodes use _metadata.phoneNumber, direct transfer uses destination
        let targetNumber = (params.destination as string) || (params.phoneNumber as string) || "";
        
        // If no destination in params, check if there's a default transfer number in agent config
        if (!targetNumber && session.agentConfig.transferPhoneNumber) {
          targetNumber = session.agentConfig.transferPhoneNumber;
        }
        
        // If still no number, look for it in the tools array (flow agents store it as _transferNumber)
        // First try to match by the exact tool name, then fall back to any transfer tool
        if (!targetNumber && session.agentConfig.tools) {
          // First pass: look for exact tool name match
          for (const tool of session.agentConfig.tools) {
            const toolAny = tool as unknown as Record<string, unknown>;
            if (tool.name === toolName) {
              if (toolAny._transferNumber) {
                targetNumber = toolAny._transferNumber as string;
                logger.info(`Found transfer number from matching tool ${toolName}: ${targetNumber}`, undefined, "AudioBridge");
                break;
              } else if (toolAny._metadata && (toolAny._metadata as Record<string, unknown>).phoneNumber) {
                targetNumber = (toolAny._metadata as Record<string, unknown>).phoneNumber as string;
                logger.info(`Found transfer number from matching tool ${toolName} metadata: ${targetNumber}`, undefined, "AudioBridge");
                break;
              }
            }
          }
          
          // Second pass: if no match found, look for any transfer tool with a phone number
          if (!targetNumber) {
            for (const tool of session.agentConfig.tools) {
              const toolAny = tool as unknown as Record<string, unknown>;
              if (tool.name === "transfer_call" || tool.name.startsWith("transfer_")) {
                if (toolAny._transferNumber) {
                  targetNumber = toolAny._transferNumber as string;
                  logger.info(`Found transfer number from tool ${tool.name} _transferNumber: ${targetNumber}`, undefined, "AudioBridge");
                  break;
                } else if (toolAny._metadata && (toolAny._metadata as Record<string, unknown>).phoneNumber) {
                  targetNumber = (toolAny._metadata as Record<string, unknown>).phoneNumber as string;
                  logger.info(`Found transfer number from tool ${tool.name} _metadata: ${targetNumber}`, undefined, "AudioBridge");
                  break;
                }
              }
            }
          }
        }
        
        if (!targetNumber) {
          logger.warn(`No transfer destination found for ${toolName}`, undefined, "AudioBridge");
          result = { 
            error: "No transfer destination specified",
            message: "Cannot transfer - no phone number provided."
          };
        } else {
          result = { 
            action: "transfer", 
            phoneNumber: targetNumber,
            reason: (params.reason as string) || (params.context as string) || "Transfer requested",
          };
        }
      }
      // Handle play_audio tool
      else if (toolName === "play_audio" || toolName.startsWith("play_audio_")) {
        // First check params (direct call), then look up from tool _metadata (flow compiled tools)
        let audioUrl = params.audioUrl as string || params.audio_url as string || "";
        
        // If no audioUrl in params, look it up from the tool's _metadata
        if (!audioUrl && session.agentConfig.tools) {
          for (const tool of session.agentConfig.tools) {
            const toolAny = tool as unknown as Record<string, unknown>;
            if (tool.name === toolName) {
              if (toolAny._metadata && (toolAny._metadata as Record<string, unknown>).audioUrl) {
                audioUrl = (toolAny._metadata as Record<string, unknown>).audioUrl as string;
                logger.info(`Found audioUrl from tool ${toolName} _metadata: ${audioUrl}`, undefined, "AudioBridge");
                break;
              }
            }
          }
        }
        
        logger.info(`Play audio tool invoked for ${callUuid}: ${audioUrl}`, undefined, "AudioBridge");
        
        if (audioUrl) {
          // Execute Plivo Play API to play audio on the call
          const playResult = await this.executePlayAudio(session, audioUrl);
          result = {
            action: "play_audio",
            audioUrl,
            success: playResult.success,
            message: playResult.success 
              ? "Audio is now playing on the call."
              : `Audio playback failed: ${playResult.error}`
          };
        } else {
          result = {
            action: "play_audio",
            audioUrl: "",
            success: false,
            message: "No audio URL found for playback."
          };
        }
      }
      // Handle send_email messaging tool
      else if (toolName === "send_email") {
        logger.info(`Messaging send_email tool invoked for ${callUuid}`, undefined, "AudioBridge");
        result = await this.handleSendEmail(session, params);
      }
      // Handle send_whatsapp messaging tool
      else if (toolName === "send_whatsapp") {
        logger.info(`Messaging send_whatsapp tool invoked for ${callUuid}`, undefined, "AudioBridge");
        result = await this.handleSendWhatsApp(session, params);
      } else {
        const handler = session.toolHandlers.get(toolName);
        
        if (handler) {
          result = await handler(params);
        } else if (session.onToolCallback) {
          result = await session.onToolCallback(toolName, params);
        } else {
          result = { error: `Unknown tool: ${toolName}` };
        }
      }

      logger.info(`Tool ${toolName} result: ${JSON.stringify(result).substring(0, 200)}`, undefined, "AudioBridge");

      // Update call metadata for successful tool executions (for CRM Lead Processor)
      if (typeof result === "object" && result !== null) {
        const toolResult = result as Record<string, unknown>;
        
        // Track successful appointment bookings. Not awaited: this bookkeeping write is
        // for CRM/analytics only and must not delay the tool result reaching OpenAI.
        if (toolName === "book_appointment" && toolResult.success === true) {
          this.updateCallMetadata(callUuid, {
            appointmentBooked: true,
            hasAppointment: true,
            appointmentData: {
              appointmentId: toolResult.appointmentId,
              message: toolResult.message,
              bookedAt: new Date().toISOString(),
            },
            aiInsights: {
              primaryOutcome: "appointment_booked",
              appointmentBooked: true,
            },
          }).catch(err => logger.error(`Failed to update call metadata for appointment: ${err.message}`, err, "AudioBridge"));
        }

        // Track successful form submissions. Not awaited - see comment above.
        if (toolName === "submit_form" && toolResult.success === true) {
          this.updateCallMetadata(callUuid, {
            formSubmitted: true,
            hasFormSubmission: true,
            formData: {
              submissionId: toolResult.submissionId,
              message: toolResult.message,
              submittedAt: new Date().toISOString(),
            },
            aiInsights: {
              primaryOutcome: "form_submitted",
              formSubmitted: true,
            },
          }).catch(err => logger.error(`Failed to update call metadata for form: ${err.message}`, err, "AudioBridge"));
        }
      }

      // Handle special tool results
      if (typeof result === "object" && result !== null) {
        const actionResult = result as Record<string, unknown>;
        
        // CAL-10: a warm transfer to an available team member first, when the workspace switched it on.
        const warm = actionResult.action === "transfer"
          ? await startWarmTransfer({ engine: "plivo", callKey: callUuid, recordId: session.callRecordId, requestedBy: "ai" }).catch((e: any) => {
              logger.error(`Warm transfer failed, using the transfer number: ${e?.message ?? e}`, undefined, "AudioBridge");
              return null;
            })
          : null;
        if (warm?.started) {
          result = { ...actionResult, warmTransfer: true, transferSuccess: true, message: warm.message };
        } else if (actionResult.action === "transfer") {
          const targetNumber = actionResult.phoneNumber as string;
          logger.info(`Executing transfer to ${targetNumber}`, undefined, "AudioBridge");
          
          const transferResult = await this.executeTransfer(session, targetNumber);
          if (!transferResult.success) {
            result = { 
              ...actionResult, 
              transferError: transferResult.error,
              message: "Transfer failed, please try again or inform the caller."
            };
          } else {
            result = {
              ...actionResult,
              transferSuccess: true,
              message: "Transfer initiated successfully."
            };

            // Update metadata for successful transfer. Not awaited - see comment on the
            // book_appointment/submit_form metadata updates above.
            this.updateCallMetadata(callUuid, {
              wasTransferred: true,
              hasTransfer: true,
              transferredTo: targetNumber,
              transferredAt: new Date().toISOString(),
              aiInsights: {
                primaryOutcome: "call_transfer",
                wasTransferred: true,
                transferTarget: targetNumber,
              },
            }).catch(err => logger.error(`Failed to update call metadata for transfer: ${err.message}`, err, "AudioBridge"));
          }
        }
        
        if (actionResult.action === "end_call") {
          // Don't hang up if transfer is in progress (session already marked as disconnected)
          if (session.status === "disconnected") {
            logger.info("Ignoring end_call - session already disconnecting/transferring", undefined, "AudioBridge");
            result = { ignored: true, reason: "Session already disconnecting or transfer in progress" };
          } else {
            logger.info(`End call requested: ${actionResult.reason}`, undefined, "AudioBridge");
            const hangupResult = await this.executeHangup(session);
            if (!hangupResult.success) {
              result = {
                ...actionResult,
                hangupError: hangupResult.error,
                message: "Failed to end call, please try again."
              };
            } else {
              result = {
                ...actionResult,
                hangupSuccess: true,
                message: "Call ended successfully."
              };
            }
          }
        }
      }

      // Send tool result back to OpenAI
      this.sendToolResult(session, callId, result);

    } catch (error: any) {
      logger.error(`Tool ${toolName} error: ${error.message}`, error, "AudioBridge");
      this.sendToolResult(session, callId, { error: error.message });
    }
  }

  /**
   * Send tool result back to OpenAI
   * 
   * OpenAI Realtime API tool call handshake:
   * 1. Send `conversation.item.create` with type `function_call_output`, `call_id`, and `output`
   * 2. Send `response.create` to resume the assistant's response generation
   */
  private static sendToolResult(session: AudioBridgeSession, callId: string, result: unknown): void {
    const { openaiWs } = session;
    if (!openaiWs || openaiWs.readyState !== WebSocket.OPEN) return;

    // Step 1: Create function call output item per OpenAI Realtime API spec
    openaiWs.send(JSON.stringify({
      type: "conversation.item.create",
      item: {
        type: "function_call_output",
        call_id: callId,
        output: JSON.stringify(result),
      },
    }));

    // Step 2: Trigger response.create to resume assistant after tool execution
    openaiWs.send(JSON.stringify({
      type: "response.create",
    }));
  }

  /**
   * Handle incoming audio from Plivo (mulaw 8kHz)
   * 
   * Note: With server-side VAD (turn_detection: server_vad) enabled in session config,
   * OpenAI automatically detects speech boundaries and commits the buffer.
   * No manual `input_audio_buffer.commit` is needed - the server VAD handles this.
   */
  static async handlePlivoAudio(callUuid: string, audioBase64: string): Promise<void> {
    const session = this.activeSessions.get(callUuid);
    if (!session) {
      logger.warn(`No session for call ${callUuid}`, undefined, "AudioBridge");
      return;
    }

    liveHub.callerAudio(callUuid, audioBase64);
    // CAL-10: while a supervisor has the call, the caller talks to them, not to the AI.
    if (liveHub.isTakenOver(callUuid)) return;

    if (!session.openaiWs || session.openaiWs.readyState !== WebSocket.OPEN) {
      return;
    }

    try {
      // Decode base64 mulaw audio
      const mulawBuffer = Buffer.from(audioBase64, "base64");
      
      // Convert mulaw 8kHz to PCM16 24kHz for OpenAI
      const pcmBuffer = this.mulawToPcm16(mulawBuffer);
      const pcmBase64 = pcmBuffer.toString("base64");

      // Send to OpenAI Realtime API
      // Server VAD auto-detects speech end and commits - no manual commit needed
      session.openaiWs.send(JSON.stringify({
        type: "input_audio_buffer.append",
        audio: pcmBase64,
      }));

    } catch (error: any) {
      logger.error(`Error processing Plivo audio: ${error.message}`, error, "AudioBridge");
    }
  }

  /**
   * Set the Plivo WebSocket for direct audio streaming
   */
  static setPlivoWebSocket(callUuid: string, plivoWs: WebSocket, streamSid: string): void {
    const session = this.activeSessions.get(callUuid);
    if (session) {
      session.plivoWs = plivoWs;
      session.streamSid = streamSid;
      logger.info(`Plivo WebSocket set for ${callUuid}, streamSid: ${streamSid}`, undefined, "AudioBridge");
    }
  }

  /**
   * Register callback for audio output (alternative to direct Plivo WebSocket)
   */
  static onAudioOutput(callUuid: string, callback: (audioBase64: string) => void): void {
    const session = this.activeSessions.get(callUuid);
    if (session) {
      session.onAudioCallback = callback;
    }
  }

  /**
   * Register callback for transcript updates
   */
  static onTranscriptUpdate(callUuid: string, callback: (text: string, isFinal: boolean) => void): void {
    const session = this.activeSessions.get(callUuid);
    if (session) {
      session.onTranscriptCallback = callback;
    }
  }

  /**
   * Register callback for tool calls
   */
  static onToolCall(callUuid: string, callback: (toolName: string, params: Record<string, unknown>) => Promise<unknown>): void {
    const session = this.activeSessions.get(callUuid);
    if (session) {
      session.onToolCallback = callback;
    }
  }

  /**
   * Register callback for session end
   */
  static onSessionEnd(callUuid: string, callback: () => void): void {
    const session = this.activeSessions.get(callUuid);
    if (session) {
      session.onEndCallback = callback;
    }
  }

  /**
   * Send a text message to the OpenAI agent (for injecting context)
   */
  static async sendMessage(callUuid: string, message: string): Promise<void> {
    const session = this.activeSessions.get(callUuid);
    if (!session || !session.openaiWs || session.openaiWs.readyState !== WebSocket.OPEN) {
      logger.warn(`Cannot send message - no active session for ${callUuid}`, undefined, "AudioBridge");
      return;
    }

    logger.info(`Injecting message: "${message.substring(0, 50)}..."`, undefined, "AudioBridge");

    session.openaiWs.send(JSON.stringify({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: message }],
      },
    }));

    session.openaiWs.send(JSON.stringify({
      type: "response.create",
    }));
  }

  /**
   * Interrupt the current agent response (user barge-in)
   */
  static interrupt(callUuid: string): void {
    const session = this.activeSessions.get(callUuid);
    if (!session || !session.openaiWs || session.openaiWs.readyState !== WebSocket.OPEN) {
      return;
    }

    logger.info(`Interrupting response for ${callUuid}`, undefined, "AudioBridge");
    
    session.openaiWs.send(JSON.stringify({
      type: "response.cancel",
    }));

    // Clear Plivo audio buffer
    if (session.plivoWs && session.plivoWs.readyState === WebSocket.OPEN && session.streamSid) {
      session.plivoWs.send(JSON.stringify({
        event: "clear",
        streamSid: session.streamSid,
      }));
    }
  }

  /**
   * Handle user barge-in (interruption)
   * Called when OpenAI detects user speech starting while agent is speaking
   * This is critical to prevent the "rushing through" behavior
   */
  private static handleBargeIn(session: AudioBridgeSession): void {
    const { callUuid, openaiWs, plivoWs, streamSid } = session;
    
    if (!openaiWs || openaiWs.readyState !== WebSocket.OPEN) {
      return;
    }

    logger.info(`Handling barge-in for ${callUuid}`, undefined, "AudioBridge");
    
    // 1. Cancel the current response from OpenAI
    // This tells OpenAI to stop generating more audio/text
    openaiWs.send(JSON.stringify({
      type: "response.cancel",
    }));
    
    // 2. Clear any queued audio that hasn't been sent yet
    // This prevents "rushing through" already-generated audio
    if (plivoWs && plivoWs.readyState === WebSocket.OPEN && streamSid) {
      plivoWs.send(JSON.stringify({
        event: "clear",
        streamSid: streamSid,
      }));
      logger.info(`Cleared Plivo audio buffer for ${callUuid}`, undefined, "AudioBridge");
    }
    liveHub.agentInterrupted(callUuid);

    // 3. The cancelled response will never emit response.audio.done - release anything
    // waiting on waitForAudioDone() (e.g. a pending transfer) so it doesn't hang.
    session.audioPlaybackDone = true;
    if (session.audioDoneWaiters.length > 0) {
      const waiters = session.audioDoneWaiters;
      session.audioDoneWaiters = [];
      waiters.forEach(resolve => resolve());
    }
  }

  /**
   * Resolves once the currently in-flight response (if any) has finished streaming audio,
   * or immediately if none is in flight. Falls back to maxWaitMs as a safety ceiling in case
   * the done event is lost (e.g. dropped connection) so callers can never hang indefinitely.
   */
  private static waitForAudioDone(session: AudioBridgeSession, maxWaitMs: number): Promise<void> {
    if (session.audioPlaybackDone) {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      let resolved = false;
      const done = () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, maxWaitMs);
      session.audioDoneWaiters.push(done);
    });
  }

  /**
   * End the audio bridge session
   */
  static async endSession(callUuid: string): Promise<{
    duration: number;
    transcript: string;
    transcriptParts: { role: "user" | "assistant"; text: string; timestamp: Date }[];
  }> {
    const session = this.activeSessions.get(callUuid);
    if (!session) {
      // Clean up any stale pending transfer for this call
      this.clearPendingTransfer(callUuid);
      return { duration: 0, transcript: "", transcriptParts: [] };
    }

    logger.info(`Ending session for ${callUuid}`, undefined, "AudioBridge");
    session.bargeIn?.cancel();
    liveHub.unregister(callUuid);

    session.status = "disconnected";
    session.endedAt = new Date();

    // Cancel the delayed recording-start timer if it hasn't fired yet, so it
    // can't issue a startRecording call against an already-ended call.
    if (session.recordingStartTimer) {
      clearTimeout(session.recordingStartTimer);
      session.recordingStartTimer = null;
    }

    // Close OpenAI WebSocket
    if (session.openaiWs && session.openaiWs.readyState === WebSocket.OPEN) {
      session.openaiWs.close();
    }

    const duration = Math.floor((session.endedAt.getTime() - session.startedAt.getTime()) / 1000);
    
    // Build transcript
    const transcript = session.transcriptParts
      .map(p => `${p.role === "user" ? "User" : "Agent"}: ${p.text}`)
      .join("\n");

    // Remove from OpenAI pool manager
    openaiPoolManager.removeConnection(callUuid);
    
    this.activeSessions.delete(callUuid);
    
    // NOTE: Do NOT clean up pending transfers here!
    // The post-stream handler needs access to pending transfers after the session ends.
    // Pending transfers will be cleaned up by the post-stream handler after execution.
    const hadPendingTransfer = this.getPendingTransfer(callUuid);
    if (hadPendingTransfer) {
      logger.info(`Session ended with pending transfer to ${hadPendingTransfer.targetNumber} - will be handled by post-stream`, undefined, "AudioBridge");
    }
    
    logger.info(`Session ended for ${callUuid}, duration: ${duration}s`, undefined, "AudioBridge");

    return { 
      duration, 
      transcript,
      transcriptParts: session.transcriptParts,
    };
  }

  /**
   * Execute call transfer using Plivo Transfer API + Stop Stream API:
   * 
   * 1. Call Plivo Transfer API with URL that returns Dial XML
   * 2. Call Plivo Stop Stream API (DELETE) to stop the stream
   * 3. Plivo fetches the transfer XML URL and executes the Dial
   * 
   * This approach requires keepCallAlive="true" in the Stream XML.
   */
  private static async executeTransfer(session: AudioBridgeSession, targetNumber: string): Promise<{ success: boolean; error?: string }> {
    const { callUuid, fromNumber, toNumber, plivoCredentialId, streamSid, callDirection } = session;
    
    logger.info(`[Transfer] ===== INITIATING TRANSFER (Transfer API + Stop Stream) =====`, undefined, "AudioBridge");
    logger.info(`[Transfer] Call UUID: ${callUuid}`, undefined, "AudioBridge");
    logger.info(`[Transfer] Stream ID: ${streamSid}`, undefined, "AudioBridge");
    logger.info(`[Transfer] Target Number: ${targetNumber}`, undefined, "AudioBridge");
    logger.info(`[Transfer] From: ${fromNumber}, To: ${toNumber}, Direction: ${callDirection}`, undefined, "AudioBridge");
    
    // Wait for the AI to actually finish speaking the transfer announcement - resolves as
    // soon as response.audio.done or response.done fires for the in-flight response
    // (the latter covers a transfer with no spoken announcement, where audio.done never
    // fires) instead of a blind fixed-time guess. The 8s cap is a last-resort safety net
    // for a dropped/lost event, not the expected path.
    logger.info(`[Transfer] Waiting for AI to finish transfer announcement...`, undefined, "AudioBridge");
    await this.waitForAudioDone(session, 8000);
    
    try {
      // Determine the Plivo-owned number based on call direction:
      // - Inbound calls: toNumber is the Plivo number (what customer dialed TO)
      // - Outbound calls: fromNumber is the Plivo number (what we dialed FROM)
      // Plivo requires caller ID to be a verified/owned number
      let callerId: string;
      
      if (callDirection === "inbound") {
        callerId = toNumber || fromNumber || "";
        logger.info(`[Transfer] Inbound call - using toNumber as caller ID: ${callerId}`, undefined, "AudioBridge");
      } else {
        // Outbound or unknown - use fromNumber (the Plivo number we called from)
        callerId = fromNumber || toNumber || "";
        logger.info(`[Transfer] Outbound call - using fromNumber as caller ID: ${callerId}`, undefined, "AudioBridge");
      }
      
      const baseUrl = getDomain();
      
      const transferXmlUrl = `${baseUrl}/api/plivo/voice/transfer?target=${encodeURIComponent(targetNumber)}&callerId=${encodeURIComponent(callerId)}`;
      
      logger.info(`[Transfer] Step 1: Calling Plivo Transfer API`, undefined, "AudioBridge");
      logger.info(`[Transfer] Transfer XML URL: ${transferXmlUrl}`, undefined, "AudioBridge");
      
      // Get Plivo credentials for the API calls
      const credentials = plivoCredentialId 
        ? await db.select().from(plivoCredentials).where(eq(plivoCredentials.id, plivoCredentialId)).limit(1)
        : [];
      
      if (!credentials.length) {
        throw new Error("Plivo credentials not found");
      }
      
      const { authId, authToken } = credentials[0];
      
      // Step 1: Call Update Call API to redirect call to new URL
      // Plivo will fetch the new aleg_url which returns Dial XML
      const transferUrl = `https://api.plivo.com/v1/Account/${authId}/Call/${callUuid}/`;
      logger.info(`[Transfer] Calling Transfer API: ${transferUrl}`, undefined, "AudioBridge");
      
      const transferResponse = await axios.post(transferUrl, {
        legs: "aleg",
        aleg_url: transferXmlUrl,
        aleg_method: "GET"
      }, {
        auth: {
          username: authId,
          password: authToken
        }
      });
      
      logger.info(`[Transfer] Transfer API Response: ${transferResponse.status}`, undefined, "AudioBridge");
      logger.info(`[Transfer] Transfer API Data:`, transferResponse.data, "AudioBridge");
      
      // Step 2: Stop the stream using DELETE API
      // This triggers Plivo to fetch the aleg_url we just set
      const stopStreamUrl = `https://api.plivo.com/v1/Account/${authId}/Call/${callUuid}/Stream/`;
      logger.info(`[Transfer] Step 2: Stopping stream to trigger transfer...`, undefined, "AudioBridge");
      logger.info(`[Transfer] Stop Stream URL: ${stopStreamUrl}`, undefined, "AudioBridge");
      
      try {
        const stopResponse = await axios.delete(stopStreamUrl, {
          auth: {
            username: authId,
            password: authToken
          }
        });
        logger.info(`[Transfer] Stop Stream Response: ${stopResponse.status}`, undefined, "AudioBridge");
      } catch (stopError: any) {
        // Stream might already be stopped, log but continue
        logger.warn(`[Transfer] Stop Stream error (may be ok): ${stopError.message}`, undefined, "AudioBridge");
      }
      
      // Step 3: Mark session as disconnected (prevents end_call from triggering during transfer)
      logger.info(`[Transfer] Step 3: Marking session as disconnected`, undefined, "AudioBridge");
      session.status = "disconnected";
      
      // Step 4: Close OpenAI WebSocket (stop AI from generating more audio)
      if (session.openaiWs && session.openaiWs.readyState === WebSocket.OPEN) {
        logger.info(`[Transfer] Step 4: Closing OpenAI WebSocket...`, undefined, "AudioBridge");
        session.openaiWs.close(1000, "Transfer initiated");
      }
      
      logger.info(`[Transfer] ===== SUCCESS - Transfer initiated =====`, undefined, "AudioBridge");
      logger.info(`[Transfer] Plivo will now fetch transfer XML and connect to ${targetNumber}`, undefined, "AudioBridge");
      return { success: true };
      
    } catch (error: any) {
      logger.error(`[Transfer] ===== ERROR =====`, undefined, "AudioBridge");
      logger.error(`[Transfer] Error message: ${error.message}`, error, "AudioBridge");
      if (error.response) {
        logger.error(`[Transfer] Response status: ${error.response.status}`, undefined, "AudioBridge");
        logger.error(`[Transfer] Response data: ${JSON.stringify(error.response.data)}`, undefined, "AudioBridge");
      }
      return { success: false, error: error.message };
    }
  }

  /**
   * Execute call hangup via Plivo REST API
   * 
   * Similar to executeTransfer, we need to:
   * 1. Call Plivo Hangup API
   * 2. Close OpenAI WebSocket (stop AI from generating audio)
   * 3. Close Plivo WebSocket (ends stream cleanly)
   */
  private static async executeHangup(session: AudioBridgeSession): Promise<{ success: boolean; error?: string }> {
    const { callUuid, plivoCredentialId } = session;
    
    logger.info(`[Hangup] ===== INITIATING HANGUP =====`, undefined, "AudioBridge");
    logger.info(`[Hangup] Call UUID: ${callUuid}`, undefined, "AudioBridge");
    
    // Stop recording before hangup
    await this.stopSessionRecording(session);
    
    try {
      const client = await this.getPlivoClient(plivoCredentialId);
      if (!client) {
        throw new Error("Failed to get Plivo client");
      }
      
      // Step 1: Call Plivo Hangup API
      logger.info(`[Hangup] Calling Plivo Hangup API...`, undefined, "AudioBridge");
      await client.calls.hangup(callUuid);
      logger.info(`[Hangup] Plivo API hangup successful`, undefined, "AudioBridge");
      
      // Step 2: Mark session as disconnected
      session.status = "disconnected";
      session.endedAt = new Date();
      logger.info(`[Hangup] Session marked as disconnected`, undefined, "AudioBridge");
      
      // Step 3: Close OpenAI WebSocket (stop AI from generating more audio)
      if (session.openaiWs && session.openaiWs.readyState === WebSocket.OPEN) {
        logger.info(`[Hangup] Closing OpenAI WebSocket...`, undefined, "AudioBridge");
        session.openaiWs.close();
      }
      
      // Step 4: Close Plivo WebSocket to end the stream cleanly
      if (session.plivoWs && session.plivoWs.readyState === WebSocket.OPEN) {
        logger.info(`[Hangup] Closing Plivo WebSocket...`, undefined, "AudioBridge");
        session.plivoWs.close();
      }
      
      if (session.onEndCallback) {
        session.onEndCallback();
      }
      
      logger.info(`[Hangup] ===== SUCCESS - Call hung up =====`, undefined, "AudioBridge");
      return { success: true };
      
    } catch (error: any) {
      logger.error(`[Hangup] ===== ERROR =====`, undefined, "AudioBridge");
      logger.error(`[Hangup] Error message: ${error.message}`, error, "AudioBridge");
      return { success: false, error: error.message };
    }
  }

  /**
   * Execute audio playback via Plivo REST API
   * 
   * Uses Plivo's Play Audio on Call API:
   * POST /v1/Account/{auth_id}/Call/{call_uuid}/Play/
   * 
   * The audio file must be publicly accessible (mp3 or wav)
   */
  private static getMessagingContext(session: AudioBridgeSession, toolName: string): { userId: string; agentId: string; callId?: string; defaultTemplate?: string; fixedVariables?: Record<string, string>; fixedButtonVariables?: Record<number, string> } | null {
    if (!session.agentConfig.tools) return null;
    for (const tool of session.agentConfig.tools) {
      if (tool.name === toolName) {
        const toolAny = tool as unknown as Record<string, unknown>;
        if (toolAny._messagingContext) {
          return toolAny._messagingContext as { userId: string; agentId: string; callId?: string; defaultTemplate?: string; fixedVariables?: Record<string, string>; fixedButtonVariables?: Record<number, string> };
        }
      }
    }
    return null;
  }

  private static async handleSendEmail(
    session: AudioBridgeSession,
    params: Record<string, unknown>
  ): Promise<unknown> {
    const ctx = this.getMessagingContext(session, "send_email");
    if (!ctx) {
      logger.warn(`No messaging context found for send_email`, undefined, "AudioBridge");
      return { success: false, message: "Email tool not properly configured." };
    }

    const recipientEmail = params.recipient_email as string;
    const templateName = ctx.defaultTemplate || params.template_name as string;
    const dynamicVariables = (params.dynamic_variables as Record<string, string>) || {};

    if (!recipientEmail || !templateName) {
      return { success: false, message: "Please provide both the email address and template name." };
    }

    try {
      const autoVars: Record<string, string> = {};

      // These three lookups are independent of each other (only depend on ctx/session,
      // already available) - run them concurrently instead of serially, then apply the
      // same override order the sequential code used (call-metadata first, then the
      // scheduled-appointment record, which wins on every field except contact_name).
      const [agentNameResult, callMetaResult, latestApptResult] = await Promise.all([
        ctx.agentId
          ? db.select({ name: agents.name }).from(agents).where(eq(agents.id, ctx.agentId)).limit(1)
              .then(([row]) => row?.name)
              .catch(() => { logger.warn(`Could not look up agent name for auto-injection`, undefined, "AudioBridge"); return undefined; })
          : Promise.resolve(undefined),
        session.callUuid
          ? db.select({ metadata: plivoCalls.metadata }).from(plivoCalls).where(eq(plivoCalls.plivoCallUuid, session.callUuid)).limit(1)
              .then(([row]) => row?.metadata as Record<string, any> | undefined)
              .catch(() => { logger.warn(`Could not look up call metadata for auto-injection`, undefined, "AudioBridge"); return undefined; })
          : Promise.resolve(undefined),
        ctx.callId
          ? db.select().from(appointments).where(and(eq(appointments.callId, ctx.callId), eq(appointments.status, "scheduled"))).limit(1)
              .then(([row]) => row)
              .catch(() => { logger.warn(`Could not look up appointment data for auto-injection`, undefined, "AudioBridge"); return undefined; })
          : Promise.resolve(undefined),
      ]);

      if (agentNameResult) {
        autoVars.agent_name = agentNameResult;
      }

      const appointmentData = callMetaResult?.appointmentData;
      if (appointmentData) {
        const ad = appointmentData;
        if (ad.contactName) autoVars.contact_name = ad.contactName;
        if (ad.appointmentDate) autoVars.appointment_date = ad.appointmentDate;
        if (ad.appointmentTime) autoVars.appointment_time = ad.appointmentTime;
        if (ad.serviceName) autoVars.service_name = ad.serviceName;
        if (ad.duration) autoVars.duration = String(ad.duration);
        if (ad.notes) autoVars.appointment_notes = ad.notes;
      }

      if (latestApptResult) {
        autoVars.contact_name = autoVars.contact_name || latestApptResult.contactName;
        autoVars.appointment_date = latestApptResult.appointmentDate;
        autoVars.appointment_time = latestApptResult.appointmentTime;
        autoVars.service_name = latestApptResult.serviceName || "";
        autoVars.duration = String(latestApptResult.duration || 30);
        autoVars.appointment_notes = latestApptResult.notes || "";
      }

      if (params.contact_name) {
        autoVars.contact_name = params.contact_name as string;
      }

      const mergedVariables = { ...autoVars, ...dynamicVariables };

      const { emailTemplateService } = await importPlugin("plugins/messaging/services/email-template.service.ts");
      const result = await emailTemplateService.sendEmailByName(
        ctx.userId,
        templateName,
        recipientEmail,
        mergedVariables,
        { callId: ctx.callId, agentId: ctx.agentId }
      );

      logger.info(`send_email result: success=${result.success} to=${recipientEmail}`, undefined, "AudioBridge");
      return {
        success: result.success,
        message: result.success
          ? `Email sent successfully to ${recipientEmail}`
          : `Failed to send email: ${result.error}`,
      };
    } catch (error: any) {
      logger.error(`send_email error: ${error.message}`, error, "AudioBridge");
      return { success: false, message: "Error sending email." };
    }
  }

  private static async handleSendWhatsApp(
    session: AudioBridgeSession,
    params: Record<string, unknown>
  ): Promise<unknown> {
    const ctx = this.getMessagingContext(session, "send_whatsapp");
    if (!ctx) {
      logger.warn(`No messaging context found for send_whatsapp`, undefined, "AudioBridge");
      return { success: false, message: "WhatsApp tool not properly configured." };
    }

    const templateName = ctx.defaultTemplate || params.template_name as string;
    const language = (params.language as string) || "en_US";
    let recipientPhone = (params.phone_number as string) || "";

    if (!templateName) {
      return { success: false, message: "Please provide the WhatsApp template name." };
    }

    const digits = recipientPhone.replace(/[^0-9]/g, "");
    if (digits.length < 6) {
      if (session.callDirection === "inbound" && session.fromNumber) {
        recipientPhone = session.fromNumber;
      } else if (session.toNumber) {
        recipientPhone = session.toNumber;
      }
    }

    if (!recipientPhone || recipientPhone.replace(/[^0-9]/g, "").length < 6) {
      return { success: false, message: "Could not determine the recipient phone number." };
    }

    const collectedVars = params.variables as Record<string, string> | undefined;
    const fixedVars = ctx.fixedVariables;

    const mergedVars: Record<number, string> = {};
    if (fixedVars) {
      for (const [idx, val] of Object.entries(fixedVars)) {
        mergedVars[parseInt(idx)] = val;
      }
    }
    if (collectedVars && typeof collectedVars === "object") {
      for (const [key, val] of Object.entries(collectedVars)) {
        if (key.startsWith("var_")) {
          const idx = parseInt(key.replace("var_", ""));
          mergedVars[idx] = String(val || " ");
        }
      }
    }

    let components: any[] = [];
    const sortedIndices = Object.keys(mergedVars).map(Number).sort((a, b) => a - b);
    if (sortedIndices.length > 0) {
      const parameters = sortedIndices.map(idx => ({
        type: "text",
        text: mergedVars[idx] || " ",
      }));
      components = [{ type: "body", parameters }];
    }

    try {
      const { metaWhatsAppService, MetaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      const { whatswayService } = await importPlugin("plugins/messaging/services/whatsway.service.ts");

      const [metaSettings, whatswaySettings] = await Promise.all([
        metaWhatsAppService.getSettings(ctx.userId),
        whatswayService.getSettings(ctx.userId),
      ]);

      if (metaSettings?.isActive) {
        try {
          const templateDef = await metaWhatsAppService.getTemplateByName(ctx.userId, templateName);
          if (templateDef && templateDef.components) {
            const buttonComponents = MetaWhatsAppService.buildButtonComponents(templateDef.components, ctx.fixedButtonVariables);
            if (buttonComponents.length > 0) {
              components = [...components, ...buttonComponents];
              logger.info(`[send_whatsapp] Auto-added ${buttonComponents.length} button component(s) for template "${templateName}"`, undefined, "AudioBridge");
            }
          }
        } catch (tmplError: any) {
          logger.warn(`[send_whatsapp] Could not fetch template metadata: ${tmplError.message}`, undefined, "AudioBridge");
        }
      }

      let sendResult: { messageId: string; status: string } | undefined;

      if (metaSettings?.isActive) {
        sendResult = await metaWhatsAppService.sendTemplate(
          ctx.userId, recipientPhone, templateName, language, components,
          { callId: ctx.callId, agentId: ctx.agentId }
        );
      } else if (whatswaySettings?.isActive) {
        sendResult = await whatswayService.sendTemplate(
          ctx.userId, recipientPhone, templateName, language, components,
          { callId: ctx.callId, agentId: ctx.agentId }
        );
      } else {
        return { success: false, message: "No WhatsApp provider configured." };
      }

      try {
        const { whatsAppConversationService } = await importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts");
        const conversation = await whatsAppConversationService.getOrCreateConversation(ctx.userId, recipientPhone);
        await whatsAppConversationService.addMessage({
          conversationId: conversation.id,
          userId: ctx.userId,
          direction: "outbound",
          senderType: "agent",
          messageType: "template",
          content: `[Template: ${templateName}]`,
          templateName,
          metaMessageId: sendResult?.messageId || undefined,
          status: "sent",
          metadata: { agentId: ctx.agentId, source: "plivo-openai" },
        });
      } catch (convError: any) {
        logger.warn(`Failed to store WhatsApp in conversations: ${convError.message}`, undefined, "AudioBridge");
      }

      logger.info(`send_whatsapp result: success=true to=${recipientPhone}`, undefined, "AudioBridge");
      return { success: true, message: `WhatsApp message sent successfully to ${recipientPhone}` };
    } catch (error: any) {
      logger.error(`send_whatsapp error: ${error.message}`, error, "AudioBridge");
      return { success: false, message: "Error sending WhatsApp message." };
    }
  }

  private static async executePlayAudio(session: AudioBridgeSession, audioUrl: string): Promise<{ success: boolean; error?: string }> {
    const { callUuid, plivoCredentialId } = session;
    
    logger.info(`[PlayAudio] ===== INITIATING AUDIO PLAYBACK =====`, undefined, "AudioBridge");
    logger.info(`[PlayAudio] Call UUID: ${callUuid}`, undefined, "AudioBridge");
    logger.info(`[PlayAudio] Audio URL: ${audioUrl}`, undefined, "AudioBridge");
    
    try {
      // Get Plivo credentials
      const credentials = plivoCredentialId 
        ? await db.select().from(plivoCredentials).where(eq(plivoCredentials.id, plivoCredentialId)).limit(1)
        : [];
      
      if (!credentials.length) {
        // Try to get primary credential
        const [primaryCred] = await db
          .select()
          .from(plivoCredentials)
          .where(and(eq(plivoCredentials.isPrimary, true), eq(plivoCredentials.isActive, true)))
          .limit(1);
        
        if (!primaryCred) {
          throw new Error("Plivo credentials not found");
        }
        credentials.push(primaryCred);
      }
      
      const { authId, authToken } = credentials[0];
      
      // Construct full audio URL if it's a relative path
      let fullAudioUrl = audioUrl;
      if (audioUrl.startsWith("/")) {
        const baseUrl = getDomain();
        fullAudioUrl = `${baseUrl}${audioUrl}`;
        logger.info(`[PlayAudio] Converted relative URL to: ${fullAudioUrl}`, undefined, "AudioBridge");
      }
      
      // Call Plivo Play API
      // POST https://api.plivo.com/v1/Account/{auth_id}/Call/{call_uuid}/Play/
      const playUrl = `https://api.plivo.com/v1/Account/${authId}/Call/${callUuid}/Play/`;
      logger.info(`[PlayAudio] Calling Plivo Play API: ${playUrl}`, undefined, "AudioBridge");
      
      const playResponse = await axios.post(playUrl, {
        urls: fullAudioUrl,
        mix: true,  // Mix audio with call (so both can hear each other)
      }, {
        auth: {
          username: authId,
          password: authToken
        }
      });

      logger.info(`[PlayAudio] Plivo Play API Response: ${playResponse.status}`, undefined, "AudioBridge");
      logger.info(`[PlayAudio] Response data: ${JSON.stringify(playResponse.data)}`, undefined, "AudioBridge");

      // Playback runs on Plivo's side, mixed into the live call — the tool result (and the
      // model's next turn) does not need to wait for it to finish. This used to HEAD the
      // file and sleep for the estimated playback duration before returning, stalling the
      // model's response by seconds on every play_audio tool call.
      logger.info(`[PlayAudio] ===== SUCCESS - Playback started =====`, undefined, "AudioBridge");

      return { success: true };
      
    } catch (error: any) {
      logger.error(`[PlayAudio] ===== ERROR =====`, undefined, "AudioBridge");
      logger.error(`[PlayAudio] Error message: ${error.message}`, error, "AudioBridge");
      if (error.response) {
        logger.error(`[PlayAudio] Response status: ${error.response.status}`, undefined, "AudioBridge");
        logger.error(`[PlayAudio] Response data: ${JSON.stringify(error.response.data)}`, undefined, "AudioBridge");
      }
      return { success: false, error: error.message };
    }
  }

  /**
   * Stop recording for a session and save duration
   */
  private static async stopSessionRecording(session: AudioBridgeSession): Promise<void> {
    const { callUuid, recordingId, recordingStartTime, recordingActive, callRecordId, plivoCredentialId } = session;
    
    // Check recordingActive flag (set when recording is started, even without recordingId)
    if (!recordingActive && !recordingId) {
      logger.info(`[AudioBridge] No recording to stop for ${callUuid}`, undefined, "AudioBridge");
      return;
    }
    
    logger.info(`[AudioBridge] Stopping recording for ${callUuid}`, undefined, "AudioBridge");
    
    // Calculate recording duration
    let recordingDuration = 0;
    if (recordingStartTime) {
      recordingDuration = Math.round((Date.now() - recordingStartTime.getTime()) / 1000);
    }
    
    // Call stop API
    const result = await PlivoRecordingService.stopRecording({
      callUuid,
      plivoCredentialId,
    });
    
    if (result.success) {
      logger.info(`[AudioBridge] ✓ Recording stopped successfully`, undefined, "AudioBridge");
      logger.info(`[AudioBridge] Recording duration: ${recordingDuration}s`, undefined, "AudioBridge");
    } else {
      logger.warn(`[AudioBridge] Recording stop returned error (may already be stopped): ${result.error}`, undefined, "AudioBridge");
    }
    
    // Clear recording state
    session.recordingId = null;
    session.recordingStartTime = null;
  }

  /**
   * Get or create a Plivo client for API calls
   */
  private static async getPlivoClient(credentialId?: string): Promise<plivo.Client | null> {
    try {
      let credential: { authId: string; authToken: string } | undefined;

      if (credentialId) {
        const [cred] = await db
          .select()
          .from(plivoCredentials)
          .where(and(eq(plivoCredentials.id, credentialId), eq(plivoCredentials.isActive, true)))
          .limit(1);
        credential = cred;
      }

      if (!credential) {
        // Get primary or any active credential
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
        logger.error("No active Plivo credentials found", undefined, "AudioBridge");
        return null;
      }

      return new plivo.Client(credential.authId, credential.authToken);
    } catch (error: any) {
      logger.error(`Failed to get Plivo client: ${error.message}`, error, "AudioBridge");
      return null;
    }
  }

  /**
   * Get active session count
   */
  /** CAL-10: lets supervisors listen, whisper to the AI and take the call over (server/live-calls/hub.ts). */
  private static registerLive(session: AudioBridgeSession): void {
    const callUuid = session.callUuid;
    liveHub.register(callUuid, {
      engine: "plivo",
      recordId: session.callRecordId,
      startedAt: session.startedAt,
      sendToCaller: (payload) => {
        if (session.plivoWs && session.plivoWs.readyState === WebSocket.OPEN) {
          session.plivoWs.send(JSON.stringify({ event: "playAudio", media: { contentType: "audio/x-mulaw", sampleRate: 8000, payload } }));
        }
      },
      interruptAi: () => this.interrupt(callUuid),
      note: (text) => {
        if (session.openaiWs && session.openaiWs.readyState === WebSocket.OPEN) {
          session.openaiWs.send(JSON.stringify({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text }] } }));
        }
      },
      prompt: (text) => { void this.sendMessage(callUuid, text); },
      transcript: () => session.transcriptParts,
    });
  }

  static getActiveSessionCount(): number {
    return this.activeSessions.size;
  }

  /**
   * Get session by call UUID
   */
  static getSession(callUuid: string): AudioBridgeSession | undefined {
    return this.activeSessions.get(callUuid);
  }

  /**
   * Check if session is active
   */
  static isSessionActive(callUuid: string): boolean {
    const session = this.activeSessions.get(callUuid);
    return session?.status === "connected";
  }

  /**
   * Convert mulaw 8kHz to PCM16 24kHz for OpenAI
   * Includes upsampling from 8kHz to 24kHz (3x) using linear interpolation
   * 
   * For each pair of input samples, we insert 2 interpolated samples between them:
   * Input:  S0 -------- S1 -------- S2
   * Output: S0, i1, i2, S1, i3, i4, S2, i5, i6
   * Where i1, i2 are linearly interpolated between S0 and S1, etc.
   */
  private static mulawToPcm16(mulawData: Buffer): Buffer {
    const inputLength = mulawData.length;
    if (inputLength === 0) return Buffer.alloc(0);

    // Upsample 3x: 8kHz → 24kHz (3 output samples per input sample)
    const outputLength = inputLength * 3 * 2; // 3x samples, 2 bytes per sample
    const output = Buffer.alloc(outputLength);

    let outIndex = 0;

    // Decode all mulaw samples first for interpolation
    const pcmSamples: number[] = new Array(inputLength);
    for (let i = 0; i < inputLength; i++) {
      pcmSamples[i] = MULAW_DECODE_TABLE[mulawData[i]];
    }

    for (let i = 0; i < inputLength; i++) {
      const currentSample = pcmSamples[i];
      const nextSample = i < inputLength - 1 ? pcmSamples[i + 1] : currentSample;

      // Output 3 samples: current + 2 interpolated toward next
      // Position 0: original sample
      // Position 1: 1/3 of the way to next sample
      // Position 2: 2/3 of the way to next sample
      for (let j = 0; j < 3; j++) {
        const t = j / 3; // 0, 0.333, 0.667
        const interpolatedSample = Math.round(currentSample + (nextSample - currentSample) * t);
        const clampedSample = Math.max(-32768, Math.min(32767, interpolatedSample));
        
        // Write as little-endian 16-bit signed integer
        output.writeInt16LE(clampedSample, outIndex);
        outIndex += 2;
      }
    }

    return output;
  }

  /**
   * Convert PCM16 24kHz to mulaw 8kHz for Plivo
   * Includes downsampling from 24kHz to 8kHz (1/3) using averaging
   * 
   * For every 3 input samples, we average them into 1 output sample.
   * This provides better quality than simply decimating (taking every 3rd sample)
   * by acting as a simple low-pass filter to prevent aliasing.
   */
  private static pcm16ToMulaw(pcmData: Buffer): Buffer {
    const inputSamples = pcmData.length / 2;
    // Downsample 3x: 24kHz → 8kHz
    const outputLength = Math.floor(inputSamples / 3);
    const output = Buffer.alloc(outputLength);

    for (let i = 0; i < outputLength; i++) {
      // Average 3 consecutive samples for better quality downsampling
      const baseIndex = i * 3;
      let sum = 0;
      let count = 0;

      for (let j = 0; j < 3; j++) {
        const sampleIndex = baseIndex + j;
        const byteOffset = sampleIndex * 2;
        
        if (byteOffset + 1 < pcmData.length) {
          sum += pcmData.readInt16LE(byteOffset);
          count++;
        }
      }

      // Average the samples (acts as simple low-pass filter)
      const avgSample = count > 0 ? Math.round(sum / count) : 0;
      const clampedSample = Math.max(-32768, Math.min(32767, avgSample));
      output[i] = this.linearToMulaw(clampedSample);
    }

    return output;
  }

  /**
   * Convert linear PCM sample to mulaw byte
   */
  private static linearToMulaw(sample: number): number {
    const MULAW_MAX = 0x1FFF;
    const MULAW_BIAS = 33;
    const CLIP = 32635;

    // Get sign
    const sign = (sample >> 8) & 0x80;
    if (sign !== 0) {
      sample = -sample;
    }
    
    // Clip
    if (sample > CLIP) {
      sample = CLIP;
    }
    
    // Add bias
    sample = sample + MULAW_BIAS;
    
    // Find segment
    let exponent = 7;
    let mask = 0x4000;
    while ((sample & mask) === 0 && exponent > 0) {
      exponent--;
      mask >>= 1;
    }
    
    // Get mantissa
    const mantissa = (sample >> (exponent + 3)) & 0x0F;
    
    // Combine and complement
    const mulawByte = ~(sign | (exponent << 4) | mantissa);
    
    return mulawByte & 0xFF;
  }

  /**
   * Update call metadata in database after successful tool executions
   * This is critical for CRM Lead Processor to detect appointments, forms, and transfers
   * Uses deep merge for nested objects (aiInsights, appointmentData, formData) to preserve existing values
   */
  private static async updateCallMetadata(
    callUuid: string, 
    metadataUpdates: Record<string, unknown>
  ): Promise<void> {
    try {
      // Find the call record by plivoCallUuid
      const [existingCall] = await db
        .select()
        .from(plivoCalls)
        .where(eq(plivoCalls.plivoCallUuid, callUuid))
        .limit(1);

      if (!existingCall) {
        logger.warn(`Cannot update metadata - call not found: ${callUuid}`, undefined, "AudioBridge");
        return;
      }

      // Deep merge existing metadata with new updates
      const existingMetadata = (existingCall.metadata as Record<string, unknown>) || {};
      const updatedMetadata = this.deepMergeMetadata(existingMetadata, metadataUpdates);

      // Update the call record with merged metadata
      // Also update wasTransferred column if it's in the updates
      const updateFields: Record<string, unknown> = {
        metadata: updatedMetadata,
      };

      // Update dedicated columns if present in metadata updates
      if (metadataUpdates.wasTransferred === true) {
        updateFields.wasTransferred = true;
      }
      if (metadataUpdates.transferredTo) {
        updateFields.transferredTo = metadataUpdates.transferredTo;
        updateFields.transferredAt = new Date();
      }

      await db
        .update(plivoCalls)
        .set(updateFields)
        .where(eq(plivoCalls.id, existingCall.id));

      logger.info(`Updated call metadata for ${callUuid}: ${Object.keys(metadataUpdates).join(", ")}`, undefined, "AudioBridge");
    } catch (error: any) {
      logger.error(`Failed to update call metadata for ${callUuid}`, error, "AudioBridge");
    }
  }

  /**
   * Deep merge metadata objects, preserving nested values
   * Critical for preserving aiInsights, appointmentData, formData across multiple tool calls
   */
  private static deepMergeMetadata(
    existing: Record<string, unknown>,
    updates: Record<string, unknown>
  ): Record<string, unknown> {
    const result: Record<string, unknown> = { ...existing };

    for (const key of Object.keys(updates)) {
      const existingValue = existing[key];
      const updateValue = updates[key];

      // Deep merge for known nested objects
      if (
        (key === "aiInsights" || key === "appointmentData" || key === "formData") &&
        typeof existingValue === "object" && existingValue !== null &&
        typeof updateValue === "object" && updateValue !== null &&
        !Array.isArray(existingValue) && !Array.isArray(updateValue)
      ) {
        result[key] = {
          ...(existingValue as Record<string, unknown>),
          ...(updateValue as Record<string, unknown>),
        };
      } else {
        // For all other keys, new value overwrites
        result[key] = updateValue;
      }
    }

    return result;
  }
}
