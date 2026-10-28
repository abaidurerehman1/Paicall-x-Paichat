/**
 * Play Audio ElevenLabs Tool Configuration
 * 
 * Configures the play_audio webhook tool for ElevenLabs agents.
 * When a Flow Agent needs to play audio during a call, ElevenLabs calls
 * our webhook with the audio details, which triggers audio playback.
 * 
 * Tool Type: "webhook" (server-side) - ElevenLabs calls our endpoint directly
 */

import { getDomain } from "../utils/domain";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const PERSISTED_SECRET_PATH = path.join(process.cwd(), ".play-audio-webhook-secret");

let playAudioWebhookSecret: string | null = null;

/**
 * Shared-secret token embedded in the webhook URL, mirroring the pattern used by
 * appointment/form/RAG tool webhooks. Without this, anyone who learns an ElevenLabs
 * agent ID (not a secret - visible in client configs/dashboards) could POST an
 * arbitrary audioUrl and have the server inject audio into that tenant's live call.
 */
export function getPlayAudioWebhookSecret(): string {
  if (!playAudioWebhookSecret) {
    if (process.env.PLAY_AUDIO_WEBHOOK_SECRET) {
      playAudioWebhookSecret = process.env.PLAY_AUDIO_WEBHOOK_SECRET;
    } else {
      try {
        if (fs.existsSync(PERSISTED_SECRET_PATH)) {
          playAudioWebhookSecret = fs.readFileSync(PERSISTED_SECRET_PATH, "utf-8").trim();
        }
      } catch (err) {
        // ignore read errors
      }

      if (!playAudioWebhookSecret) {
        playAudioWebhookSecret = crypto.randomBytes(32).toString("hex");
      }

      try {
        fs.writeFileSync(PERSISTED_SECRET_PATH, playAudioWebhookSecret, { mode: 0o600 });
      } catch (err) {
        console.warn("[PlayAudio Tool] Could not persist webhook secret to file - secret will change on restart");
      }
    }
  }
  return playAudioWebhookSecret;
}

export function validatePlayAudioWebhookToken(providedToken: string | undefined): boolean {
  if (!providedToken) {
    return false;
  }
  const secret = getPlayAudioWebhookSecret();

  const providedBuffer = Buffer.from(providedToken);
  const secretBuffer = Buffer.from(secret);

  if (providedBuffer.length !== secretBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuffer, secretBuffer);
}

export interface PlayAudioNodeInfo {
  nodeId: string;
  audioUrl: string;
  audioFileName: string;
  interruptible: boolean;
  waitForComplete: boolean;
}

export interface PlayAudioWebhookToolConfig {
  type: "webhook";
  name: string;
  description: string;
  api_schema: {
    url: string;
    method: "POST";
    headers: Record<string, string>;
    request_body_schema: Record<string, any>;
  };
}

/**
 * Build ElevenLabs webhook tool for play_audio node
 * Called after agent is created so we have the agentId for the webhook URL
 * 
 * @param nodeId - The flow node ID for unique tool naming
 * @param audioUrl - The URL of the audio file to play
 * @param audioFileName - The display name of the audio file
 * @param interruptible - Whether the audio can be interrupted
 * @param waitForComplete - Whether to wait for audio to complete
 * @param elevenLabsAgentId - The ElevenLabs agent ID for the webhook URL
 */
export function getPlayAudioWebhookTool(
  nodeId: string,
  audioUrl: string,
  audioFileName: string,
  interruptible: boolean,
  waitForComplete: boolean,
  elevenLabsAgentId: string
): PlayAudioWebhookToolConfig {
  const domain = getDomain();
  const token = getPlayAudioWebhookSecret();
  const webhookUrl = `${domain}/api/elevenlabs/tools/play-audio/${token}/${elevenLabsAgentId}`;
  
  const toolName = `play_audio_${nodeId.slice(-8)}`;
  
  console.log(`🔊 [PlayAudio Tool] Creating webhook tool for agent ${elevenLabsAgentId}`);
  console.log(`   Tool name: ${toolName}`);
  console.log(`   Audio URL: ${audioUrl}`);
  console.log(`   Webhook URL: ${webhookUrl}`);
  
  return {
    type: "webhook",
    name: toolName,
    description: `Play the audio file "${audioFileName}". Call this tool to play the audio during the conversation.`,
    api_schema: {
      url: webhookUrl,
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      request_body_schema: {
        type: "object",
        properties: {
          audioUrl: {
            type: "string",
            description: "The URL of the audio file to play",
            const: audioUrl
          },
          interruptible: {
            type: "boolean",
            description: "Whether the audio can be interrupted",
            const: interruptible
          },
          waitForComplete: {
            type: "boolean",
            description: "Whether to wait for audio to complete",
            const: waitForComplete
          }
        },
        required: ["audioUrl"]
      }
    }
  };
}
