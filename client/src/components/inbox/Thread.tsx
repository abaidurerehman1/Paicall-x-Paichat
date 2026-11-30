/**
 * CHT-05: middle pane — the conversation, its controls (status, handling, assignee, snooze, close)
 * and the composer (reply on the customer's channel, or an internal note with @mentions).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, Bot, CheckCheck, Clock, FileText, Loader2, PanelRight, Send, Sparkles, StickyNote, User, Wrench, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { CHANNELS, HANDOVER_REASON, STATUS_LABEL, errText, transcriptText, type ConversationDetail, type Message, type Person } from "./shared";

const invalidateInbox = (id?: string) => queryClient.invalidateQueries({
  predicate: (q) => { const k = String(q.queryKey[0]); return k.startsWith("/api/conversations?") || k === "/api/conversations/counts" || (!!id && k.startsWith(`/api/conversations/${id}`)); },
});

function snoozeOptions() {
  const now = new Date();
  const tomorrow9 = new Date(now); tomorrow9.setDate(now.getDate() + 1); tomorrow9.setHours(9, 0, 0, 0);
  const nextWeek = new Date(tomorrow9); nextWeek.setDate(tomorrow9.getDate() + ((8 - tomorrow9.getDay()) % 7 || 7) - 1);
  return [
    { label: "1 hour", at: new Date(now.getTime() + 3600_000) },
    { label: "3 hours", at: new Date(now.getTime() + 3 * 3600_000) },
    { label: "Tomorrow 9:00", at: tomorrow9 },
    { label: "Next Monday 9:00", at: nextWeek },
  ];
}

/** CHT-01: received media is private; fetch it with the login token and show it inline. */
function AuthedMedia({ a }: { a: { type: string; url?: string; name?: string; mimeType?: string } }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!a.url?.startsWith("/api/")) return;
    let url: string | null = null;
    apiRequest("GET", a.url).then((r) => r.blob()).then((b) => { url = URL.createObjectURL(b); setSrc(url); }).catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [a.url]);
  if (!src) return <span className="text-xs opacity-70">Loading {a.type}…</span>;
  if (a.type === "image" || a.type === "sticker") return <img src={src} alt={a.name ?? "image"} className="mt-1 max-h-64 rounded-md" />;
  if (a.type === "audio") return <audio controls src={src} className="mt-1 w-full max-w-xs" />;
  if (a.type === "video") return <video controls src={src} className="mt-1 max-h-64 rounded-md" />;
  return <a href={src} download={a.name ?? "file"} className="mt-1 inline-block text-xs underline">Download {a.name ?? "file"}</a>;
}

/** INB-12: an email attachment — private, fetched with the login token when clicked. */
function AuthedDownload({ a }: { a: { url?: string; name?: string } }) {
  const { toast } = useToast();
  const download = async () => {
    try {
      const blob = await (await apiRequest("GET", a.url!)).blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = a.name ?? "attachment";
      link.click();
      URL.revokeObjectURL(href);
    } catch (e) {
      toast({ title: "Download failed", description: errText(e), variant: "destructive" });
    }
  };
  return <button type="button" onClick={download} className="mt-1 mr-2 inline-flex items-center gap-1 text-xs underline" data-testid="email-attachment"><FileText className="h-3 w-3" />{a.name ?? "attachment"}</button>;
}

/** INB-12 approval mode: the AI's email reply waits here — send it as is, edit it, or discard it. */
function DraftCard({ m, conversationId }: { m: Message; conversationId: string }) {
  const { toast } = useToast();
  const status = String(m.metadata?.status ?? "");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.body ?? "");
  const act = useMutation({
    mutationFn: async (kind: "send" | "discard") => kind === "send"
      ? (await apiRequest("POST", `/api/conversations/${conversationId}/drafts/${m.id}/send`, editing ? { text } : {})).json()
      : (await apiRequest("DELETE", `/api/conversations/${conversationId}/drafts/${m.id}`)).json(),
    onSuccess: (_r, kind) => { invalidateInbox(conversationId); toast({ title: kind === "send" ? "Email sent" : "Draft discarded" }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  if (status !== "pending") {
    return <div className="flex justify-center"><span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">AI draft {status === "sent" ? "sent" : status === "discarded" ? "discarded" : "replaced by a newer one"}</span></div>;
  }
  return (
    <div className="rounded-md border border-primary/40 bg-primary/5 p-3 text-sm" data-testid="email-draft">
      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-primary"><Sparkles className="h-3 w-3" />AI draft — review and send</div>
      {editing
        ? <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} data-testid="input-draft" />
        : <p className="whitespace-pre-wrap">{m.body}</p>}
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => act.mutate("discard")} disabled={act.isPending} data-testid="button-discard-draft">Discard</Button>
        {!editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)} data-testid="button-edit-draft">Edit</Button>}
        <Button size="sm" onClick={() => act.mutate("send")} disabled={act.isPending || !text.trim()} data-testid="button-send-draft"><Send className="h-3 w-3 mr-1" />Send</Button>
      </div>
    </div>
  );
}

function MessageBubble({ m, conversationId }: { m: Message; conversationId: string }) {
  const time = new Date(m.occurredAt).toLocaleString();
  if (m.kind === "draft") return <DraftCard m={m} conversationId={conversationId} />;
  // CHT-06: an action the AI took (or asked approval for) in this conversation.
  if (m.kind === "tool") {
    const status = String(m.metadata?.status ?? "");
    return (
      <div className="flex justify-center" data-testid="tool-call">
        <span className={`inline-flex items-center gap-1 rounded-md border px-3 py-1 text-xs ${status === "done" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" : status === "pending_approval" ? "border-amber-500/40 text-amber-700 dark:text-amber-400" : "border-destructive/40 text-destructive"}`}>
          <Wrench className="h-3 w-3" />AI action: {m.body} · {new Date(m.occurredAt).toLocaleTimeString()}
        </span>
      </div>
    );
  }
  if (m.direction === "internal") {
    return (
      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm" data-testid="note">
        <div className="mb-1 flex items-center justify-between gap-2 text-xs text-amber-600 dark:text-amber-400">
          <span className="inline-flex items-center gap-1"><StickyNote className="h-3 w-3" />Note · {m.metadata?.senderName ?? "Staff"}</span><span>{time}</span>
        </div>
        <p className="whitespace-pre-wrap">{m.body}</p>
      </div>
    );
  }
  if (m.senderType === "system" && m.kind !== "call") {
    return (
      <div className="flex justify-center" data-testid="system-note">
        <span className="rounded-full bg-muted px-3 py-1 text-center text-xs text-muted-foreground">{m.body} · {new Date(m.occurredAt).toLocaleTimeString()}</span>
      </div>
    );
  }
  const inbound = m.direction === "inbound";
  const who = inbound ? null : m.senderType === "ai" ? "AI" : m.senderType === "staff" ? (m.metadata?.senderName ?? "Staff") : "System";
  const transcript = m.kind === "call" ? transcriptText(m.transcript) : null;
  const recording = m.attachments?.find((a) => a.type === "recording")?.url;
  return (
    <div className={`flex ${inbound ? "justify-start" : "justify-end"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${inbound ? "rounded-bl-sm bg-muted" : m.senderType === "ai" ? "rounded-br-sm bg-primary/15" : "rounded-br-sm bg-primary text-primary-foreground"}`} data-testid={`msg-${m.direction}`}>
        {who && <div className="mb-0.5 inline-flex items-center gap-1 text-[11px] opacity-80">{m.senderType === "ai" ? <Bot className="h-3 w-3" /> : <User className="h-3 w-3" />}{who}</div>}
        <p className="whitespace-pre-wrap break-words">{m.body}</p>
        {inbound && (m.metadata?.campaignReply || m.metadata?.autoReply) && (
          <div className="mt-1 text-[11px] opacity-80" data-testid="campaign-reply-tag">
            {m.metadata?.campaignReply ? `Reply to ${m.metadata.campaignReply.campaign}${m.metadata.campaignReply.intent ? ` · ${String(m.metadata.campaignReply.intent).replace(/_/g, " ")}` : ""}` : "Automatic reply"}
            {m.metadata?.autoReply ? " · the sequence continues" : ""}
          </div>
        )}
        {m.kind === "call" && m.metadata?.outcomeLabel && (
          <div className="mt-1 text-[11px] font-medium opacity-90" data-testid="call-outcome">Outcome: {m.metadata.outcomeLabel}</div>
        )}
        {(!inbound || m.kind === "call") && Array.isArray(m.metadata?.sources) && m.metadata.sources.length > 0 && (
          <div className="mt-1 inline-flex flex-wrap items-center gap-1 text-[11px] opacity-80" data-testid="answer-sources">
            <BookOpen className="h-3 w-3" />Source: {m.metadata.sources.join(", ")}
          </div>
        )}
        {recording && <audio controls preload="none" src={recording} className="mt-2 w-full max-w-xs" />}
        {m.attachments?.filter((x) => x.url?.startsWith("/api/whatsapp/media/") || x.url?.startsWith("/api/conversations/chat-files/")).map((x) => <AuthedMedia key={x.url} a={x as any} />)}
        {m.attachments?.filter((x) => x.url?.startsWith("/api/conversations/files/")).map((x) => <AuthedDownload key={x.url} a={x} />)}
        {transcript && (
          <details className="mt-1"><summary className="inline-flex cursor-pointer items-center gap-1 text-xs opacity-80"><FileText className="h-3 w-3" />Transcript</summary>
            <pre className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap text-xs">{transcript}</pre></details>
        )}
        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-70">
          <span>{time}</span>
          {!inbound && m.deliveryStatus && <span className="inline-flex items-center gap-0.5" title={m.error ?? undefined}>· {["delivered", "read"].includes(m.deliveryStatus) && <CheckCheck className="h-3 w-3" />}{m.deliveryStatus}</span>}
        </div>
      </div>
    </div>
  );
}

function Composer({ conv, people, onTyping }: { conv: ConversationDetail; people: Person[]; onTyping: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"reply" | "note">(CHANNELS[conv.channel]?.canReply ? "reply" : "note");
  const [text, setText] = useState("");
  const [subject, setSubject] = useState(conv.subject ? `Re: ${conv.subject}` : "");
  const [mentions, setMentions] = useState<Person[]>([]);
  const [needTemplate, setNeedTemplate] = useState(false);
  const [template, setTemplate] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const canReply = CHANNELS[conv.channel]?.canReply ?? false;
  useEffect(() => { setText(""); setMentions([]); setNeedTemplate(false); setMode(canReply ? "reply" : "note"); }, [conv.id, canReply]);

  const { data: canned } = useQuery<{ data: Array<{ id: string; title: string; shortcut: string | null; body: string }> }>({ queryKey: ["/api/conversations/canned-replies"] });
  const { data: templates } = useQuery<any>({ queryKey: ["/api/messaging/meta-whatsapp/templates"], enabled: needTemplate, retry: false });

  // "/short" at the start suggests canned replies; "@na" at the end suggests people (notes).
  const slash = mode === "reply" && /^\/[\w-]*$/.test(text) ? text.slice(1).toLowerCase() : null;
  const cannedMatches = slash === null ? [] : (canned?.data ?? []).filter((c) => (c.shortcut ?? "").startsWith(slash) || c.title.toLowerCase().includes(slash)).slice(0, 6);
  const at = mode === "note" ? /(^|\s)@([\w.-]*)$/.exec(text) : null;
  const peopleMatches = at ? people.filter((p) => p.name.toLowerCase().startsWith(at[2].toLowerCase())).slice(0, 6) : [];

  const send = useMutation({
    mutationFn: async () => {
      if (mode === "note") {
        const used = mentions.filter((p) => text.includes(`@${p.name}`)).map(({ type, id }) => ({ type, id }));
        return (await apiRequest("POST", `/api/conversations/${conv.id}/notes`, { text, mentions: used })).json();
      }
      return (await apiRequest("POST", `/api/conversations/${conv.id}/reply`, needTemplate
        ? { template: { name: template, language: (templates?.data ?? templates ?? []).find?.((t: any) => t.name === template)?.language } }
        : { text, ...(conv.channel === "email" ? { subject } : {}) })).json();
    },
    onSuccess: () => { setText(""); setMentions([]); setNeedTemplate(false); invalidateInbox(conv.id); },
    onError: (e) => {
      if (e instanceof ApiError && e.data?.code === "WHATSAPP_WINDOW_CLOSED") setNeedTemplate(true);
      toast({ title: "Not sent", description: errText(e), variant: "destructive" });
    },
  });
  const suggest = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/conversations/${conv.id}/suggest`)).json(),
    onSuccess: (r) => { setMode("reply"); setText(r.data.suggestion); area.current?.focus(); },
    onError: (e) => toast({ title: "No suggestion", description: errText(e), variant: "destructive" }),
  });

  const templateList: Array<{ name: string; language?: string }> = Array.isArray(templates) ? templates : templates?.data ?? [];
  const disabled = send.isPending || (needTemplate ? !template : !text.trim());

  return (
    <div className="border-t border-border px-3 py-2" data-testid="composer">
      <div className="mb-1.5 flex flex-wrap items-center gap-1">
        <Button size="sm" variant={mode === "reply" ? "default" : "ghost"} disabled={!canReply} onClick={() => setMode("reply")} data-testid="tab-reply">Reply</Button>
        <Button size="sm" variant={mode === "note" ? "default" : "ghost"} onClick={() => setMode("note")} data-testid="tab-note"><StickyNote className="mr-1 h-3.5 w-3.5" />Note</Button>
        <div className="ml-auto flex gap-1">
          {canReply && <Button size="sm" variant="ghost" onClick={() => suggest.mutate()} disabled={suggest.isPending} data-testid="button-suggest">
            {suggest.isPending ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}Suggest
          </Button>}
          {canReply && (canned?.data?.length ?? 0) > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" data-testid="button-canned">Saved replies</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-72 w-72 overflow-y-auto">
                {canned!.data.map((c) => <DropdownMenuItem key={c.id} onClick={() => { setMode("reply"); setText(c.body); }}><span className="truncate">{c.title}{c.shortcut ? ` · /${c.shortcut}` : ""}</span></DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {!canReply && <p className="mb-2 text-xs text-muted-foreground">{CHANNELS[conv.channel]?.label ?? conv.channel} conversations cannot be answered with a message; add a note for your team.</p>}
      {mode === "reply" && conv.channel === "email" && <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="mb-2" />}
      {/* The message box and Send side by side, so the messages above keep the height. */}
      <div className="flex items-end gap-2">
        {needTemplate && mode === "reply" ? (
          <div className="min-w-0 flex-1 space-y-2 rounded-md border border-border p-2">
            <p className="text-xs text-muted-foreground">More than 24 hours since the customer last wrote: WhatsApp only allows an approved template.</p>
            <Select value={template || undefined} onValueChange={setTemplate}>
              <SelectTrigger><SelectValue placeholder={templateList.length ? "Choose a template" : "No approved templates"} /></SelectTrigger>
              <SelectContent>{templateList.map((t) => <SelectItem key={`${t.name}-${t.language}`} value={t.name}>{t.name}{t.language ? ` (${t.language})` : ""}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="sm" variant="ghost" onClick={() => setNeedTemplate(false)}>Back to text</Button>
          </div>
        ) : (
          <div className="relative min-w-0 flex-1">
            {(cannedMatches.length > 0 || peopleMatches.length > 0) && (
              <div className="absolute bottom-full left-0 z-10 mb-1 w-72 rounded-md border border-border bg-popover p-1 shadow-md">
                {cannedMatches.map((c) => <button key={c.id} className="block w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted" onClick={() => setText(c.body)}>/{c.shortcut ?? ""} {c.title}</button>)}
                {peopleMatches.map((p) => (
                  <button key={p.id} className="block w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted" data-testid={`mention-${p.id}`}
                    onClick={() => { setText(text.replace(/@[\w.-]*$/, `@${p.name} `)); setMentions((m) => (m.some((x) => x.id === p.id) ? m : [...m, p])); area.current?.focus(); }}>
                    @{p.name}
                  </button>
                ))}
              </div>
            )}
            <Textarea
              ref={area}
              rows={2}
              value={text}
              onChange={(e) => { setText(e.target.value); if (mode === "reply") onTyping(); }}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !disabled) { e.preventDefault(); send.mutate(); } }}
              placeholder={mode === "note" ? "Internal note: only your team sees it. Type @ to mention someone." : `Reply on ${CHANNELS[conv.channel]?.label ?? conv.channel}… (/ for saved replies, Ctrl+Enter to send)`}
              className={mode === "note" ? "border-amber-500/50 bg-amber-500/5" : ""}
              data-testid="input-composer"
            />
          </div>
        )}
        <Button className="shrink-0" onClick={() => send.mutate()} disabled={disabled} data-testid="button-send">
          {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : mode === "note" ? <StickyNote className="mr-2 h-4 w-4" /> : <Send className="mr-2 h-4 w-4" />}
          {mode === "note" ? "Add note" : needTemplate ? "Send template" : "Send"}
        </Button>
      </div>
    </div>
  );
}

export function Thread({ id, me, people, typingName, onTyping, onBack, onShowContact }: {
  id: string; me: Person | null; people: Person[]; typingName: string | null; onTyping: () => void; onBack: () => void; onShowContact: () => void;
}) {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: ConversationDetail }>({ queryKey: [`/api/conversations/${id}?limit=300`] });
  const conv = data?.data;
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  // Opening a conversation reads it.
  useEffect(() => {
    if (conv && conv.unreadCount > 0) apiRequest("POST", `/api/conversations/${id}/read`).then(() => invalidateInbox()).catch(() => {});
  }, [id, conv?.unreadCount]);
  useEffect(() => {
    if (conv && conv.messages.length !== lastCount.current) {
      lastCount.current = conv.messages.length;
      bottom.current?.scrollIntoView({ block: "end" });
    }
  }, [conv?.messages.length]);

  const patch = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("PATCH", `/api/conversations/${id}`, body)).json(),
    onSuccess: () => invalidateInbox(id),
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const snooze = useMutation({
    mutationFn: async (until: Date | null) => (await apiRequest("POST", `/api/conversations/${id}/snooze`, { until: until?.toISOString() ?? null })).json(),
    onSuccess: (_r, until) => { invalidateInbox(id); toast({ title: until ? `Snoozed until ${until.toLocaleString()}` : "Unsnoozed" }); },
    onError: (e) => toast({ title: "Not snoozed", description: errText(e), variant: "destructive" }),
  });
  // CHT-04: take the conversation from the AI, or give it back (the AI then sees the whole thread).
  const handover = useMutation({
    mutationFn: async (action: "take-over" | "return-to-ai") => (await apiRequest("POST", `/api/conversations/${id}/${action}`)).json(),
    onSuccess: (_r, action) => { invalidateInbox(id); toast({ title: action === "take-over" ? "You are handling this conversation; the AI is paused" : "The AI is answering again" }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const assigneeValue = conv?.assignee ? `${conv.assignee.type}:${conv.assignee.id}` : "none";
  const snoozed = conv?.snoozedUntil && new Date(conv.snoozedUntil) > new Date();
  const options = useMemo(snoozeOptions, [id]);

  if (isLoading || !conv) return <div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const Icon = CHANNELS[conv.channel]?.icon;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="inbox-thread">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label="Back to list"><ArrowLeft className="h-4 w-4" /></Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-medium">{Icon && <Icon className="h-4 w-4 text-muted-foreground" />}<span className="truncate">{conv.contact.name}</span></div>
          <div className="truncate text-xs text-muted-foreground">{CHANNELS[conv.channel]?.label}{conv.contact.address ? ` · ${conv.contact.address}` : ""}{conv.agent?.name ? ` · agent ${conv.agent.name}` : ""}</div>
        </div>
        <Button variant="ghost" size="icon" className="xl:hidden" onClick={onShowContact} aria-label="Contact details"><PanelRight className="h-4 w-4" /></Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        {/* Widths in rem scale with the app (80% on laptops), so status to Close stay on one row. */}
        <Select value={conv.status} onValueChange={(status) => patch.mutate({ status })}>
          <SelectTrigger className="h-8 w-[10rem]" data-testid="select-thread-status"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(STATUS_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={conv.handledBy} onValueChange={(v) => handover.mutate(v === "ai" ? "return-to-ai" : "take-over")}>
          <SelectTrigger className="h-8 w-[7.5rem]" data-testid="select-thread-handler"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ai">AI handles</SelectItem><SelectItem value="human">Staff handles</SelectItem></SelectContent>
        </Select>
        <Select value={assigneeValue} onValueChange={(v) => patch.mutate({ assignee: v === "none" ? null : { type: v.split(":")[0], id: v.split(":")[1] } })}>
          <SelectTrigger className="h-8 w-[8.75rem]" data-testid="select-thread-assignee"><SelectValue placeholder="Assign" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Unassigned</SelectItem>
            {people.map((p) => <SelectItem key={`${p.type}:${p.id}`} value={`${p.type}:${p.id}`}>{p.id === me?.id ? `Me (${p.name})` : p.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline" data-testid="button-snooze"><Clock className="mr-1 h-3.5 w-3.5" />{snoozed ? "Snoozed" : "Snooze"}</Button></DropdownMenuTrigger>
          <DropdownMenuContent>
            {options.map((o) => <DropdownMenuItem key={o.label} onClick={() => snooze.mutate(o.at)}>{o.label}</DropdownMenuItem>)}
            {snoozed && <DropdownMenuItem onClick={() => snooze.mutate(null)}>Unsnooze</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
        {conv.status !== "closed" && <Button size="sm" variant="outline" onClick={() => patch.mutate({ status: "closed" })} data-testid="button-close"><XCircle className="mr-1 h-3.5 w-3.5" />Close</Button>}
      </div>

      {conv.handoverAt ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-sm" data-testid="handover-banner">
          <span className="flex-1"><b>{HANDOVER_REASON[conv.handoverReason ?? ""] ?? "Wants a person"}</b> · waiting since {new Date(conv.handoverAt).toLocaleTimeString()} · the AI is paused</span>
          {conv.assignee?.id !== me?.id && <Button size="sm" onClick={() => handover.mutate("take-over")} disabled={handover.isPending} data-testid="button-take-over">Take over</Button>}
          <Button size="sm" variant="outline" onClick={() => handover.mutate("return-to-ai")} disabled={handover.isPending} data-testid="button-return-to-ai">Return to AI</Button>
        </div>
      ) : conv.handledBy === "human" && conv.channel === "web_chat" ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-sm">
          <span className="flex-1">Staff is handling this chat · the AI is paused</span>
          <Button size="sm" variant="outline" onClick={() => handover.mutate("return-to-ai")} disabled={handover.isPending} data-testid="button-return-to-ai">Return to AI</Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3" data-testid="thread-messages">
        {conv.hasOlderMessages && <p className="text-center text-xs text-muted-foreground">Showing the latest {conv.messages.length} messages</p>}
        {conv.messages.map((m) => <MessageBubble key={m.id} m={m} conversationId={conv.id} />)}
        <div ref={bottom} />
      </div>
      {typingName && <p className="px-3 pb-1 text-xs text-muted-foreground" data-testid="typing">{typingName} is typing…</p>}
      <Composer conv={conv} people={people} onTyping={onTyping} />
    </div>
  );
}
