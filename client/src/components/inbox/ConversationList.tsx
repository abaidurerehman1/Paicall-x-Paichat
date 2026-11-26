/**
 * CHT-05: left pane — filters (status, channel, assignee, agent, unread, search) and the list.
 */
import { useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Bot, Loader2, Search, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { apiRequest } from "@/lib/queryClient";
import { CHANNELS, timeAgo, type ConversationItem, type Person } from "./shared";

/** agent: "all", "employee:<AI employee id>" or "agent:<voice agent id>" (a voice agent outside any employee). */
export type Filters = { status: string; channel: string; assignee: string; agent: string; unread: boolean; search: string };
export const DEFAULT_FILTERS: Filters = { status: "active", channel: "all", assignee: "all", agent: "all", unread: false, search: "" };

type AgentChoice = { value: string; name: string };

/**
 * The agent filter's choices: every AI employee (its calls and chats), then the voice agents that belong to no employee.
 */
export function agentChoices(
  employees: Array<{ id: string; name: string; links?: { agentId?: string | null } }>,
  agents: Array<{ id: string; name: string }>,
): { employees: AgentChoice[]; agents: AgentChoice[] } {
  const owned = new Set(employees.map((e) => e.links?.agentId).filter(Boolean));
  return {
    employees: employees.map((e) => ({ value: `employee:${e.id}`, name: e.name })),
    agents: agents.filter((a) => !owned.has(a.id)).map((a) => ({ value: `agent:${a.id}`, name: a.name })),
  };
}

export function listUrl(f: Filters, before?: string) {
  const p = new URLSearchParams({ status: f.status, limit: "40" });
  if (f.channel !== "all") p.set("channel", f.channel);
  if (f.assignee !== "all") p.set("assigneeId", f.assignee);
  const [kind, id] = f.agent.split(/:(.*)/);
  if (id && kind === "employee") p.set("employeeId", id);
  else if (id && kind === "agent") p.set("agentId", id);
  if (f.unread) p.set("unread", "true");
  if (f.search.trim()) p.set("search", f.search.trim());
  if (before) p.set("before", before);
  return `/api/conversations?${p.toString()}`;
}

export function ConversationList({ filters, onFilters, selectedId, onSelect, me, people }: {
  filters: Filters; onFilters: (f: Filters) => void; selectedId: string | null; onSelect: (id: string) => void; me: Person | null; people: Person[];
}) {
  const [search, setSearch] = useState(filters.search);
  const q = useInfiniteQuery({
    queryKey: [listUrl(filters)],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => (await apiRequest("GET", listUrl(filters, pageParam))).json() as Promise<{ data: ConversationItem[]; nextCursor: string | null }>,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const { data: employeesRaw } = useQuery<{ data?: any[] }>({ queryKey: ["/api/ai-employees"] });
  const { data: agentsRaw } = useQuery<any>({ queryKey: ["/api/agents"] });
  const choices = useMemo(() => agentChoices(
    (employeesRaw?.data ?? []).map((e: any) => ({ id: String(e.id), name: String(e.name), links: e.links })),
    (Array.isArray(agentsRaw) ? agentsRaw : agentsRaw?.data ?? []).map((a: any) => ({ id: String(a.id), name: String(a.name) })),
  ), [employeesRaw, agentsRaw]);
  const set = (patch: Partial<Filters>) => onFilters({ ...filters, ...patch });

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="inbox-list">
      <div className="space-y-2 border-b border-border p-3">
        <form className="relative" onSubmit={(e) => { e.preventDefault(); set({ search }); }}>
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => search !== filters.search && set({ search })} placeholder="Search name, phone, email" className="pl-8" data-testid="input-inbox-search" />
        </form>
        <div className="grid grid-cols-2 gap-2">
          <Select value={filters.status} onValueChange={(status) => set({ status })}>
            <SelectTrigger className="h-8" data-testid="select-inbox-status"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[["active", "Open (all)"], ["waiting_staff", "Waiting on us"], ["waiting_customer", "Waiting on customer"], ["open", "AI handling"], ["snoozed", "Snoozed"], ["closed", "Closed"], ["all", "Everything"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filters.channel} onValueChange={(channel) => set({ channel })}>
            <SelectTrigger className="h-8" data-testid="select-inbox-channel"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All channels</SelectItem>
              {Object.entries(CHANNELS).map(([v, c]) => <SelectItem key={v} value={v}>{c.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filters.assignee} onValueChange={(assignee) => set({ assignee })}>
            <SelectTrigger className="h-8" data-testid="select-inbox-assignee"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Anyone</SelectItem>
              {me && <SelectItem value={me.id}>Assigned to me</SelectItem>}
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {people.filter((p) => p.id !== me?.id).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filters.agent} onValueChange={(agent) => set({ agent })}>
            <SelectTrigger className="h-8" data-testid="select-inbox-agent"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any agent</SelectItem>
              {choices.employees.length > 0 && (
                <SelectGroup>
                  <SelectLabel>AI employees</SelectLabel>
                  {choices.employees.map((c) => <SelectItem key={c.value} value={c.value}>{c.name}</SelectItem>)}
                </SelectGroup>
              )}
              {choices.agents.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Voice agents</SelectLabel>
                  {choices.agents.map((c) => <SelectItem key={c.value} value={c.value}>{c.name}</SelectItem>)}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={filters.unread} onCheckedChange={(unread) => set({ unread })} data-testid="switch-inbox-unread" />Unread only</label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="inbox-items">
        {q.isLoading ? (
          <Loader2 className="m-4 h-5 w-5 animate-spin text-muted-foreground" />
        ) : !items.length ? (
          <p className="p-4 text-sm text-muted-foreground">No conversations here.</p>
        ) : (
          items.map((c) => {
            const ch = CHANNELS[c.channel];
            const Icon = ch?.icon;
            return (
              <button
                key={c.id}
                onClick={() => onSelect(c.id)}
                className={`flex w-full gap-3 border-b border-border px-3 py-2.5 text-left hover:bg-muted/50 ${selectedId === c.id ? "bg-muted" : ""}`}
                data-testid={`inbox-item-${c.id}`}
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">{Icon && <Icon className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className={`truncate text-sm ${c.unreadCount ? "font-semibold" : "font-medium"}`}>{c.contact.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(c.lastMessageAt)}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{c.lastDirection === "outbound" ? "You: " : ""}{c.lastMessagePreview}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1">
                    {c.handledBy === "ai" ? <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[10px]"><Bot className="h-3 w-3" />AI</Badge>
                      : <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]"><User className="h-3 w-3" />{c.assignee?.name ?? "Unassigned"}</Badge>}
                    {c.handoverAt ? <Badge variant="destructive" className="h-5 px-1.5 text-[10px]" data-testid={`handover-${c.id}`}>Wants a person</Badge>
                      : c.status === "waiting_staff" && <Badge className="h-5 px-1.5 text-[10px]">Needs reply</Badge>}
                    {c.snoozedUntil && new Date(c.snoozedUntil) > new Date() && <Badge variant="outline" className="h-5 px-1.5 text-[10px]">Snoozed</Badge>}
                    {c.unreadCount > 0 && <Badge className="ml-auto h-5 px-1.5 text-[10px]" data-testid={`unread-${c.id}`}>{c.unreadCount}</Badge>}
                  </span>
                </span>
              </button>
            );
          })
        )}
        {q.hasNextPage && (
          <div className="p-3"><Button variant="outline" size="sm" className="w-full" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>Load more</Button></div>
        )}
      </div>
    </div>
  );
}
