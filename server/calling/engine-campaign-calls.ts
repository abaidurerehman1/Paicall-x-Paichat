/**
 * Campaign calls placed by the OpenAI engines (Twilio + OpenAI, Plivo + OpenAI).
 *
 * Those engines keep each call in their own table (twilio_openai_calls, plivo_calls), not in `calls`. This module
 * reads them in the shape of a `calls` row, so the campaign page, batch status and completion check see them, and
 * ties a flow agent's run (flow_executions) to the engine's call ID, which is what the engines' end-of-call code
 * looks up.
 */
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db";
import { campaigns, flowExecutions, plivoCalls, twilioOpenaiCalls, type Call } from "@shared/schema";

export type EngineProvider = "twilio_openai" | "plivo";

/**
 * Whether a campaign's batch job ID is an OpenAI-engine run ("plivo-<campaign id>", "twilio-openai-<campaign id>";
 * "twilio_openai-" from older rows) rather than an ElevenLabs batch, which must never be asked about it.
 */
const LOCAL_BATCH_PREFIXES = ["plivo-", "twilio-openai-", "twilio_openai-"];
export function isNonElevenLabsBatchJob(batchJobId: string): boolean {
  return LOCAL_BATCH_PREFIXES.some((p) => batchJobId.startsWith(p));
}

type EngineRow = typeof twilioOpenaiCalls.$inferSelect | typeof plivoCalls.$inferSelect;

/** An engine call in the shape of a `calls` row (the fields the campaign code reads). */
export function engineCallAsCall(row: EngineRow, provider: EngineProvider): Call {
  const providerSid = "twilioCallSid" in row ? row.twilioCallSid : row.plivoCallUuid;
  return {
    id: row.id,
    userId: row.userId,
    campaignId: row.campaignId,
    contactId: row.contactId,
    incomingConnectionId: null,
    widgetId: null,
    incomingAgentId: null,
    phoneNumber: row.toNumber,
    fromNumber: row.fromNumber,
    toNumber: row.toNumber,
    twilioSid: providerSid ?? null,
    elevenLabsConversationId: null,
    status: row.status,
    callDirection: row.callDirection,
    duration: row.duration,
    recordingUrl: row.recordingUrl,
    transcript: row.transcript,
    aiSummary: row.aiSummary,
    classification: row.classification,
    sentiment: row.sentiment,
    metadata: { ...((row.metadata as Record<string, unknown> | null) ?? {}), telephonyProvider: provider },
    wasTransferred: row.wasTransferred,
    transferredTo: row.transferredTo,
    transferredAt: row.transferredAt,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    globalContactId: row.globalContactId,
    createdAt: row.createdAt,
    agentId: row.agentId,
    engineType: provider,
    creditsUsed: null,
  } as Call;
}

/** The campaign's calls from both OpenAI engines. */
export async function engineCallsForCampaign(campaignId: string): Promise<Call[]> {
  const [twilio, plivo] = await Promise.all([
    db.select().from(twilioOpenaiCalls).where(eq(twilioOpenaiCalls.campaignId, campaignId)),
    db.select().from(plivoCalls).where(eq(plivoCalls.campaignId, campaignId)),
  ]);
  return [...twilio.map((r) => engineCallAsCall(r, "twilio_openai")), ...plivo.map((r) => engineCallAsCall(r, "plivo"))];
}

/** Removes the campaign's engine calls and their flow runs (a campaign restart starts from nothing). */
export async function deleteEngineCallsForCampaign(campaignId: string): Promise<number> {
  const ids = (await engineCallsForCampaign(campaignId)).map((c) => c.id);
  if (!ids.length) return 0;
  await db.delete(flowExecutions).where(inArray(flowExecutions.callId, ids));
  await db.delete(twilioOpenaiCalls).where(eq(twilioOpenaiCalls.campaignId, campaignId));
  await db.delete(plivoCalls).where(eq(plivoCalls.campaignId, campaignId));
  return ids.length;
}

/** A flow agent's run for a campaign call, keyed by the engine's call ID. */
export async function startEngineFlowRun(run: {
  callId: string; flowId: string; campaignId: string; contactPhone: string; provider: EngineProvider;
}): Promise<void> {
  const [campaign] = await db.select({ name: campaigns.name }).from(campaigns).where(eq(campaigns.id, run.campaignId)).limit(1);
  await db.insert(flowExecutions).values({
    id: nanoid(),
    callId: run.callId,
    flowId: run.flowId,
    currentNodeId: null,
    status: "running",
    variables: {},
    pathTaken: [],
    metadata: {
      campaignId: run.campaignId,
      campaignName: campaign?.name ?? "",
      contactPhone: run.contactPhone,
      nativeExecution: true,
      telephonyProvider: run.provider,
    },
  });
}

/** Closes a flow run the end-of-call stream didn't (unanswered, busy, failed or cut-off calls). */
export async function finishEngineFlowRun(callId: string, success: boolean): Promise<void> {
  await db
    .update(flowExecutions)
    .set({ status: success ? "completed" : "failed", completedAt: new Date() })
    .where(and(eq(flowExecutions.callId, callId), eq(flowExecutions.status, "running")));
}
