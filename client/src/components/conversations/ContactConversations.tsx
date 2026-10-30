/**
 * PLT-06: a person's conversations across channels (Contact page). Shows status and who is
 * handling each one (AI agent or staff), and opens the full thread in time order.
 * The shared inbox for all conversations is CHT-05.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, FileText, Loader2, Mail, MessageCircle, MessageSquare, Phone, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Handler = { type: "ai" | "staff"; id: string | null; name: string | null };
type ConversationItem = {
  id: string; channel: string; status: string; handledBy: "ai" | "human"; handler: Handler;
  contact: { name: string; address: string | null };
  lastMessageAt: string; lastMessagePreview: string | null; messageCount: number; unreadCount: number;
};
type Message = {
  id: string; direction: string; senderType: string; kind: string; body: string | null;
  attachments: Array<{ type: string; url?: string }>; transcript: unknown; deliveryStatus: string | null; occurredAt: string;
};
type ConversationDetail = ConversationItem & { messages: Message[]; hasOlderMessages: boolean };

const CHANNEL_LABEL: Record<string, string> = {
  call: "Call", web_chat: "Web chat", whatsapp: "WhatsApp", sms: "SMS", email: "Email", messenger: "Messenger", instagram: "Instagram",
};
const CHANNEL_ICON: Record<string, typeof Phone> = { call: Phone, web_chat: MessageSquare, whatsapp: MessageCircle, sms: MessageSquare, email: Mail };
export const STATUS_LABEL: Record<string, string> = {
  open: "Open", waiting_customer: "Waiting on customer", waiting_staff: "Waiting on staff", closed: "Closed",
};
const SENDER_LABEL: Record<string, string> = { contact: "Customer", ai: "AI", staff: "Staff", system: "System" };

function HandlerBadge({ c }: { c: ConversationItem }) {
  const ai = c.handledBy === "ai";
  return (
    <Badge variant={ai ? "secondary" : "default"} className="gap-1" data-testid={`handler-${c.id}`}>
      {ai ? <Bot className="h-3 w-3" /> : <User className="h-3 w-3" />}
      {ai ? `AI${c.handler.name ? ` · ${c.handler.name}` : ""}` : c.handler.name ?? "Staff"}
    </Badge>
  );
}

function transcriptText(t: unknown): string | null {
  if (t == null) return null;
  if (typeof t === "string") return t;
  if (Array.isArray(t)) {
    return t.map((turn: any) => `${turn.role ?? turn.speaker ?? ""}: ${turn.message ?? turn.text ?? turn.content ?? ""}`.trim()).join("\n");
  }
  return JSON.stringify(t, null, 2);
}

function ConversationDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { toast } = useToast();
  const key = `/api/conversations/${id}`;
  const { data, isLoading } = useQuery<{ data: ConversationDetail }>({ queryKey: [key] });
  const update = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("PATCH", key, body)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [key] });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/conversations?") });
    },
    onError: (e) => toast({ title: "Could not update", description: e instanceof Error ? e.message : "Error", variant: "destructive" }),
  });
  const c = data?.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{c ? `${CHANNEL_LABEL[c.channel] ?? c.channel} · ${c.contact.name}` : "Conversation"}</DialogTitle>
          <DialogDescription>All messages in this conversation, oldest first.</DialogDescription>
        </DialogHeader>
        {isLoading || !c ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <div className="space-y-4" data-testid="conversation-detail">
            <div className="flex flex-wrap items-center gap-2">
              <HandlerBadge c={c} />
              <Select value={c.status} onValueChange={(status) => update.mutate({ status })}>
                <SelectTrigger className="h-8 w-[190px]" data-testid="select-conversation-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={c.handledBy} onValueChange={(handledBy) => update.mutate({ handledBy })}>
                <SelectTrigger className="h-8 w-[150px]" data-testid="select-conversation-handler"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ai">AI handles</SelectItem>
                  <SelectItem value="human">Staff handles</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {c.hasOlderMessages && <p className="text-xs text-muted-foreground">Showing the latest {c.messages.length} messages.</p>}
            <ol className="space-y-3" data-testid="list-conversation-messages">
              {c.messages.map((m) => {
                const transcript = m.kind === "call" ? transcriptText(m.transcript) : null;
                const recording = m.attachments.find((a) => a.type === "recording")?.url;
                return (
                  <li key={m.id} className={`rounded-lg border border-border p-3 text-sm ${m.direction === "inbound" ? "bg-muted/40" : ""}`}>
                    <div className="mb-1 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                      <span>{SENDER_LABEL[m.senderType] ?? m.senderType}{m.deliveryStatus ? ` · ${m.deliveryStatus}` : ""}</span>
                      <span>{new Date(m.occurredAt).toLocaleString()}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{m.body}</p>
                    {recording && <audio controls preload="none" src={recording} className="mt-2 w-full" />}
                    {transcript && (
                      <details className="mt-2">
                        <summary className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground"><FileText className="h-3 w-3" />Transcript</summary>
                        <pre className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap text-xs">{transcript}</pre>
                      </details>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ContactConversations({ contactId }: { contactId: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isLoading } = useQuery<{ data: ConversationItem[] }>({
    queryKey: [`/api/conversations?status=all&contactId=${contactId}&limit=50`],
  });
  const items = data?.data ?? [];
  return (
    <Card className="p-4">
      <h3 className="mb-3 font-medium">Conversations</h3>
      {isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No conversations yet.</p>
      ) : (
        <ul className="divide-y divide-border" data-testid="list-contact-conversations">
          {items.map((c) => {
            const Icon = CHANNEL_ICON[c.channel] ?? MessageSquare;
            return (
              <li key={c.id} data-testid={`conversation-${c.id}`}>
                <Button variant="ghost" className="h-auto w-full justify-start gap-3 px-2 py-2 text-left" onClick={() => setOpenId(c.id)}>
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{CHANNEL_LABEL[c.channel] ?? c.channel}</span>
                      <Badge variant="outline" data-testid={`status-${c.id}`}>{STATUS_LABEL[c.status] ?? c.status}</Badge>
                      <HandlerBadge c={c} />
                      {c.unreadCount > 0 && <Badge>{c.unreadCount} new</Badge>}
                    </span>
                    <span className="block truncate text-xs font-normal text-muted-foreground">{c.lastMessagePreview}</span>
                  </span>
                  <span className="shrink-0 text-xs font-normal text-muted-foreground">{new Date(c.lastMessageAt).toLocaleDateString()}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {openId && <ConversationDialog id={openId} onClose={() => setOpenId(null)} />}
    </Card>
  );
}
