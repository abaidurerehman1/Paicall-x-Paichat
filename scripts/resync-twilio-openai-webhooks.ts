/**
 * Point all Twilio+OpenAI incoming-connection phone numbers at this app's
 * /api/twilio-openai/voice/incoming URL using APP_DOMAIN (or BASE_URL).
 *
 * Production: set APP_DOMAIN=https://paicall.paisolsolutions.com (or your hostname), not http://13.50.242.47:5000 —
 * Twilio expects stable public HTTPS. Then run this script or use Resync webhook in the app.
 *
 * Remote server (example):
 *   ssh -i paisol_saas_01.pem ubuntu@13.50.242.47
 *   cd /path/to/AgentLabs && npm run resync:twilio-openai-webhooks
 *
 * Usage (from repo root): npm run resync:twilio-openai-webhooks
 */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { agents, incomingConnections, phoneNumbers } from "@shared/schema";
import { getDomain } from "../server/utils/domain";
import { twilioService } from "../server/services/twilio";

async function main() {
  const domain = getDomain();
  const webhookUrl = `${domain}/api/twilio-openai/voice/incoming`;
  console.log(`Using webhook base from getDomain(): ${domain}`);
  console.log(`Target Voice URL: ${webhookUrl}\n`);

  const rows = await db
    .select({
      connectionId: incomingConnections.id,
      twilioSid: phoneNumbers.twilioSid,
      phoneNumber: phoneNumbers.phoneNumber,
      agentName: agents.name,
    })
    .from(incomingConnections)
    .innerJoin(agents, eq(incomingConnections.agentId, agents.id))
    .innerJoin(phoneNumbers, eq(incomingConnections.phoneNumberId, phoneNumbers.id))
    .where(eq(agents.telephonyProvider, "twilio_openai"));

  if (rows.length === 0) {
    console.log("No Twilio+OpenAI incoming connections found. Nothing to do.");
    return;
  }

  let ok = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    if (!row.twilioSid) {
      console.warn(`SKIP ${row.phoneNumber} (no twilioSid)`);
      skipped++;
      continue;
    }
    try {
      await twilioService.updatePhoneNumber(row.twilioSid, { voiceUrl: webhookUrl });
      ok++;
      console.log(`OK   ${row.phoneNumber}  (${row.agentName || row.connectionId})`);
    } catch (e: unknown) {
      failed++;
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`FAIL ${row.phoneNumber}: ${msg}`);
    }
  }

  console.log("");
  console.log("========== RESYNC COMPLETE ==========");
  console.log(`Target: ${webhookUrl}`);
  console.log(`OK: ${ok}  SKIP: ${skipped}  FAIL: ${failed}`);
  console.log("=====================================");

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
