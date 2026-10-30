/**
 * In-call tools for ElevenLabs agents. ElevenLabs calls these webhooks (URLs built by
 * buildMessagingEmailTool / buildMessagingWhatsappTool in server/services/elevenlabs.ts):
 *   POST /api/webhooks/messaging/send-email/:secret/:elevenLabsAgentId
 *   POST /api/webhooks/messaging/send-whatsapp/:secret/:elevenLabsAgentId
 *
 * Twilio+OpenAI and Plivo agents do the same work inside the audio bridges instead.
 */
import { queryOne } from "./db";
import { emailTemplateService } from "./email-template.service";
import { MetaWhatsAppService, metaWhatsAppService } from "./meta-whatsapp.service";
import { normalizePhone } from "./phone";
import { whatsAppConversationService } from "./whatsapp-conversation.service";

type AgentRow = {
  id: string;
  user_id: string;
  name: string;
  messaging_email_enabled: boolean | null;
  messaging_whatsapp_enabled: boolean | null;
  messaging_email_template: string | null;
  messaging_whatsapp_template: string | null;
  messaging_whatsapp_variables: string | null;
};

export async function findAgentByElevenLabsId(elevenLabsAgentId: string): Promise<AgentRow | null> {
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(elevenLabsAgentId)) return null;
  return queryOne<AgentRow>(
    `SELECT id, user_id, name, messaging_email_enabled, messaging_whatsapp_enabled, messaging_email_template,
            messaging_whatsapp_template, messaging_whatsapp_variables
     FROM agents WHERE eleven_labs_agent_id = $1 LIMIT 1`,
    [elevenLabsAgentId],
  );
}

export async function elevenLabsSendEmail(agent: AgentRow, body: any) {
  if (!agent.messaging_email_enabled) return { success: false, message: "Email is not enabled for this agent." };
  const recipient = typeof body?.recipient_email === "string" ? body.recipient_email.trim() : "";
  const templateName = agent.messaging_email_template || (typeof body?.template_name === "string" ? body.template_name : "");
  if (!recipient || !templateName) return { success: false, message: "Please provide both the email address and template name." };
  const vars: Record<string, string> = { agent_name: agent.name };
  if (body?.dynamic_variables && typeof body.dynamic_variables === "object") {
    for (const [k, v] of Object.entries(body.dynamic_variables)) if (v !== null && v !== undefined) vars[k] = String(v);
  }
  if (typeof body?.contact_name === "string") vars.contact_name = body.contact_name;
  const result = await emailTemplateService.sendEmailByName(agent.user_id, templateName, recipient, vars, { agentId: agent.id });
  return { success: result.success, message: result.success ? `Email sent successfully to ${recipient}` : `Failed to send email: ${result.error}` };
}

/** Agent's saved variable config → fixed body values and fixed button values (same rules as the call engines). */
function fixedVariables(config: string | null) {
  const body: Record<number, string> = {};
  const buttons: Record<number, string> = {};
  if (!config) return { body, buttons };
  try {
    for (const [key, val] of Object.entries(JSON.parse(config) as Record<string, any>)) {
      if (!val || typeof val !== "object") continue;
      if (val.componentType === "button") {
        const idx = key.startsWith("btn_") ? parseInt(key.slice(4)) : parseInt(key);
        if (!isNaN(idx)) buttons[idx] = val.value || "";
      } else if (val.mode === "fixed") {
        const idx = parseInt(key);
        if (!isNaN(idx)) body[idx] = val.value || "";
      }
    }
  } catch {
    // Bad JSON: no fixed values.
  }
  return { body, buttons };
}

export async function elevenLabsSendWhatsApp(agent: AgentRow, body: any) {
  if (!agent.messaging_whatsapp_enabled) return { success: false, message: "WhatsApp is not enabled for this agent." };
  const templateName = agent.messaging_whatsapp_template || (typeof body?.template_name === "string" ? body.template_name : "");
  if (!templateName) return { success: false, message: "Please provide the WhatsApp template name." };
  const phone = normalizePhone(body?.phone_number);
  if (!phone) return { success: false, message: "Could not determine the recipient phone number." };

  const settings = await metaWhatsAppService.getSettings(agent.user_id);
  if (!settings?.isActive) return { success: false, message: "No WhatsApp provider configured." };

  const fixed = fixedVariables(agent.messaging_whatsapp_variables);
  const bodyVars: Record<number, string> = { ...fixed.body };
  const buttonVars: Record<number, string> = { ...fixed.buttons };
  if (Array.isArray(body?.template_variables)) {
    for (const v of body.template_variables) {
      const pos = Number(v?.position);
      if (!Number.isInteger(pos) || pos < 0) continue;
      if (v?.componentType === "button") buttonVars[pos] = String(v.value ?? "");
      else if (pos >= 1) bodyVars[pos] = String(v.value ?? " ");
    }
  }

  let components: any[] = [];
  const indices = Object.keys(bodyVars).map(Number).sort((a, b) => a - b);
  if (indices.length) components.push({ type: "body", parameters: indices.map((i) => ({ type: "text", text: bodyVars[i] || " " })) });
  try {
    const template = await metaWhatsAppService.getTemplateByName(agent.user_id, templateName);
    if (template?.components) components = [...components, ...MetaWhatsAppService.buildButtonComponents(template.components, buttonVars)];
  } catch {
    // Template details need the business account ID; send without button parameters.
  }

  try {
    const sent = await metaWhatsAppService.sendTemplate(agent.user_id, phone, templateName, body?.language || "en_US", components, { agentId: agent.id });
    try {
      const conv = await whatsAppConversationService.getOrCreateConversation(agent.user_id, phone);
      await whatsAppConversationService.addMessage({
        conversationId: conv.id,
        userId: agent.user_id,
        direction: "outbound",
        senderType: "agent",
        messageType: "template",
        content: `[Template: ${templateName}]`,
        templateName,
        metaMessageId: sent.messageId,
        status: "sent",
        metadata: { agentId: agent.id, source: "elevenlabs" },
      });
    } catch (e) {
      console.warn("[Messaging] Failed to store WhatsApp in conversations:", e);
    }
    return { success: true, message: `WhatsApp message sent successfully to +${phone}` };
  } catch (e: any) {
    console.error(`[Messaging] ElevenLabs send_whatsapp failed: ${e.message}`);
    return { success: false, message: `Error sending WhatsApp message: ${e.message}` };
  }
}
