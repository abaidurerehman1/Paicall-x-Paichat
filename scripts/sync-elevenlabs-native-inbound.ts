/**
 * Full ElevenLabs native inbound sync for incoming connections (ElevenLabs agents, not Twilio+OpenAI).
 *
 * Usage:
 *   npx tsx scripts/sync-elevenlabs-native-inbound.ts
 *   npx tsx scripts/sync-elevenlabs-native-inbound.ts --phone=+17828222186
 */
import "dotenv/config";
import { eq, and, or, isNull } from "drizzle-orm";
import { db } from "../server/db";
import { incomingConnections, agents, phoneNumbers } from "@shared/schema";
import {
  syncElevenLabsNativeInboundForConnection,
  findConnectionIdByPhoneE164,
} from "../server/services/elevenlabs-native-inbound-sync";
import { ELEVENLABS_NATIVE_TWILIO_VOICE_URL } from "../server/constants/elevenlabs-telephony";

function normalizeE164(phone: string): string {
  let cleaned = phone.replace(/[\s\-\(\)]/g, "");
  if (!cleaned.startsWith("+")) cleaned = "+" + cleaned;
  return cleaned;
}

async function main() {
  const phoneArg = process.argv.find((a) => a.startsWith("--phone="));
  const phoneFilter = phoneArg ? normalizeE164(phoneArg.slice("--phone=".length)) : null;

  if (phoneFilter) {
    const id = await findConnectionIdByPhoneE164(phoneFilter);
    if (!id) {
      console.error(`No incoming connection found for ${phoneFilter}`);
      process.exit(1);
    }
    const result = await syncElevenLabsNativeInboundForConnection(id);
    if (!result.ok) {
      console.error(`Failed: ${result.error} (${result.code})`);
      process.exit(1);
    }
    console.log(`OK ${result.phoneNumber}`);
    console.log(`Steps: ${result.steps.join(", ")}`);
    console.log(
      `Twilio Voice URL (fixed): ${ELEVENLABS_NATIVE_TWILIO_VOICE_URL}. APP_DOMAIN only affects conversation.completed webhooks.`,
    );
    return;
  }

  const rowIds = await db
    .select({ id: incomingConnections.id, phone: phoneNumbers.phoneNumber })
    .from(incomingConnections)
    .innerJoin(agents, eq(incomingConnections.agentId, agents.id))
    .innerJoin(phoneNumbers, eq(incomingConnections.phoneNumberId, phoneNumbers.id))
    .where(
      and(
        eq(agents.type, "incoming"),
        or(isNull(agents.telephonyProvider), eq(agents.telephonyProvider, "twilio")),
      ),
    );

  if (rowIds.length === 0) {
    console.log("No incoming connections found.");
    return;
  }

  for (const row of rowIds) {
    const result = await syncElevenLabsNativeInboundForConnection(row.id);
    if (!result.ok) {
      console.warn(`SKIP ${row.phone ?? row.id}: ${result.error} (${result.code})`);
      continue;
    }
    console.log(`OK ${result.phoneNumber}`);
    console.log(`   ${result.steps.join(", ")}`);
  }
  console.log(`\nTwilio Voice URL (fixed): ${ELEVENLABS_NATIVE_TWILIO_VOICE_URL}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
