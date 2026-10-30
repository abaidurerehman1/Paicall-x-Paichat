/**
 * /app/conversations (Messaging plugin): WhatsApp inbox. Messages agents send during calls
 * land here too, and customer replies arrive through Meta's webhook.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Bot, Check, Clock, Loader2, MessageCircle, Plus, Search, Send, User, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type Conversation = {
  id: string;
  contactPhone: string;
  contactName: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unreadCount: number;
  canReplyFreely: boolean;
};
type Message = {
  id: string;
  direction: "inbound" | "outbound";
  senderType: "agent" | "user" | "contact" | "system";
  messageType: string;
  content: string | null;
  templateName: string | null;
  status: string;
  error: string | null;
  createdAt: string;
};
type Template = { name: string; language: string; status: string; components: any[] };

const LIST_KEY = "/api/messaging/conversations";
const POLL_MS = 10_000;

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}

function when(v: string | null) {
  if (!v) return "";
  const d = new Date(v);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString();
}

/** WhatsApp-style double tick, drawn from two checks (the icon set has no double-check icon). */
function DoubleCheck({ className, label }: { className?: string; label: string }) {
  return (
    <span className={cn("relative inline-flex h-3.5 w-4", className)} role="img" aria-label={label}>
      <Check className="absolute left-0 h-3.5 w-3.5" />
      <Check className="absolute left-1 h-3.5 w-3.5" />
    </span>
  );
}

function StatusIcon({ status }: { status: string }) {
  if (status === "read") return <DoubleCheck className="text-sky-400" label="Read" />;
  if (status === "delivered") return <DoubleCheck label="Delivered" />;
  if (status === "sent") return <Check className="h-3.5 w-3.5" aria-label="Sent" />;
  if (status === "failed") return <XCircle className="h-3.5 w-3.5 text-destructive" aria-label="Failed" />;
  return <Clock className="h-3.5 w-3.5" aria-label="Pending" />;
}

function useApprovedTemplates(enabled: boolean) {
  const { data } = useQuery<{ data: Template[] }>({ queryKey: ["/api/messaging/meta-whatsapp/templates"], enabled });
  return data?.data ?? [];
}

export function ConversationsInbox() {
  const { toast } = useToast();
  const { data: status, isLoading: statusLoading } = useQuery<{ data: { whatsapp: { connected: boolean } } }>({ queryKey: ["/api/messaging/status"] });
  const connected = Boolean(status?.data?.whatsapp?.connected);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newChatOpen, setNewChatOpen] = useState(false);

  const listKey = search.trim() ? `${LIST_KEY}?search=${encodeURIComponent(search.trim())}` : LIST_KEY;
  const { data: listRes, isLoading } = useQuery<{ data: Conversation[] }>({ queryKey: [listKey], refetchInterval: POLL_MS });
  const conversations = listRes?.data ?? [];
  const selected = conversations.find((c) => c.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId && conversations.length) setSelectedId(conversations[0].id);
  }, [conversations, selectedId]);

  return (
    <div className="space-y-6">
      <PageHeader title="Conversations" description="WhatsApp chats with your customers, including messages your agents send during calls." icon={MessageCircle} />

      {!statusLoading && !connected && (
        <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm" data-testid="text-whatsapp-not-connected">
          WhatsApp is not connected yet.{" "}
          <Link href="/app/settings?tab=messaging" className="font-medium text-primary underline-offset-4 hover:underline">Connect it in Settings → Messaging</Link>.
        </div>
      )}

      <div className="grid h-[calc(100vh-16rem)] min-h-[420px] grid-cols-1 overflow-hidden rounded-xl border border-border bg-card md:grid-cols-[320px_1fr]">
        <aside className={cn("flex min-h-0 flex-col border-border md:border-r", selected && "hidden md:flex")}>
          <div className="flex gap-2 border-b border-border p-3">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or number" className="pl-8" data-testid="input-conversation-search" />
            </div>
            <Button size="icon" variant="outline" onClick={() => setNewChatOpen(true)} disabled={!connected} aria-label="New chat" data-testid="button-new-chat">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {isLoading ? (
              <div className="p-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : conversations.length === 0 ? (
              <div className="p-4 text-sm text-muted-foreground">No conversations yet.</div>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={cn("flex w-full items-start gap-3 border-b border-border px-3 py-3 text-left hover:bg-muted/50", c.id === selectedId && "bg-muted")}
                  data-testid={`row-conversation-${c.contactPhone}`}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
                    {(c.contactName || c.contactPhone).slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-medium">{c.contactName || `+${c.contactPhone}`}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{when(c.lastMessageAt)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-muted-foreground">{c.lastMessagePreview}</span>
                      {c.unreadCount > 0 && <Badge className="h-5 min-w-5 justify-center px-1.5">{c.unreadCount}</Badge>}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className={cn("flex min-h-0 flex-col", !selected && "hidden md:flex")}>
          {selected ? (
            <Thread key={selected.id} conversation={selected} connected={connected} onBack={() => setSelectedId(null)} />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState icon={MessageCircle} title="Select a conversation" description="Or start a new chat with an approved template." />
            </div>
          )}
        </section>
      </div>

      {newChatOpen && (
        <NewChatDialog
          onClose={() => setNewChatOpen(false)}
          onCreated={(conv) => {
            queryClient.invalidateQueries({ queryKey: [LIST_KEY] });
            setSelectedId(conv.id);
            setNewChatOpen(false);
            toast({ title: "Message sent" });
          }}
        />
      )}
    </div>
  );
}

function Thread({ conversation, connected, onBack }: { conversation: Conversation; connected: boolean; onBack: () => void }) {
  const { toast } = useToast();
  const key = `${LIST_KEY}/${conversation.id}/messages`;
  const { data, isLoading } = useQuery<{ data: { conversation: Conversation; messages: Message[] } }>({ queryKey: [key], refetchInterval: POLL_MS });
  const messages = data?.data?.messages ?? [];
  const canReply = data?.data?.conversation?.canReplyFreely ?? conversation.canReplyFreely;
  const [text, setText] = useState("");
  const [templateName, setTemplateName] = useState("");
  const templates = useApprovedTemplates(connected && !canReply);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  useEffect(() => {
    if (conversation.unreadCount > 0) {
      apiRequest("POST", `${LIST_KEY}/${conversation.id}/read`).then(() => queryClient.invalidateQueries({ queryKey: [LIST_KEY] }), () => {});
    }
  }, [conversation.id, conversation.unreadCount]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [key] });
    queryClient.invalidateQueries({ queryKey: [LIST_KEY] });
  };

  const sendText = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${LIST_KEY}/${conversation.id}/messages`, { text })).json(),
    onSuccess: () => {
      setText("");
      refresh();
    },
    onError: (e) => toast({ title: "Not sent", description: errorMessage(e), variant: "destructive" }),
  });

  const sendTemplate = useMutation({
    mutationFn: async () => {
      const t = templates.find((x) => x.name === templateName);
      return (await apiRequest("POST", LIST_KEY, { phone: conversation.contactPhone, templateName, language: t?.language })).json();
    },
    onSuccess: () => {
      setTemplateName("");
      refresh();
    },
    onError: (e) => toast({ title: "Not sent", description: errorMessage(e), variant: "destructive" }),
  });

  return (
    <>
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <Button variant="ghost" size="sm" className="md:hidden" onClick={onBack}>Back</Button>
        <div className="min-w-0">
          <div className="truncate font-medium">{conversation.contactName || `+${conversation.contactPhone}`}</div>
          <div className="text-xs text-muted-foreground">+{conversation.contactPhone}</div>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4" data-testid="list-messages">
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          messages.map((m) => {
            const out = m.direction === "outbound";
            return (
              <div key={m.id} className={cn("flex", out ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[80%] rounded-2xl px-3 py-2 text-sm", out ? "bg-primary text-primary-foreground" : "bg-muted")}>
                  {out && (
                    <div className="mb-0.5 flex items-center gap-1 text-[11px] opacity-80">
                      {m.senderType === "agent" ? <Bot className="h-3 w-3" /> : <User className="h-3 w-3" />}
                      {m.senderType === "agent" ? "AI agent" : "You"}
                      {m.templateName && <span>· template {m.templateName}</span>}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words">{m.content}</div>
                  <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-[11px]", out ? "opacity-80" : "text-muted-foreground")}>
                    {when(m.createdAt)}
                    {out && <StatusIcon status={m.status} />}
                  </div>
                  {m.status === "failed" && m.error && <div className="mt-1 text-[11px] text-red-200">{m.error}</div>}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      <footer className="border-t border-border p-3">
        {!connected ? (
          <p className="text-sm text-muted-foreground">Connect WhatsApp to reply.</p>
        ) : canReply ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) sendText.mutate();
            }}
          >
            <Textarea
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (text.trim()) sendText.mutate();
                }
              }}
              placeholder="Type a reply"
              className="min-h-10 resize-none"
              data-testid="input-reply"
            />
            <Button type="submit" disabled={!text.trim() || sendText.isPending} data-testid="button-send-reply">
              {sendText.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </form>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              More than 24 hours since the customer's last message, so WhatsApp only allows an approved template.
            </p>
            <div className="flex gap-2">
              <Select value={templateName} onValueChange={setTemplateName}>
                <SelectTrigger data-testid="select-thread-template"><SelectValue placeholder="Choose an approved template" /></SelectTrigger>
                <SelectContent>
                  {templates.map((t) => (
                    <SelectItem key={`${t.name}-${t.language}`} value={t.name}>{t.name} ({t.language})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button onClick={() => sendTemplate.mutate()} disabled={!templateName || sendTemplate.isPending}>
                {sendTemplate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        )}
      </footer>
    </>
  );
}

function NewChatDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Conversation) => void }) {
  const { toast } = useToast();
  const templates = useApprovedTemplates(true);
  const [phone, setPhone] = useState("");
  const [contactName, setContactName] = useState("");
  const [templateName, setTemplateName] = useState("");
  const template = useMemo(() => templates.find((t) => t.name === templateName), [templates, templateName]);
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", LIST_KEY, { phone, contactName, templateName, language: template?.language })).json(),
    onSuccess: (res: { data: Conversation }) => onCreated(res.data),
    onError: (e) => toast({ title: "Not sent", description: errorMessage(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New WhatsApp chat</DialogTitle>
          <DialogDescription>WhatsApp requires an approved template to start a conversation.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="nc-phone">Phone number (with country code)</Label>
            <Input id="nc-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 300 1234567" data-testid="input-new-chat-phone" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nc-name">Name <span className="text-muted-foreground">(optional)</span></Label>
            <Input id="nc-name" value={contactName} onChange={(e) => setContactName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Template</Label>
            <Select value={templateName} onValueChange={setTemplateName}>
              <SelectTrigger data-testid="select-new-chat-template"><SelectValue placeholder="Choose an approved template" /></SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={`${t.name}-${t.language}`} value={t.name}>{t.name} ({t.language})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => create.mutate()} disabled={!phone || !templateName || create.isPending}>
            {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
