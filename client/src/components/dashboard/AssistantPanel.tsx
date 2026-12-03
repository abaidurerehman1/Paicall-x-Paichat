/**
 * DSH-02: the assistant, on every page (header button, or Ctrl+J / ⌘J). Ask questions about the business
 * or give instructions; answers link to records. Changes come back as cards — nothing runs until you
 * press Confirm. Chats are kept per person (history menu).
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, Check, Clock, History, Loader2, MessageSquarePlus, Send, Sparkles, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { AssistantMarkdown } from "./AssistantMarkdown";

const API = "/api/assistant";

type Step = { title: string; status: "done" | "failed" | "confirm" };
type Message = { id: string; role: "user" | "assistant"; content: string; createdAt: string; steps?: Step[] };
type Detail = { label: string; value: string; ok: boolean };
type Action = {
  id: string; tool: string; title: string; summary: string | null; details: Detail[]; risk: string; status: string;
  args: Record<string, unknown>; result: string | null; approvalRequestId: string | null; createdAt: string;
  /** A step of a longer plan: after it runs the assistant goes on with the next step. */
  continueAfter?: boolean;
};
type Conversation = { id: string; title: string; messages: Message[]; actions: Action[] };
type Summary = { id: string; title: string; updatedAt: string };

const STATUS_LABEL: Record<string, string> = {
  pending: "Waiting for you", running: "Running…", done: "Done", failed: "Failed", cancelled: "Cancelled",
  awaiting_approval: "Waiting for approval", refused: "Not allowed", expired: "Expired",
};

/**
 * Reads the streamed answer (server-sent events from POST /api/assistant/messages/stream): the text as it is
 * written and what the assistant is doing; resolves with the saved conversation.
 */
async function readAnswer(res: Response, on: { status: (text: string) => void; delta: (text: string) => void }): Promise<Conversation> {
  if (!res.body) throw new Error("No answer received");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: Conversation | null = null;
  const handle = (block: string) => {
    const line = block.split("\n").find((l) => l.startsWith("data:"));
    if (!line) return;
    const event = JSON.parse(line.slice(5));
    if (event.type === "status") on.status(event.text);
    else if (event.type === "delta") on.delta(event.text);
    else if (event.type === "done") result = event.data;
    else if (event.type === "error") throw new ApiError(event.error, event.status ?? 500, event);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      handle(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
    }
  }
  if (buffer.trim()) handle(buffer);
  if (!result) throw new Error("The answer was cut off. Please try again.");
  return result;
}

const SUGGESTIONS = ["What's happening today?", "How many leads came in this week?", "Follow up with everyone who hasn't responded", "What needs my attention?"];

/** DSH-06: what the assistant did for an answer (or is doing now), one line per step. */
function Steps({ steps, live }: { steps: Array<{ title: string; status: Step["status"] | "running" }>; live?: boolean }) {
  if (!steps.length) return null;
  return (
    <ol className="mb-1 space-y-0.5 text-xs text-muted-foreground" data-testid={live ? "assistant-progress" : "assistant-steps"}>
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5">
          {s.status === "running" ? <Loader2 className="h-3 w-3 animate-spin" /> : s.status === "failed" ? <AlertCircle className="h-3 w-3 text-red-600" />
            : s.status === "confirm" ? <Clock className="h-3 w-3 text-amber-600" /> : <Check className="h-3 w-3 text-emerald-600" />}
          <span>{s.title.replace(/…$/, "")}{s.status === "confirm" ? " — waiting for your Confirm" : s.status === "failed" ? " — didn't work" : ""}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * A proposed change. The title and the details come from the platform (ids resolved by name in your account);
 * the AI's own sentence is shown separately, so what you confirm is what will run.
 */
function ActionCard({ action, onConfirm, onCancel, busy }: { action: Action; onConfirm: () => void; onCancel: () => void; busy: boolean }) {
  return (
    <div className="rounded-lg border bg-card p-3 text-sm shadow-sm" data-testid={`assistant-action-${action.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="font-medium" data-testid="assistant-action-title">{action.title}</div>
        <Badge variant={action.risk === "high" ? "destructive" : "secondary"} className="shrink-0">{action.risk === "high" ? "High impact" : "Change"}</Badge>
      </div>
      {action.details.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground" data-testid="assistant-action-details">
          {action.details.map((d, i) => (
            <Fragment key={i}><dt>{d.label}</dt><dd className={`break-words ${d.ok ? "text-foreground" : "text-destructive"}`}>{d.value}</dd></Fragment>
          ))}
        </dl>
      )}
      {action.summary && <p className="mt-2 text-xs italic text-muted-foreground" data-testid="assistant-action-summary">AI: {action.summary}</p>}
      {action.status === "pending" && action.continueAfter && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="assistant-action-continues">After this runs, I'll continue with the next step.</p>
      )}
      {action.status === "pending" ? (
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={onConfirm} disabled={busy} data-testid="button-assistant-confirm"><Check className="h-4 w-4 mr-1" />Confirm</Button>
          <Button size="sm" variant="outline" onClick={onCancel} disabled={busy} data-testid="button-assistant-cancel"><X className="h-4 w-4 mr-1" />Cancel</Button>
        </div>
      ) : (
        <div className="mt-2 text-xs" data-testid="assistant-action-status">
          <span className={action.status === "done" ? "text-green-600" : action.status === "failed" || action.status === "refused" ? "text-destructive" : "text-muted-foreground"}>
            {STATUS_LABEL[action.status] ?? action.status}
          </span>
        </div>
      )}
    </div>
  );
}

const ASK_EVENT = "assistant:ask";

/** Opens the assistant (mounted in the app header) and asks it `text` in a new chat, e.g. from global search. */
export function askAssistant(text: string) {
  window.dispatchEvent(new CustomEvent<string>(ASK_EVENT, { detail: text }));
}

export function AssistantPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pendingText, setPendingText] = useState<string | null>(null);
  // While an answer streams in: the text so far, and what the assistant is doing.
  const [streamText, setStreamText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  // DSH-06: the steps taken so far for the answer being written.
  const [progress, setProgress] = useState<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);

  // Fresh on every open: an approver may have decided a team member's action meanwhile.
  const { data: list } = useQuery<{ data: Summary[] }>({ queryKey: [`${API}/conversations`], enabled: open, staleTime: 0 });
  const { data: conv } = useQuery<{ data: Conversation }>({ queryKey: [`${API}/conversations/${conversationId}`], enabled: open && Boolean(conversationId), staleTime: 0 });
  const current = conversationId ? conv?.data ?? null : null;

  const setConversation = (c: Conversation) => {
    queryClient.setQueryData([`${API}/conversations/${c.id}`], { data: c });
    setConversationId(c.id);
    queryClient.invalidateQueries({ queryKey: [`${API}/conversations`] });
  };

  const send = useMutation({
    mutationFn: async ({ message, conversation }: { message: string; conversation: string | null }) => {
      const res = await apiRequest("POST", `${API}/messages/stream`, { conversationId: conversation, text: message });
      return readAnswer(res, {
        status: (s) => { setStatus(s); setProgress((p) => [...p, s]); setStreamText((t) => (t ? `${t}\n\n` : t)); },
        delta: (d) => { setStatus(null); setStreamText((t) => t + d); },
      });
    },
    onMutate: ({ message }) => { setPendingText(message); setText(""); setStreamText(""); setStatus(null); setProgress([]); },
    onSuccess: (c) => setConversation(c),
    onError: (e, { message }) => {
      setText(message);
      toast({ title: "Not sent", description: errText(e), variant: "destructive" });
      if (conversationId) queryClient.invalidateQueries({ queryKey: [`${API}/conversations/${conversationId}`] });
    },
    onSettled: () => { setPendingText(null); setStreamText(""); setStatus(null); setProgress([]); },
  });
  const decide = useMutation({
    mutationFn: async ({ id, decision }: { id: string; decision: "confirm" | "cancel" }) => (await apiRequest("POST", `${API}/actions/${id}/${decision}`)).json(),
    onSuccess: (r) => {
      setConversation(r.data);
      // What the action changed may be on screen (campaigns, tasks …).
      queryClient.invalidateQueries({ predicate: (q) => !String(q.queryKey[0]).startsWith(API) });
    },
    onError: (e) => { toast({ title: "Not done", description: errText(e), variant: "destructive" }); if (conversationId) queryClient.invalidateQueries({ queryKey: [`${API}/conversations/${conversationId}`] }); },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => apiRequest("DELETE", `${API}/conversations/${id}`),
    onSuccess: (_r, id) => { if (id === conversationId) setConversationId(null); queryClient.invalidateQueries({ queryKey: [`${API}/conversations`] }); },
  });

  // Messages and action cards, in time order.
  const timeline = useMemo(() => {
    if (!current) return [];
    const items: Array<{ at: string; kind: "message"; m: Message } | { at: string; kind: "action"; a: Action }> = [
      ...current.messages.map((m) => ({ at: m.createdAt, kind: "message" as const, m })),
      ...current.actions.map((a) => ({ at: a.createdAt, kind: "action" as const, a })),
    ];
    return items.sort((x, y) => String(x.at).localeCompare(String(y.at)));
  }, [current]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [timeline.length, pendingText, streamText, status, open]);

  // askAssistant(): a new chat with that question.
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const onAsk = (e: Event) => {
      const question = String((e as CustomEvent<string>).detail ?? "").trim();
      if (!question || sendRef.current.isPending) return;
      setConversationId(null);
      onOpenChange(true);
      sendRef.current.mutate({ message: question, conversation: null });
    };
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, [onOpenChange]);

  const submit = (message: string) => {
    const m = message.trim();
    if (m && !send.isPending) send.mutate({ message: m, conversation: conversationId });
  };
  const close = () => onOpenChange(false);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg" data-testid="assistant-panel">
        <SheetHeader className="border-b px-4 py-3">
          <div className="flex items-center justify-between gap-2 pr-8">
            <SheetTitle className="flex items-center gap-2 truncate"><Sparkles className="h-4 w-4 text-primary" />{current?.title ?? "Assistant"}</SheetTitle>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" title="New chat" onClick={() => setConversationId(null)} data-testid="button-assistant-new"><MessageSquarePlus className="h-4 w-4" /></Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" title="Chat history" data-testid="button-assistant-history"><History className="h-4 w-4" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel>Your chats</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {!list?.data.length && <div className="px-2 py-1.5 text-sm text-muted-foreground">No chats yet</div>}
                  {list?.data.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => setConversationId(c.id)} className="flex items-center justify-between gap-2">
                      <span className="truncate">{c.title}</span>
                      <button type="button" className="text-muted-foreground hover:text-destructive" title="Delete chat"
                        onClick={(e) => { e.stopPropagation(); e.preventDefault(); remove.mutate(c.id); }}><Trash2 className="h-3.5 w-3.5" /></button>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <SheetDescription className="text-xs">Answers come from your data. Changes wait for your Confirm.</SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm" data-testid="assistant-messages">
          {!current && !pendingText && (
            <div className="space-y-2">
              <p className="text-muted-foreground">Ask about your business, or tell me what to do.</p>
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => submit(s)} className="block w-full rounded-lg border px-3 py-2 text-left hover-elevate" data-testid="assistant-suggestion">{s}</button>
              ))}
            </div>
          )}
          {timeline.map((item) => item.kind === "message" ? (
            <div key={item.m.id} className={item.m.role === "user" ? "flex justify-end" : "flex flex-col"}>
              {/* DSH-06: the steps taken for this answer, just above it */}
              {item.m.role === "assistant" && <Steps steps={item.m.steps ?? []} />}
              <div className={item.m.role === "user" ? "max-w-[85%] rounded-2xl bg-primary px-3 py-2 text-primary-foreground whitespace-pre-wrap" : "max-w-[95%]"} data-testid={`assistant-message-${item.m.role}`}>
                {item.m.role === "user" ? item.m.content : <AssistantMarkdown text={item.m.content} onNavigate={close} />}
              </div>
            </div>
          ) : (
            <ActionCard key={item.a.id} action={item.a} busy={decide.isPending}
              onConfirm={() => decide.mutate({ id: item.a.id, decision: "confirm" })}
              onCancel={() => decide.mutate({ id: item.a.id, decision: "cancel" })} />
          ))}
          {decide.isPending && decide.variables?.decision === "confirm"
            && conv?.data.actions.find((a) => a.id === decide.variables?.id)?.continueAfter && (
            <div className="flex items-center gap-2 text-muted-foreground" data-testid="assistant-continuing">
              <Loader2 className="h-4 w-4 animate-spin" />Working on the next step…
            </div>
          )}
          {pendingText && (
            <>
              <div className="flex justify-end"><div className="max-w-[85%] rounded-2xl bg-primary px-3 py-2 text-primary-foreground whitespace-pre-wrap opacity-80">{pendingText}</div></div>
              <Steps live steps={progress.map((p, i) => ({ title: p.replace(/^Preparing: /, ""), status: i === progress.length - 1 && status ? "running" : "done" }))} />
              {streamText.trim() && (
                <div className="max-w-[95%]" data-testid="assistant-streaming"><AssistantMarkdown text={streamText} onNavigate={close} /></div>
              )}
              {!status && !streamText.trim() && (
                <div className="flex items-center gap-2 text-muted-foreground" data-testid="assistant-thinking">
                  <Loader2 className="h-4 w-4 animate-spin" />Thinking…
                </div>
              )}
            </>
          )}
          <div ref={bottom} />
        </div>

        <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(text); } }}
            placeholder="Ask or instruct… (Enter to send)"
            rows={2}
            maxLength={4000}
            className="min-h-[44px] resize-none"
            data-testid="input-assistant"
          />
          <Button type="submit" size="icon" disabled={!text.trim() || send.isPending} data-testid="button-assistant-send"><Send className="h-4 w-4" /></Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Ctrl+J / ⌘J opens or closes the assistant. */
export function useAssistantShortcut(setOpen: (fn: (open: boolean) => boolean) => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen, enabled]);
}
