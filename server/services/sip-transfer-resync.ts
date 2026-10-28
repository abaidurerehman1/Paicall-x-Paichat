import { db } from "../db";
import { sql } from "drizzle-orm";
import { ElevenLabsService, isAgentOnSipPhoneNumber } from "./elevenlabs";
import { ElevenLabsPoolService } from "./elevenlabs-pool";
import { IncomingAgentService } from "./incoming-agent";
import { storage } from "../storage";
import { getAppointmentWebhookSecret } from "./appointment-elevenlabs-tool";


let ElevenLabsSipServiceClass: any = null;
async function getElevenLabsSipService() {
  if (!ElevenLabsSipServiceClass) {
    try {
      const { importPlugin } = await import("../utils/plugin-import");
      const mod = await importPlugin("plugins/sip-engine/services/elevenlabs-sip.service.ts");
      ElevenLabsSipServiceClass = mod.ElevenLabsSipService;
    } catch {
      return null;
    }
  }
  return ElevenLabsSipServiceClass;
}

export async function resyncSipTrunkConfigs(): Promise<void> {
  try {
    const ElevenLabsSipService = await getElevenLabsSipService();
    if (!ElevenLabsSipService) {
      console.log(`[SIP Config Resync] SIP engine plugin not available, skipping`);
      return;
    }

    const result = await db.execute(sql`
      SELECT sp.id, sp.phone_number, sp.external_elevenlabs_phone_id, sp.user_id,
             st.id as trunk_id, st.sip_host, st.sip_port, st.transport, st.provider,
             st.username, st.password, st.media_encryption
      FROM sip_phone_numbers sp
      JOIN sip_trunks st ON sp.sip_trunk_id = st.id
      WHERE sp.engine = 'elevenlabs-sip'
        AND sp.external_elevenlabs_phone_id IS NOT NULL
        AND sp.is_active = true
    `);

    if (!result.rows || result.rows.length === 0) {
      console.log(`[SIP Config Resync] No ElevenLabs SIP phone numbers found`);
      return;
    }

    console.log(`[SIP Config Resync] Found ${result.rows.length} SIP phone number(s) to resync config`);

    let updated = 0;
    let failed = 0;

    for (const row of result.rows) {
      const phone = row as any;
      try {
        const trunk = {
          id: phone.trunk_id,
          sipHost: phone.sip_host,
          sipPort: phone.sip_port,
          transport: phone.transport,
          provider: phone.provider,
          username: phone.username,
          password: phone.password,
          mediaEncryption: phone.media_encryption,
          engine: "elevenlabs-sip" as const,
        };

        await ElevenLabsSipService.updatePhoneNumberSipConfig(
          phone.user_id,
          phone.external_elevenlabs_phone_id,
          trunk,
          phone.phone_number
        );
        updated++;
        console.log(`   [SIP Config Resync] Updated ${phone.phone_number} (media_encryption: ${phone.media_encryption})`);
      } catch (error: any) {
        failed++;
        console.warn(`   [SIP Config Resync] Failed ${phone.phone_number}: ${error.message}`);
      }

      // Spread the burst of ElevenLabs API calls out instead of firing them as fast as possible
      await new Promise(r => setTimeout(r, 150));
    }

    console.log(`[SIP Config Resync] Complete: ${updated} updated, ${failed} failed`);
  } catch (error: any) {
    console.warn(`[SIP Config Resync] Failed: ${error.message}`);
  }
}

export async function resyncSipAgentTransferTools(): Promise<void> {
  try {
    const result = await db.execute(sql`
      SELECT a.id, a.name, a.type, a.eleven_labs_agent_id, a.transfer_phone_number,
             st.sip_host, st.sip_port, st.transport
      FROM agents a
      JOIN sip_phone_numbers sp ON sp.agent_id = a.id AND sp.is_active = true
      JOIN sip_trunks st ON sp.sip_trunk_id = st.id
      WHERE a.transfer_enabled = true
        AND a.transfer_phone_number IS NOT NULL
        AND a.eleven_labs_agent_id IS NOT NULL
    `);

    if (!result.rows || result.rows.length === 0) {
      console.log(`📞 [SIP Resync] No SIP agents with transfer enabled found`);
      return;
    }

    console.log(`📞 [SIP Resync] Found ${result.rows.length} SIP agent(s) with transfer enabled`);

    for (const row of result.rows) {
      const agent = row as any;
      try {
        const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
        if (!credential) {
          console.warn(`   ⚠️  No credential for agent ${agent.name} (${agent.id}), skipping`);
          continue;
        }

        const elevenLabsService = new ElevenLabsService(credential.apiKey);

        const phoneNumber = agent.transfer_phone_number.startsWith("+")
          ? agent.transfer_phone_number
          : `+${agent.transfer_phone_number}`;

        console.log(`   📞 Resyncing ${agent.name} (${agent.type}): ${phoneNumber} (conference transfer)`);

        if (agent.type === "incoming") {
          const currentAgent = await storage.getAgent(agent.id);
          if (currentAgent) {
            await IncomingAgentService.updateInElevenLabs(
              agent.id,
              agent.eleven_labs_agent_id,
              currentAgent,
              { databaseAgentId: agent.id, systemPrompt: currentAgent.systemPrompt || undefined }
            );
            console.log(`   ✅ Resynced incoming agent: ${agent.name}`);
          }
        } else {
          await elevenLabsService.updateAgentTools(agent.eleven_labs_agent_id, {
            transferEnabled: true,
            transferPhoneNumber: agent.transfer_phone_number,
            detectLanguageEnabled: true,
            endConversationEnabled: true,
            databaseAgentId: agent.id,
          });
          console.log(`   ✅ Resynced agent tools: ${agent.name}`);
        }
      } catch (error: any) {
        console.warn(`   ⚠️  Failed to resync agent ${agent.name}: ${error.message}`);
      }

      // Spread the burst of ElevenLabs API calls out instead of firing them as fast as possible
      await new Promise(r => setTimeout(r, 150));
    }

    console.log(`📞 [SIP Resync] Complete`);
  } catch (error: any) {
    console.warn(`⚠️  [SIP Resync] Failed: ${error.message}`);
  }
}

/**
 * Resync appointment webhook tool URLs for all agents with appointment booking enabled.
 * This ensures that after a server restart, the appointment webhook URL baked into
 * ElevenLabs agent configs uses the current persisted secret (not a stale one).
 * Runs once at startup, non-blocking.
 */
export async function resyncAppointmentWebhookUrls(): Promise<void> {
  try {
    getAppointmentWebhookSecret();
    
    const result = await db.execute(sql`
      SELECT id, name, eleven_labs_agent_id
      FROM agents
      WHERE appointment_booking_enabled = true
        AND eleven_labs_agent_id IS NOT NULL
    `);

    if (!result.rows || result.rows.length === 0) {
      console.log(`📅 [Appointment Resync] No agents with appointment booking found`);
      return;
    }

    console.log(`📅 [Appointment Resync] Found ${result.rows.length} agent(s) with appointment booking enabled`);
    
    let updated = 0;
    let failed = 0;

    for (const row of result.rows) {
      const agent = row as any;
      try {
        const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
        if (!credential) {
          console.warn(`   ⚠️ No credential for agent ${agent.name} (${agent.id}), skipping`);
          continue;
        }

        const elevenLabsService = new ElevenLabsService(credential.apiKey);
        await elevenLabsService.refreshAppointmentToolWithCurrentDate(agent.eleven_labs_agent_id);
        updated++;
        console.log(`   ✅ Resynced appointment webhook URL: ${agent.name}`);
      } catch (error: any) {
        failed++;
        console.warn(`   ⚠️ Failed to resync appointment for ${agent.name}: ${error.message}`);
      }
    }

    console.log(`📅 [Appointment Resync] Complete: ${updated} updated, ${failed} failed`);
  } catch (error: any) {
    console.warn(`⚠️ [Appointment Resync] Failed: ${error.message}`);
  }
}

