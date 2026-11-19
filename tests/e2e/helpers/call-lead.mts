// One finished call through the CRM lead processor — what the call engines do when a call ends.
// Args: userId phone direction(outgoing|incoming) campaignId|- callId     Prints: RESULT {"leadId", "category"}
await import(new URL("../../../server/load-env.ts", import.meta.url).href);
const { CRMLeadProcessor } = await import(new URL("../../../server/engines/crm/lead-processor.service.ts", import.meta.url).href);

const [userId, phone, direction, campaignId, callId] = process.argv.slice(2);
const outgoing = direction === "outgoing";
const result = await CRMLeadProcessor.processCall({
  id: callId, userId, phoneNumber: phone,
  toNumber: outgoing ? phone : "+15550000001", fromNumber: outgoing ? "+15550000001" : phone,
  callDirection: outgoing ? "outgoing" : "incoming", status: "completed", duration: 75,
  campaignId: campaignId === "-" ? null : campaignId,
  aiSummary: "The caller wants a call back next week about prices.",
  aiInsights: { primaryOutcome: "need_follow_up" },
  engine: "twilio-openai",
});
console.log(`RESULT ${JSON.stringify({ leadId: result.leadId, category: result.qualification.category })}`);
process.exit(0);
