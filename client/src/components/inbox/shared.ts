/**
 * CHT-05: types and labels shared by the inbox panes (API: /api/conversations, PLT-06 + CHT-05).
 */
import { Globe, Home, Mail, MessageCircle, MessageSquare, Phone, type LucideIcon } from "lucide-react";

export type Person = { type: "user" | "team_member"; id: string; name: string };

export type ConversationItem = {
  id: string; channel: string; status: string; handledBy: "ai" | "human";
  handler: { type: "ai" | "staff"; id: string | null; name: string | null };
  contact: { globalContactId: string | null; name: string; address: string | null };
  agent: { type: string; id: string; name: string | null } | null;
  assignee: { type: string; id: string; name: string | null } | null;
  subject: string | null; lastMessageAt: string; lastMessagePreview: string | null; lastDirection: string | null;
  messageCount: number; unreadCount: number; snoozedUntil: string | null;
  /** CHT-04: the customer is waiting for a person since then. */
  handoverAt: string | null; handoverReason: string | null;
};

export const HANDOVER_REASON: Record<string, string> = {
  human_request: "Asked for a person", keyword: "Matched a handover keyword", negative_sentiment: "Sounds upset",
  low_confidence: "AI could not answer", staff: "Taken over by staff",
};

export type Message = {
  id: string; direction: "inbound" | "outbound" | "internal"; senderType: "contact" | "ai" | "staff" | "system"; senderId: string | null;
  kind: string; body: string | null; attachments: Array<{ type: string; url?: string }>; transcript: unknown;
  deliveryStatus: string | null; error: string | null; metadata: Record<string, any>; occurredAt: string;
};

export type ConversationDetail = ConversationItem & { messages: Message[]; hasOlderMessages: boolean };

export const CHANNELS: Record<string, { label: string; icon: LucideIcon; canReply: boolean }> = {
  whatsapp: { label: "WhatsApp", icon: MessageCircle, canReply: true },
  web_chat: { label: "Website chat", icon: Globe, canReply: true },
  sms: { label: "SMS", icon: MessageSquare, canReply: true },
  email: { label: "Email", icon: Mail, canReply: true },
  call: { label: "Call", icon: Phone, canReply: false },
  messenger: { label: "Messenger", icon: MessageCircle, canReply: false },
  instagram: { label: "Instagram", icon: MessageCircle, canReply: false },
  // HHO-03: Airbnb / Booking.com guests through the PMS (the reply goes back through the PMS).
  pms: { label: "Booking guest", icon: Home, canReply: true },
};

export const STATUS_LABEL: Record<string, string> = {
  open: "Open", waiting_staff: "Waiting on us", waiting_customer: "Waiting on customer", closed: "Closed",
};

export const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^\d+:\s*/, "") : "Something went wrong");

export function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString();
}

export function transcriptText(t: unknown): string | null {
  if (t == null) return null;
  if (typeof t === "string") return t;
  if (Array.isArray(t)) return t.map((x: any) => `${x.role ?? x.speaker ?? ""}: ${x.message ?? x.text ?? x.content ?? ""}`.trim()).join("\n");
  return JSON.stringify(t, null, 2);
}
