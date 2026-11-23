import { beforeEach, describe, expect, it, vi } from "vitest";

// (a) The AI reads what the person wrote: no email subject line, no phone-app footer, no quoted history.
// (b) Customers never get the internal "…your uploaded documents" wording; repeated misses still hand over.
const h = vi.hoisted(() => ({
  stored: [] as Array<{ direction: string; sender_type: string; body: string; subject?: string | null }>,
  reply: "",
  sent: [] as Array<{ text: string; kind: string; meta: any }>,
  chatInput: null as any,
  handover: { enabled: true, onLowConfidence: true, lowConfidenceAfter: 2, message: "A team member will reply here shortly." },
  handedOver: [] as any[],
}));

vi.mock("../db", () => ({
  db: {},
  pool: {
    query: vi.fn(async (text: string) => {
      if (text.includes("FROM conversations WHERE id")) return { rows: [{ id: "conv-1", user_id: "u1", handled_by: "ai", global_contact_id: null }] };
      if (text.includes("FROM conversation_messages")) return { rows: h.stored.map((r) => ({ ...r, subject: r.subject ?? null })) };
      return { rows: [] };
    }),
  },
}));
vi.mock("../modules/chat/chat-engine", () => ({ runChat: vi.fn(async (input: any) => { h.chatInput = input; return { response: h.reply, sources: [{ file_name: "Atlas AI Assistant details", score: 0.9 }] }; }) }));
vi.mock("../handover/detect", () => ({ detectHandover: vi.fn(() => null) }));
vi.mock("../handover/service", () => ({
  getHandoverSettings: vi.fn(async () => h.handover),
  isAiPaused: vi.fn(() => false),
  startHandover: vi.fn(async (x: any) => { h.handedOver.push(x); }),
}));
vi.mock("../inbound/qualification", () => ({ qualificationPrompt: vi.fn(async () => null) }));
vi.mock("../usage/context", () => ({ withUsageUser: (_u: string, fn: () => Promise<unknown>) => fn() }));

import { answerNow } from "../conversations-ai/answer";
import { CUSTOMER_NO_ANSWER_REPLY, NO_CONTEXT_REPLY, forCustomer, noAnswerStreak } from "../modules/chat/chat-text";
import { stripQuoted, withoutSubject } from "@shared/mail";

const input = (channel: "email" | "messenger") => ({
  userId: "u1", conversationId: "conv-1", chatbotId: "bot-1", channel, style: "",
  send: vi.fn(async (text: string, kind: "ai" | "system", meta: any) => { h.sent.push({ text, kind, meta }); }),
});

describe("(a) what the AI reads from an email", () => {
  it("drops a phone app's footer and Outlook's separator line", () => {
    expect(stripQuoted("Hi\n\nGet Outlook for Android<https://aka.ms/AAb9ysg>\n________________________________\nFrom: Atlas AI\nSent: Monday")).toBe("Hi");
    expect(stripQuoted("Thanks, Tuesday works.\n\nSent from my iPhone")).toBe("Thanks, Tuesday works.");
    expect(stripQuoted("See below\n________________________________\nFrom: someone")).toBe("See below");
    expect(stripQuoted("Price is 2,500 AED\nSent from my desk at the office")).toBe("Price is 2,500 AED\nSent from my desk at the office");
  });

  it("drops the subject line the conversation stores with each email", () => {
    expect(withoutSubject("Re: test atlas\n\nHi", "Re: test atlas")).toBe("Hi");
    expect(withoutSubject("Hi there", null)).toBe("Hi there");
    expect(withoutSubject("Re: test atlas", "Re: test atlas")).toBe("Re: test atlas"); // nothing else: keep it
  });

  it("the chatbot gets the email without its subject", async () => {
    h.stored = [{ direction: "inbound", sender_type: "contact", body: "Re: test atlas\n\nHi", subject: "Re: test atlas" }];
    h.reply = "Hello! How can I help you today?"; h.sent = [];
    await answerNow(input("email"));
    expect(h.chatInput.messages).toEqual([{ role: "user", content: "Hi" }]);
    expect(h.sent[0]).toMatchObject({ text: "Hello! How can I help you today?", kind: "ai" });
    expect(h.sent[0].meta.sources).toEqual(["Atlas AI Assistant details"]);
  });
});

describe("formatting on plain-text channels", () => {
  it("Messenger gets the answer without Markdown markers", async () => {
    h.stored = [{ direction: "inbound", sender_type: "contact", body: "What do you offer?" }];
    h.reply = "We offer:\n1. **Short Stays** in *Dubai*\n2. **Property Management**";
    h.sent = [];
    await answerNow(input("messenger"));
    expect(h.sent[0].text).toBe("We offer:\n1. Short Stays in Dubai\n2. Property Management");
  });
});

describe("(b) when the AI has no answer", () => {
  beforeEach(() => { h.sent = []; h.handedOver = []; });

  it("the customer gets the friendly line, without a knowledge source", async () => {
    h.stored = [{ direction: "inbound", sender_type: "contact", body: "Do you rent boats?" }];
    h.reply = NO_CONTEXT_REPLY;
    await answerNow(input("messenger"));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toBe(CUSTOMER_NO_ANSWER_REPLY);
    expect(h.sent[0].text).not.toMatch(/uploaded documents/);
    expect(h.sent[0].meta.sources).toBeUndefined();
  });

  it("repeated misses (either wording) still hand over to a person", async () => {
    h.stored = [
      { direction: "inbound", sender_type: "contact", body: "Do you rent boats?" },
      { direction: "outbound", sender_type: "ai", body: CUSTOMER_NO_ANSWER_REPLY },
      { direction: "inbound", sender_type: "contact", body: "And jet skis?" },
    ];
    h.reply = NO_CONTEXT_REPLY;
    await answerNow(input("messenger"));
    expect(h.handedOver).toEqual([expect.objectContaining({ reason: "low_confidence" })]);
    expect(h.sent).toEqual([expect.objectContaining({ text: h.handover.message, kind: "system" })]);
  });

  it("counts misses in a row, either wording, and lets real answers through unchanged", () => {
    const rows = (bodies: string[]) => bodies.map((body, k) => ({ direction: k % 2 ? "outbound" : "inbound", body }));
    expect(noAnswerStreak(rows(["q1", NO_CONTEXT_REPLY, "q2", CUSTOMER_NO_ANSWER_REPLY, "q3"]))).toBe(2);
    expect(noAnswerStreak(rows(["q1", NO_CONTEXT_REPLY, "q2", "We open at 9.", "q3"]))).toBe(0);
    expect(forCustomer(NO_CONTEXT_REPLY)).toBe(CUSTOMER_NO_ANSWER_REPLY);
    expect(forCustomer("We open at 9.")).toBe("We open at 9.");
  });
});
