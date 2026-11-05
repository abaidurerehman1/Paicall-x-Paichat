/**
 * INB-09: follow-ups for leads that go quiet, as ready-made automations (PLT-09).
 *
 * A sequence = trigger "lead created" (from the chosen source type, or any) → wait → nudge → wait → nudge … →
 * closing-the-loop message → the lead is closed with lost reason "no_response". It runs on the automation engine, so:
 *   - it stops the moment the person replies, books or opts out (the engine's exit rules: replied / booked /
 *     unsubscribed), and nothing more is sent after that;
 *   - messages respect consent, opt-outs and the automation's sending hours;
 *   - every step is visible in the automation's runs, and the owner can edit it like any automation.
 */
import { createAutomation, activateAutomation, listAutomations, AutomationError } from "../automations/service";
import { InboundError } from "./sources";

export const FOLLOWUP_CHANNELS = ["whatsapp", "sms", "email"] as const;
export type FollowupChannel = (typeof FOLLOWUP_CHANNELS)[number];

export interface FollowupStep { afterMinutes: number; text: string; subject?: string; templateName?: string }

/** Default nudges: +1 h, +1 day, +3 days, then close the loop at +7 days. */
export const DEFAULT_STEPS: FollowupStep[] = [
  { afterMinutes: 60, subject: "Following up on your enquiry", text: "Hi {{contact.firstName}}, just checking you saw our reply. Any questions I can help with?" },
  { afterMinutes: 1440, subject: "Still interested?", text: "Hi {{contact.firstName}}, are you still looking? Happy to send options or book a quick call." },
  { afterMinutes: 4320, subject: "Can we help?", text: "Hi {{contact.firstName}}, I don't want you to miss out. Reply here and we'll take it from there." },
  { afterMinutes: 10080, subject: "Closing your enquiry", text: "Hi {{contact.firstName}}, we haven't heard back, so we'll close your enquiry for now. Just reply any time if you'd like to pick it up again." },
];

const MARK = "[INB-09]";

function units(minutes: number): { amount: number; unit: "minutes" | "hours" | "days" } {
  if (minutes % 1440 === 0) return { amount: minutes / 1440, unit: "days" };
  if (minutes % 60 === 0) return { amount: minutes / 60, unit: "hours" };
  return { amount: minutes, unit: "minutes" };
}

/** The automation graph: trigger → (wait → message) × n → close the lead. */
export function followupGraph(channel: FollowupChannel, steps: FollowupStep[], opts: { fromPhoneNumberId?: string | null; language?: string }) {
  const nodes: any[] = [{ id: "trigger", type: "trigger", position: { x: 250, y: 40 }, data: {} }];
  const edges: any[] = [];
  let prev = "trigger";
  let y = 40;
  const link = (id: string) => { edges.push({ id: `e-${prev}-${id}`, source: prev, target: id }); prev = id; };
  let elapsed = 0;
  steps.forEach((s, i) => {
    const wait = units(Math.max(1, s.afterMinutes - elapsed));
    elapsed = s.afterMinutes;
    y += 110;
    nodes.push({ id: `wait${i + 1}`, type: "wait", position: { x: 250, y }, data: { label: `Wait ${wait.amount} ${wait.unit}`, config: wait } });
    link(`wait${i + 1}`);
    y += 110;
    const last = i === steps.length - 1;
    const label = last ? "Closing the loop" : `Follow-up ${i + 1}`;
    const config = channel === "email"
      ? { subject: s.subject || "Following up", body: s.text, category: "marketing" }
      : channel === "sms"
        ? { fromPhoneNumberId: opts.fromPhoneNumberId ?? "", body: s.text, category: "marketing" }
        : { templateName: s.templateName ?? "", language: opts.language ?? "en_US", category: "marketing" };
    nodes.push({ id: `send${i + 1}`, type: `send_${channel}`, position: { x: 250, y }, data: { label, config } });
    link(`send${i + 1}`);
  });
  y += 110;
  nodes.push({ id: "close", type: "update_lead", position: { x: 250, y }, data: { label: "Close: no response", config: { stage: "no_answer", lostReason: "no_response" } } });
  link("close");
  return { nodes, edges };
}

/** Creates (and switches on) a follow-up sequence. */
export async function createFollowups(userId: string, raw: any) {
  const channel = raw?.channel as FollowupChannel;
  if (!(FOLLOWUP_CHANNELS as readonly string[]).includes(channel)) throw new InboundError(400, `Channel: ${FOLLOWUP_CHANNELS.join(", ")}`);
  const source = typeof raw?.source === "string" && /^(api|webhook|website_form|chat|campaign|incoming)$/.test(raw.source) ? raw.source : null;
  const steps: FollowupStep[] = Array.isArray(raw?.steps) && raw.steps.length ? raw.steps : DEFAULT_STEPS;
  if (steps.length < 1 || steps.length > 8) throw new InboundError(400, "1 to 8 messages");
  let last = 0;
  for (const [i, s] of steps.entries()) {
    const m = Number(s?.afterMinutes);
    if (!Number.isInteger(m) || m <= last || m > 60 * 24 * 60) throw new InboundError(400, `Message ${i + 1}: a time after the previous one (minutes, up to 60 days)`);
    last = m;
    if (channel === "whatsapp" && !String(s.templateName ?? "").trim()) throw new InboundError(400, `Message ${i + 1}: WhatsApp needs an approved template name (first contact after 24 h)`);
    if (channel !== "whatsapp" && !String(s.text ?? "").trim()) throw new InboundError(400, `Message ${i + 1}: write the text`);
  }
  if (channel === "sms" && !raw?.fromPhoneNumberId) throw new InboundError(400, "Choose the SMS number");
  const label = { whatsapp: "WhatsApp", sms: "SMS", email: "Email" }[channel];
  const created = await createAutomation(userId, {
    name: `No-response follow-up (${label}${source ? `, ${source.replace("_", " ")} leads` : ""})`,
    description: `${MARK} Nudges a new lead that doesn't reply, then closes it with lost reason "no_response". Stops on reply, booking or opt-out.`,
    trigger: { type: "lead_created", config: source ? { source } : {} },
    graph: followupGraph(channel, steps.map((s) => ({ ...s, afterMinutes: Number(s.afterMinutes) })), { fromPhoneNumberId: raw?.fromPhoneNumberId ?? null, language: raw?.language }),
    settings: { exitOn: ["replied", "unsubscribed", "booked"], reenroll: "never" },
  });
  if (raw?.activate === false) return created;
  try {
    return await activateAutomation(userId, created.id);
  } catch (e) {
    // Kept as a draft to fix in Automations; the reason is shown.
    if (e instanceof AutomationError) throw new InboundError(400, `Saved as a draft but not switched on: ${e.message}`);
    throw e;
  }
}

/** The follow-up sequences made here (still editable in Automations). */
export async function listFollowups(userId: string) {
  return (await listAutomations(userId)).filter((a: any) => String(a.description ?? "").startsWith(MARK));
}
