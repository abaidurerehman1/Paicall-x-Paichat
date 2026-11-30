/**
 * CHT-05: unified inbox — every conversation from every channel in one place.
 * Desktop: list | thread | contact. Phones: one pane at a time.
 * Live: WebSocket events refresh the list and the open thread (messages appear within ~1 s).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import { Inbox, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { queryClient } from "@/lib/queryClient";
import { useInboxSocket, type InboxEvent } from "@/hooks/use-inbox-socket";
import { ConversationList, DEFAULT_FILTERS, type Filters } from "@/components/inbox/ConversationList";
import { Thread } from "@/components/inbox/Thread";
import { ContactPanel } from "@/components/inbox/ContactPanel";
import { CannedRepliesDialog } from "@/components/inbox/CannedRepliesDialog";
import { HandoverSettingsDialog } from "@/components/inbox/HandoverSettingsDialog";
import { MemorySettingsDialog } from "@/components/inbox/MemorySettingsDialog";
import { CHANNELS, HANDOVER_REASON, type Person } from "@/components/inbox/shared";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";

export default function InboxPage() {
  const params = new URLSearchParams(useSearch());
  const [selected, setSelected] = useState<string | null>(params.get("c"));
  // ?channel=whatsapp (e.g. from the old WhatsApp-only Conversations page) opens the list filtered to that channel.
  const [filters, setFilters] = useState<Filters>(() => {
    const channel = params.get("channel");
    return channel && Object.prototype.hasOwnProperty.call(CHANNELS, channel) ? { ...DEFAULT_FILTERS, channel } : DEFAULT_FILTERS;
  });
  const [pane, setPane] = useState<"list" | "thread" | "contact">(params.get("c") ? "thread" : "list");
  const [typing, setTyping] = useState<{ conversationId: string; name: string; at: number } | null>(null);
  const [cannedOpen, setCannedOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const { toast } = useToast();
  const { data: meData } = useQuery<{ data: Person }>({ queryKey: ["/api/conversations/me"] });
  const { data: peopleData } = useQuery<{ data: Person[] }>({ queryKey: ["/api/conversations/people"] });
  const me = meData?.data ?? null;
  const people = peopleData?.data ?? [];

  // Coalesce bursts of events into one refresh per ~250 ms.
  const pending = useRef<{ list: boolean; ids: Set<string> }>({ list: false, ids: new Set() });
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    flushTimer.current = null;
    const { list, ids } = pending.current;
    pending.current = { list: false, ids: new Set() };
    queryClient.invalidateQueries({
      predicate: (q) => {
        const k = String(q.queryKey[0]);
        if (list && (k.startsWith("/api/conversations?") || k === "/api/conversations/counts")) return true;
        for (const id of ids) if (k.startsWith(`/api/conversations/${id}`)) return true;
        return false;
      },
    });
  }, []);
  const onEvent = useCallback((e: InboxEvent) => {
    if (e.type === "typing") { setTyping({ conversationId: e.conversationId, name: e.name, at: Date.now() }); return; }
    if (e.type === "resync") { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/conversations") }); return; }
    if (e.type !== "event") return;
    if (e.kind === "handover") {
      // CHT-04: someone is waiting for a person — tell whoever has the inbox open.
      toast({
        title: "A customer wants to talk to a person",
        description: HANDOVER_REASON[e.reason ?? ""] ?? "Waiting for a team member",
        action: <ToastAction altText="Open" onClick={() => { setSelected(e.conversationId); setPane("thread"); }} data-testid="toast-open-handover">Open</ToastAction>,
      });
    }
    pending.current.list = true;
    pending.current.ids.add(e.conversationId);
    if (!flushTimer.current) flushTimer.current = setTimeout(flush, 250);
  }, [flush]);
  const { connected, sendTyping } = useInboxSocket(onEvent);

  useEffect(() => {
    if (!typing) return;
    const t = setTimeout(() => setTyping(null), 5000);
    return () => clearTimeout(t);
  }, [typing]);

  const open = (id: string) => { setSelected(id); setPane("thread"); };

  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[520px] flex-col gap-3" data-testid="inbox-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Inbox className="h-5 w-5 text-primary" />
          <h1 className="text-xl font-semibold">Inbox</h1>
          <span className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-500" : "bg-muted-foreground/40"}`} title={connected ? "Live" : "Reconnecting…"} data-testid="inbox-live" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setHandoverOpen(true)} data-testid="button-handover-rules">Handover rules</Button>
          <Button variant="outline" size="sm" onClick={() => setMemoryOpen(true)} data-testid="button-memory">Memory</Button>
          <Button variant="outline" size="sm" onClick={() => setCannedOpen(true)} data-testid="button-manage-canned"><Settings2 className="mr-1 h-4 w-4" />Saved replies</Button>
        </div>
      </div>
      {/* minmax(0, 1fr): a column never grows wider than the screen to fit a long line (a message preview). */}
      <Card className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] overflow-hidden lg:grid-cols-[21.25rem_minmax(0,1fr)] xl:grid-cols-[21.25rem_minmax(0,1fr)_20rem]">
        <div className={`min-h-0 border-r border-border ${pane === "list" ? "block" : "hidden"} lg:block`}>
          <ConversationList filters={filters} onFilters={setFilters} selectedId={selected} onSelect={open} me={me} people={people} />
        </div>
        <div className={`min-h-0 ${pane === "thread" ? "block" : "hidden"} lg:block`}>
          {selected ? (
            <Thread
              id={selected}
              me={me}
              people={people}
              typingName={typing && typing.conversationId === selected ? typing.name : null}
              onTyping={() => sendTyping(selected)}
              onBack={() => setPane("list")}
              onShowContact={() => setPane("contact")}
            />
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">Choose a conversation on the left.</div>
          )}
        </div>
        <div className={`min-h-0 border-l border-border ${pane === "contact" ? "block" : "hidden"} xl:block`}>
          {selected ? <ContactPanel conversationId={selected} onOpen={open} onClose={() => setPane("thread")} /> : null}
        </div>
      </Card>
      {cannedOpen && <CannedRepliesDialog onClose={() => setCannedOpen(false)} />}
      {handoverOpen && <HandoverSettingsDialog onClose={() => setHandoverOpen(false)} />}
      {memoryOpen && <MemorySettingsDialog onClose={() => setMemoryOpen(false)} />}
    </div>
  );
}
