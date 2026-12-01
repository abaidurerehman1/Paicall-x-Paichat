/**
 * PLT-14 retention and export format; AGT-01 employee model and prompt; CMP-05 reply rules; INB-11 CRM sync rules.
 */
import { describe, expect, it } from "vitest";
import { exportToCsv, normalizeRetentionSettings, PrivacyInputError, retentionCutoff } from "@shared/privacy";
import {
  composePrompt, EmployeeInputError, instructionsFromPrompt, normalizeEmployee, phoneKnowledge, phoneToolFlags, chatTools, transferNumberMissing, wantsCallTransfer,
} from "@shared/ai-employees";
import { isAutoReply, normalizeReplySettings, parseClassification, planReply, quickIntent, ReplyInputError, DEFAULT_REPLY_SETTINGS } from "@shared/replies";
import {
  callActivity, CrmSyncInputError, DEFAULT_MAPPING, fromRemote, messagesNote, normalizeCrmSyncSettings, resolveConflict, toRemote, valuesHash,
} from "@shared/crm-sync";

describe("PLT-14 privacy", () => {
  it("retention: only the offered periods, or keep", () => {
    expect(normalizeRetentionSettings({ recordingsDays: 90, messagesDays: null })).toEqual({ recordingsDays: 90, transcriptsDays: null, messagesDays: null });
    expect(normalizeRetentionSettings({ transcriptsDays: "forever" }, { recordingsDays: 30, transcriptsDays: 365, messagesDays: 730 }).transcriptsDays).toBeNull();
    expect(() => normalizeRetentionSettings({ recordingsDays: 7 })).toThrow(PrivacyInputError);
    expect(() => normalizeRetentionSettings({ messagesDays: -1 })).toThrow(PrivacyInputError);
  });
  it("retention cutoff", () => {
    const now = new Date("2026-11-05T00:00:00Z");
    expect(retentionCutoff(30, now)!.toISOString()).toBe("2026-10-06T00:00:00.000Z");
    expect(retentionCutoff(null, now)).toBeNull();
  });
  it("CSV export: one row per record, quoted, and formulas neutralised", () => {
    const csv = exportToCsv({ contact: [{ id: "c1", created_at: "2026-11-01", display_name: "=HYPERLINK(\"x\")" }], messages: [{ id: "m1", occurred_at: "2026-11-02", body: "Hi, \"there\"\nbye" }] });
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("section,record_id,date,data");
    expect(lines[1].startsWith("contact,c1,2026-11-01,")).toBe(true);
    expect(csv).toContain('\\""there\\""'); // JSON's \" with the quote doubled for CSV
    expect(exportToCsv({ x: [{ id: "=1+1" }] })).toContain("x,'=1+1,");
  });
});

describe("AGT-01 AI employees", () => {
  const base = { name: "Sara", instructions: "Answer questions about our villas.", channels: { phone: { enabled: true }, web_chat: { enabled: true } } };
  it("one employee for phone and web chat", () => {
    const e = normalizeEmployee(base);
    expect(e.channels.phone).toMatchObject({ enabled: true, provider: "twilio_openai", voice: "alloy" });
    expect(e.channels.web_chat.enabled).toBe(true);
    expect(e.channels.whatsapp.enabled).toBe(false);
  });
  it("validation", () => {
    expect(() => normalizeEmployee({ ...base, name: " " })).toThrow(EmployeeInputError);
    expect(() => normalizeEmployee({ name: "X" })).toThrow(/instructions/);
    expect(() => normalizeEmployee({ ...base, languages: ["english"] })).toThrow(EmployeeInputError);
    expect(() => normalizeEmployee({ ...base, knowledgeIds: ["not-a-uuid"] })).toThrow(EmployeeInputError);
    expect(() => normalizeEmployee({ ...base, tools: ["transfer_call"] })).toThrow(/number to transfer/);
    expect(() => normalizeEmployee({ ...base, channels: { phone: { enabled: true, provider: "twilio" } } })).toThrow(/ElevenLabs voice/);
    expect(() => normalizeEmployee({ ...base, channels: { phone: { voice: "robot" } } })).toThrow(/Voice/);
    expect(normalizeEmployee({ ...base, channels: { phone: { transferNumber: "+971 50 123 4567" } } }).channels.phone.transferNumber).toBe("+971501234567");
  });
  it("migrated prompts are kept byte for byte; a profile comes before the instructions", () => {
    const plain = { name: "Sara", role: null, department: null, objectives: null, tone: null, languages: [] as string[], instructions: "Be brief." };
    expect(composePrompt(plain)).toBe("Be brief.");
    const full = { ...plain, role: "leasing consultant", department: "Sales", objectives: "Book viewings", tone: "warm", languages: ["en", "ar"] };
    const p = composePrompt(full);
    expect(p).toContain("You are Sara, a leasing consultant in the Sales team.");
    expect(p).toContain("Languages: English, Arabic.");
    expect(p.endsWith("## Instructions\nBe brief.")).toBe(true);
    expect(composePrompt({ ...full, role: "agent" })).toContain("an agent");
  });
  it("replies in the customer's language when the employee speaks it, otherwise in the first language", () => {
    const e = { name: "Sara", role: null, department: null, objectives: null, tone: null, instructions: "Be brief." };
    expect(composePrompt({ ...e, languages: ["ur"] })).toContain("Languages: Urdu. Always reply in Urdu, whatever language the customer writes in.");
    expect(composePrompt({ ...e, languages: ["ur", "en", "en-GB"] }))
      .toContain("Languages: Urdu, English. If the customer writes in one of these, reply in that language; otherwise reply in Urdu.");
    expect(composePrompt({ ...e, languages: ["ur"] })).toContain("Roman Urdu");
  });
  it("instructions edited on the old page come back without the profile", () => {
    const e = { name: "Sara", role: "consultant", department: null, objectives: null, tone: null, languages: [] as string[] };
    const prompt = composePrompt({ ...e, instructions: "Old" }).replace("Old", "New text\nline 2");
    expect(instructionsFromPrompt(prompt, e)).toBe("New text\nline 2");
    expect(instructionsFromPrompt("Just text", { ...e, role: null })).toBe("Just text");
  });
  it("a playbook rule that transfers: needs the number, and turns the transfer tool on", () => {
    const playbook = { objective: "Sell", escalations: [{ trigger: "asks_for_human", action: "transfer" }] };
    expect(() => normalizeEmployee({ ...base, playbook })).toThrow(/escalation rule transfers calls.*Transfer calls to/);
    // Phone off: no number needed.
    expect(() => normalizeEmployee({ ...base, playbook, channels: { phone: { enabled: false }, web_chat: { enabled: true } } })).not.toThrow();
    const e = normalizeEmployee({ ...base, playbook, channels: { ...base.channels, phone: { enabled: true, transferNumber: "+1 202 555 0123" } } });
    expect(wantsCallTransfer(e)).toBe(true);
    expect(phoneToolFlags(e.tools, e.channels.phone.transferNumber, wantsCallTransfer(e))).toMatchObject({ transferEnabled: true, transferPhoneNumber: "+12025550123" });
    expect(transferNumberMissing({ tools: [], playbook: e.playbook, channels: { phone: { ...e.channels.phone, transferNumber: null } } })).toMatch(/playbook escalation rule/);
    expect(transferNumberMissing({ tools: ["transfer_call"], playbook: e.playbook, channels: { phone: { ...e.channels.phone, transferNumber: null } } })).toMatch(/"Transfer calls" tool/);
  });
  it("tools and knowledge per channel", () => {
    expect(phoneToolFlags(["transfer_call"], null)).toMatchObject({ transferEnabled: false });
    expect(phoneToolFlags([], "+15551234567")).toMatchObject({ transferEnabled: false, transferPhoneNumber: null });
    expect(phoneToolFlags(["book_appointment", "transfer_call"], "+15551234567")).toEqual({ appointmentBookingEnabled: true, transferEnabled: true, transferPhoneNumber: "+15551234567" });
    expect(chatTools(["book_appointment", "transfer_call", "handover_to_human"])).toEqual(["book_appointment", "handover_to_human"]);
    const k = "11111111-2222-3333-4444-555555555555";
    expect(phoneKnowledge(["kb1", "chat:old"], [k], "twilio_openai")).toEqual(["kb1", `chat:${k}`]);
    expect(phoneKnowledge(["kb1"], [k], "twilio")).toEqual(["kb1", `chat:${k}`]); // ElevenLabs: through its knowledge tool (AGT-04)
  });
});

describe("CMP-05 replies", () => {
  it("out-of-office and auto-replies are recognised", () => {
    for (const t of [
      "Automatic reply: Your offer\n\nI am out of the office until Monday.",
      "I'm currently on annual leave and will be back on 12 November.",
      "Out of Office: back next week",
      "Abwesenheitsnotiz: Ich bin bis Freitag nicht im Büro",
      "Respuesta automática: fuera de la oficina",
    ]) expect(isAutoReply(t)).toBe(true);
    for (const t of ["Yes, I'm interested, call me tomorrow", "I was out of the office last week, can you resend the prices?", ""]) expect(isAutoReply(t)).toBe(false);
  });
  it("quick intents without AI", () => {
    expect(quickIntent("STOP")).toBe("unsubscribe");
    expect(quickIntent("Please remove me from your list")).toBe("unsubscribe");
    expect(quickIntent("Out of office until 3 Dec")).toBe("out_of_office");
    expect(quickIntent("Sounds great, what's the price?")).toBeNull();
  });
  it("AI answer parsing is defensive", () => {
    expect(parseClassification('```json\n{"intent":"interested","confidence":92,"summary":"Wants a viewing"}\n```')).toEqual({ intent: "interested", confidence: 92, summary: "Wants a viewing" });
    expect(parseClassification('{"intent":"buy now","confidence":"x"}')).toEqual({ intent: "other", confidence: 50, summary: "" });
    expect(parseClassification("not json").intent).toBe("other");
  });
  it("the policy: positive → lead + alert; out of office → the sequence goes on", () => {
    const s = DEFAULT_REPLY_SETTINGS;
    expect(planReply("interested", s)).toEqual([{ kind: "lead", stage: "hot", create: true }, { kind: "notify" }]);
    expect(planReply("out_of_office", s)).toEqual([{ kind: "keep_sequence" }]);
    expect(planReply("not_interested", s)).toEqual([{ kind: "lead", stage: "not_interested", create: false }]);
    expect(planReply("question", s)).toEqual([{ kind: "notify" }]);
    expect(planReply("unsubscribe", s)).toEqual([{ kind: "unsubscribe" }]);
    expect(planReply("question", { ...s, positiveIntents: ["interested", "question"] })[0]).toEqual({ kind: "lead", stage: "hot", create: true });
  });
  it("settings", () => {
    expect(normalizeReplySettings({ positiveStage: "Qualified Lead" }).positiveStage).toBe("qualified_lead");
    expect(normalizeReplySettings({ notNowStage: "" }).notNowStage).toBeNull();
    expect(() => normalizeReplySettings({ positiveIntents: ["unsubscribe"] })).toThrow(ReplyInputError);
    expect(() => normalizeReplySettings({ lookbackDays: 0 })).toThrow(ReplyInputError);
    expect(() => normalizeReplySettings({ positiveStage: "" })).toThrow(ReplyInputError);
  });
});

describe("INB-11 CRM sync", () => {
  const lead = { firstName: "Omar", lastName: "Saeed", email: "omar@example.com", phone: "+971501234567", company: null, stage: "hot",
    sourceLabel: "Website", language: null, country: null, product: null, customFields: { budget: 2000000 } };
  it("maps leads to CRM properties and back", () => {
    const mapping = [...DEFAULT_MAPPING, { local: "custom:budget" as const, remote: "budget", direction: "push" as const }, { local: "stage" as const, remote: "hs_lead_status", direction: "pull" as const }];
    expect(toRemote(lead, mapping)).toEqual({ firstname: "Omar", lastname: "Saeed", email: "omar@example.com", phone: "+971501234567", budget: "2000000" });
    const back = fromRemote({ firstname: "Omar ", email: "o@x.com", budget: "1", hs_lead_status: "OPEN", company: "" }, mapping);
    expect(back.fields).toEqual({ firstName: "Omar", email: "o@x.com", stage: "OPEN", company: null });
    expect(back.custom).toEqual({}); // push-only fields never come back
  });
  it("fingerprints ignore order, case and empty values", () => {
    expect(valuesHash({ a: "X", b: "y", c: "" })).toBe(valuesHash({ b: "Y", a: "x" }));
    expect(valuesHash({ a: "x" })).not.toBe(valuesHash({ a: "z" }));
  });
  it("conflicts", () => {
    const synced = new Date("2026-11-05T10:00:00Z"), early = new Date("2026-11-05T09:00:00Z");
    const t1 = new Date("2026-11-05T10:01:00Z"), t2 = new Date("2026-11-05T10:02:00Z");
    expect(resolveConflict("newest", early, t1, synced)).toBe("remote"); // only the CRM changed
    expect(resolveConflict("remote", t1, early, synced)).toBe("local"); // only we changed
    expect(resolveConflict("newest", t2, t1, synced)).toBe("local");
    expect(resolveConflict("newest", t1, t2, synced)).toBe("remote");
    expect(resolveConflict("local", t1, t2, synced)).toBe("local");
    expect(resolveConflict("remote", t2, t1, synced)).toBe("remote");
  });
  it("settings validation", () => {
    expect(() => normalizeCrmSyncSettings({ mapping: [{ local: "firstName", remote: "firstname" }] })).toThrow(/email or phone/);
    expect(() => normalizeCrmSyncSettings({ mapping: [{ local: "email", remote: "email" }, { local: "phone", remote: "email" }] })).toThrow(CrmSyncInputError);
    expect(() => normalizeCrmSyncSettings({ mapping: [{ local: "password", remote: "x" }] })).toThrow(CrmSyncInputError);
    expect(() => normalizeCrmSyncSettings({ conflictRule: "random" })).toThrow(CrmSyncInputError);
    expect(normalizeCrmSyncSettings({ mapping: [{ local: "email", remote: "Email" }] }).mapping).toEqual([{ local: "email", remote: "email", direction: "both" }]);
  });
  it("activities", () => {
    const a = callActivity({ direction: "outbound", status: "completed", outcome: "appointment_booked", summary: "Booked a viewing", durationSeconds: 125, agentName: "Sara", link: "https://app/x" });
    expect(a.title).toBe("Outbound AI call · appointment booked");
    expect(a.body).toBe("Summary: Booked a viewing\nOutcome: appointment booked\nStatus: completed\nDuration: 2m 05s\nAgent: Sara\nRecording and transcript: https://app/x");
    const n = messagesNote("whatsapp", "https://app/c", [{ direction: "inbound", senderType: "contact", body: "Hi\nthere", at: new Date("2026-11-05T10:00:00Z") }, { direction: "outbound", senderType: "ai", body: "Hello", at: new Date("2026-11-05T10:01:00Z") }]);
    expect(n).toBe("WhatsApp conversation (2 messages)\n[2026-11-05 10:00 UTC] Contact: Hi there\n[2026-11-05 10:01 UTC] AI: Hello\nOpen: https://app/c");
  });
});
