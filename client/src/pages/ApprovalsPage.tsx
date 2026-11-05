/**
 * PLT-07: Approvals. Decide what AI actions wait for (pending), see past decisions, set the
 * rules (runs on its own / needs approval / not allowed, auto-approve limits, approvers) and
 * read the activity log. Works on phones as the mobile approval view.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import { CheckCircle2, Clock, History, Loader2, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AgentPermissions } from "@/components/approvals/AgentPermissions";

type Option = { id: string; label: string };
type ApprovalRequest = {
  id: string; actionKey: string; actionLabel: string; title: string; reason: string | null; options: Option[];
  amount: number | null; currency: string | null; status: string; chosenOption: string | null;
  requestedBy: { type: string; id: string | null }; decidedBy: { type: string; id: string; name: string | null } | null;
  decidedVia: string | null; decisionNote: string | null; decidedAt: string | null; expiresAt: string; error: string | null; createdAt: string;
};
type Action = { key: string; label: string; description: string; category: string; risk: "low" | "medium" | "high"; defaultMode: Mode; hasAmount: boolean };
type Mode = "autonomous" | "needs_approval" | "forbidden";
type Approver = { type: "user" | "team_member" | "property_owner"; id: string };
type Rule = { id: string; actionKey: string; agentId: string | null; mode: Mode; autoApproveBelow: number | null; dailyLimit: number | null; approvers: Approver[]; escalateAfterMinutes: number };
type AuditEntry = { id: string; actorType: string; actorLabel: string | null; action: string; actionLabel: string; outcome: string; data: Record<string, unknown>; createdAt: string };

const MODE_LABEL: Record<Mode, string> = { autonomous: "Runs on its own", needs_approval: "Needs approval", forbidden: "Not allowed" };
const STATUS_LABEL: Record<string, string> = {
  pending: "Waiting", approved: "Approved", executing: "Running", executed: "Done", failed: "Failed", rejected: "Rejected", expired: "Expired", cancelled: "Cancelled",
};
const RISK_VARIANT: Record<string, "secondary" | "outline" | "destructive"> = { low: "secondary", medium: "outline", high: "destructive" };
const ESCALATE_CHOICES = [15, 30, 60, 240, 1440];

const money = (amount: number | null, currency: string | null) =>
  amount == null ? null : `${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency ?? ""}`.trim();
const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^\d+:\s*/, "") : "Something went wrong");

function invalidateAll() {
  // A decision can book a supplier: its ticket and finance records change too.
  queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(approvals|finance|holiday-homes)/.test(String(q.queryKey[0])) });
}

function RequestCard({ r, highlight }: { r: ApprovalRequest; highlight?: boolean }) {
  const { toast } = useToast();
  const [option, setOption] = useState(r.options[0]?.id ?? "");
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: async (decision: "approve" | "reject") =>
      (await apiRequest("POST", `/api/approvals/${r.id}/decide`, { decision, optionId: option || undefined, note: note || undefined })).json(),
    onSuccess: (_d, decision) => { invalidateAll(); toast({ title: decision === "approve" ? "Approved" : "Rejected" }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const pending = r.status === "pending";
  return (
    <Card className={`space-y-3 p-4 ${highlight ? "ring-2 ring-primary" : ""}`} data-testid={`approval-${r.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{r.title}</p>
          <p className="text-xs text-muted-foreground">{r.actionLabel} · {new Date(r.createdAt).toLocaleString()}</p>
        </div>
        <div className="flex items-center gap-2">
          {r.amount != null && <Badge variant="outline" className="text-sm">{money(r.amount, r.currency)}</Badge>}
          <Badge variant={pending ? "default" : r.status === "rejected" || r.status === "failed" || r.status === "expired" ? "destructive" : "secondary"} data-testid={`status-${r.id}`}>
            {STATUS_LABEL[r.status] ?? r.status}
          </Badge>
        </div>
      </div>
      {r.reason && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{r.reason}</p>}
      {pending ? (
        <>
          {r.options.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {r.options.map((o) => (
                <label key={o.id} className={`flex cursor-pointer items-center gap-2 rounded-md border p-3 text-sm ${option === o.id ? "border-primary" : "border-border"}`}>
                  <input type="radio" name={`opt-${r.id}`} value={o.id} checked={option === o.id} onChange={() => setOption(o.id)} />
                  {o.label}
                </label>
              ))}
            </div>
          )}
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" rows={1} className="min-h-[38px]" />
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" />Escalates {new Date(r.expiresAt).toLocaleString()}</span>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button variant="outline" onClick={() => decide.mutate("reject")} disabled={decide.isPending} data-testid={`button-reject-${r.id}`}>
                <XCircle className="mr-2 h-4 w-4" />Reject
              </Button>
              <Button onClick={() => decide.mutate("approve")} disabled={decide.isPending} data-testid={`button-approve-${r.id}`}>
                {decide.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}Approve
              </Button>
            </div>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {r.decidedBy ? `${STATUS_LABEL[r.status] === "Rejected" ? "Rejected" : "Decided"} by ${r.decidedBy.name ?? r.decidedBy.type}` : ""}
          {r.decidedVia ? ` via ${r.decidedVia}` : ""}{r.decidedAt ? ` · ${new Date(r.decidedAt).toLocaleString()}` : ""}
          {r.chosenOption ? ` · chose "${r.options.find((o) => o.id === r.chosenOption)?.label ?? r.chosenOption}"` : ""}
          {r.decisionNote ? ` · “${r.decisionNote}”` : ""}
          {r.error ? ` · ${r.error}` : ""}
        </p>
      )}
    </Card>
  );
}

function RequestList({ status, highlightId }: { status: "pending" | "history"; highlightId?: string | null }) {
  const { data, isLoading } = useQuery<{ data: ApprovalRequest[] }>({
    queryKey: [`/api/approvals?status=${status}&limit=50`],
    refetchInterval: status === "pending" ? 15_000 : false,
  });
  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  const items = data?.data ?? [];
  if (!items.length) {
    return <EmptyState icon={status === "pending" ? ShieldCheck : History} title={status === "pending" ? "Nothing waiting for approval" : "No decisions yet"} description={status === "pending" ? "When an AI action needs your OK, it appears here." : "Approved, rejected and expired requests appear here."} />;
  }
  return <div className="space-y-3" data-testid={`list-approvals-${status}`}>{items.map((r) => <RequestCard key={r.id} r={r} highlight={r.id === highlightId} />)}</div>;
}

function RuleDialog({ action, rule, agents, members, onClose }: {
  action: Action; rule: Partial<Rule> | null; agents: { id: string; name: string }[]; members: { id: string; name: string }[]; onClose: () => void;
}) {
  const { toast } = useToast();
  const [agentId, setAgentId] = useState(rule?.agentId ?? "all");
  const [mode, setMode] = useState<Mode>(rule?.mode ?? "needs_approval");
  const [limit, setLimit] = useState(rule?.autoApproveBelow != null ? String(rule.autoApproveBelow) : "");
  const [approver2, setApprover2] = useState(rule?.approvers?.find((a) => a.type === "team_member")?.id ?? "none");
  const [minutes, setMinutes] = useState(String(rule?.escalateAfterMinutes ?? 60));
  const [daily, setDaily] = useState(rule?.dailyLimit != null ? String(rule.dailyLimit) : "");
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/approvals/policies", {
      actionKey: action.key, agentId: agentId === "all" ? null : agentId, mode,
      autoApproveBelow: mode === "needs_approval" && limit ? Number(limit) : null,
      // Escalation order: the owner first, then the chosen team member.
      approvers: approver2 !== "none" ? [{ type: "user" }, { type: "team_member", id: approver2 }] : [],
      escalateAfterMinutes: Number(minutes),
      dailyLimit: mode === "autonomous" && daily ? Number(daily) : null,
    })).json(),
    onSuccess: () => { invalidateAll(); toast({ title: "Rule saved" }); onClose(); },
    onError: (e) => toast({ title: "Could not save", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Applies to</Label>
            <Select value={agentId} onValueChange={setAgentId}>
              <SelectTrigger data-testid="select-rule-agent"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All agents (account rule)</SelectItem>
                {agents.map((a) => <SelectItem key={a.id} value={a.id}>Only {a.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>What the AI may do</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as Mode)}>
              <SelectTrigger data-testid="select-rule-mode"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(MODE_LABEL) as Mode[]).map((m) => <SelectItem key={m} value={m}>{MODE_LABEL[m]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {mode === "autonomous" && (
            <div className="space-y-1.5">
              <Label>At most this many times a day on its own (optional)</Label>
              <Input type="number" min={1} value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="no limit" data-testid="input-rule-daily-limit" />
            </div>
          )}
          {mode === "needs_approval" && action.hasAmount && (
            <div className="space-y-1.5">
              <Label>Auto-approve below (optional)</Label>
              <Input type="number" min="0" step="0.01" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="e.g. 200" data-testid="input-rule-limit" />
              <p className="text-xs text-muted-foreground">Smaller amounts run without asking and are logged.</p>
            </div>
          )}
          {mode === "needs_approval" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>If nobody answers in</Label>
                <Select value={minutes} onValueChange={setMinutes}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{ESCALATE_CHOICES.map((m) => <SelectItem key={m} value={String(m)}>{m < 60 ? `${m} minutes` : m < 1440 ? `${m / 60} hours` : "1 day"}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>…ask next</Label>
                <Select value={approver2} onValueChange={setApprover2}>
                  <SelectTrigger data-testid="select-rule-escalate"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Nobody (it expires, you are told)</SelectItem>
                    {members.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-rule">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RulesTab() {
  const { toast } = useToast();
  const { data: cat } = useQuery<{ data: Action[] }>({ queryKey: ["/api/approvals/catalog"] });
  const { data: pol } = useQuery<{ data: Rule[] }>({ queryKey: ["/api/approvals/policies"] });
  const { data: settings } = useQuery<{ data: { approvalWhatsapp: string | null } }>({ queryKey: ["/api/approvals/settings"] });
  // AGT-03: every kind of agent (voice, incoming, chatbots) can have its own rules.
  const { data: agentsRaw } = useQuery<any>({ queryKey: ["/api/approvals/agents"] });
  const { data: membersRaw } = useQuery<any>({ queryKey: ["/api/team/members"], retry: false });
  const [editing, setEditing] = useState<{ action: Action; rule: Partial<Rule> | null } | null>(null);
  const [search, setSearch] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => { if (settings && phone === null) setPhone(settings.data.approvalWhatsapp ?? ""); }, [settings, phone]);

  const agents = useMemo(() => {
    const list = Array.isArray(agentsRaw) ? agentsRaw : Array.isArray(agentsRaw?.data) ? agentsRaw.data : [];
    return list.filter((a: any) => a?.id).map((a: any) => ({ id: String(a.id), name: String(a.name ?? "Agent") }));
  }, [agentsRaw]);
  const members = useMemo(() => {
    const list = Array.isArray(membersRaw) ? membersRaw : Array.isArray(membersRaw?.data) ? membersRaw.data : [];
    return list.filter((m: any) => m?.id && m.status !== "suspended")
      .map((m: any) => ({ id: String(m.id), name: [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email || "Team member" }));
  }, [membersRaw]);
  const agentName = (id: string) => agents.find((a: { id: string }) => a.id === id)?.name ?? "an agent";

  const saveRule = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("PUT", "/api/approvals/policies", body)).json(),
    onSuccess: () => invalidateAll(),
    onError: (e) => toast({ title: "Could not save", description: errText(e), variant: "destructive" }),
  });
  const removeRule = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/approvals/policies/${id}`)).json(),
    onSuccess: () => invalidateAll(),
  });
  const savePhone = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/approvals/settings", { approvalWhatsapp: phone || null })).json(),
    onSuccess: () => { invalidateAll(); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Could not save", description: errText(e), variant: "destructive" }),
  });

  const actions = (cat?.data ?? []).filter((a) => !search || `${a.label} ${a.category} ${a.description}`.toLowerCase().includes(search.toLowerCase()));
  const rules = pol?.data ?? [];
  const byCategory = new Map<string, Action[]>();
  for (const a of actions) byCategory.set(a.category, [...(byCategory.get(a.category) ?? []), a]);

  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-4">
        <h3 className="font-medium">WhatsApp number for approvals</h3>
        <p className="text-sm text-muted-foreground">Requests arrive with Approve / Reject buttons (needs WhatsApp set up under Settings → Messaging). Email and this page always work.</p>
        <div className="flex max-w-md gap-2">
          <Input value={phone ?? ""} onChange={(e) => setPhone(e.target.value)} placeholder="+971501234567" data-testid="input-approval-whatsapp" />
          <Button onClick={() => savePhone.mutate()} disabled={savePhone.isPending} data-testid="button-save-approval-whatsapp">Save</Button>
        </div>
      </Card>

      {rules.some((r) => r.agentId) && (
        <Card className="space-y-2 p-4">
          <h3 className="font-medium">Agent-specific rules</h3>
          {rules.filter((r) => r.agentId).map((r) => {
            const a = cat?.data.find((x) => x.key === r.actionKey);
            return (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{a?.label ?? r.actionKey} · <span className="text-muted-foreground">{agentName(r.agentId!)}</span></span>
                <span className="flex items-center gap-2">
                  <Badge variant="outline">{MODE_LABEL[r.mode]}{r.autoApproveBelow != null ? ` · under ${r.autoApproveBelow} auto` : ""}</Badge>
                  <Button variant="ghost" size="icon" onClick={() => removeRule.mutate(r.id)} aria-label="Remove rule"><Trash2 className="h-4 w-4" /></Button>
                </span>
              </div>
            );
          })}
        </Card>
      )}

      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search actions" className="max-w-sm" />
      {[...byCategory.entries()].map(([category, list]) => (
        <Card key={category} className="p-4">
          <h3 className="mb-2 font-medium">{category}</h3>
          <ul className="divide-y divide-border">
            {list.map((a) => {
              const rule = rules.find((r) => r.actionKey === a.key && !r.agentId);
              const mode = rule?.mode ?? a.defaultMode;
              return (
                <li key={a.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid={`rule-row-${a.key}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{a.label}</span>
                      <Badge variant={RISK_VARIANT[a.risk]}>{a.risk} risk</Badge>
                      {rule?.autoApproveBelow != null && <Badge variant="secondary">auto under {rule.autoApproveBelow}</Badge>}
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">{a.description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Select value={mode} onValueChange={(m) => saveRule.mutate({ actionKey: a.key, mode: m, autoApproveBelow: rule?.autoApproveBelow ?? null, approvers: rule?.approvers ?? [], escalateAfterMinutes: rule?.escalateAfterMinutes ?? 60 })}>
                      <SelectTrigger className="w-[170px]" data-testid={`select-mode-${a.key}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{(Object.keys(MODE_LABEL) as Mode[]).map((m) => <SelectItem key={m} value={m}>{MODE_LABEL[m]}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button variant="outline" size="sm" onClick={() => setEditing({ action: a, rule: rule ?? null })} data-testid={`button-edit-rule-${a.key}`}>More</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      {editing && <RuleDialog action={editing.action} rule={editing.rule} agents={agents} members={members} onClose={() => setEditing(null)} />}
    </div>
  );
}

const OUTCOME_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  executed: "secondary", auto_approved: "secondary", approved: "default", requested: "outline", escalated: "outline",
  rejected: "destructive", denied: "destructive", expired: "destructive", failed: "destructive",
};

function AuditTab() {
  const [pages, setPages] = useState<string[]>([""]);
  return (
    <div className="space-y-2" data-testid="list-audit">
      {pages.map((before, i) => <AuditPage key={before || "first"} before={before} onMore={i === pages.length - 1 ? (c) => setPages((p) => [...p, c]) : undefined} />)}
    </div>
  );
}

function AuditPage({ before, onMore }: { before: string; onMore?: (cursor: string) => void }) {
  const { data, isLoading } = useQuery<{ data: AuditEntry[]; nextCursor: string | null }>({
    queryKey: [`/api/approvals/audit?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`],
  });
  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  const items = data?.data ?? [];
  if (!items.length && !before) return <EmptyState icon={History} title="No activity yet" description="Every approval and every AI action that changes something is recorded here." />;
  return (
    <>
      <Card className="divide-y divide-border">
        {items.map((e) => (
          <div key={e.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <span className="font-medium">{e.actionLabel}</span>
              <span className="text-muted-foreground"> · {e.actorLabel ?? e.actorType}</span>
              {typeof e.data?.title === "string" && <span className="text-muted-foreground"> · {e.data.title}</span>}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge variant={OUTCOME_VARIANT[e.outcome] ?? "outline"}>{e.outcome.replace("_", " ")}</Badge>
              <span className="text-xs text-muted-foreground">{new Date(e.createdAt).toLocaleString()}</span>
            </div>
          </div>
        ))}
      </Card>
      {data?.nextCursor && onMore && <Button variant="outline" onClick={() => onMore(data.nextCursor!)}>Load more</Button>}
    </>
  );
}

export default function ApprovalsPage() {
  const params = new URLSearchParams(useSearch());
  const highlightId = params.get("id");
  const { data: count } = useQuery<{ data: { pending: number } }>({ queryKey: ["/api/approvals/count"], refetchInterval: 15_000 });
  const pending = count?.data.pending ?? 0;
  return (
    <div className="space-y-6" data-testid="approvals-page">
      <PageHeader title="Approvals" description="What the AI may do on its own, and what waits for a person." icon={ShieldCheck} />
      <Tabs defaultValue="pending">
        <TabsList className="flex w-full flex-wrap justify-start sm:w-auto">
          <TabsTrigger value="pending" data-testid="tab-approvals-pending">Waiting{pending > 0 && <Badge className="ml-2">{pending}</Badge>}</TabsTrigger>
          <TabsTrigger value="history" data-testid="tab-approvals-history">History</TabsTrigger>
          <TabsTrigger value="rules" data-testid="tab-approvals-rules">Rules</TabsTrigger>
          <TabsTrigger value="agents" data-testid="tab-approvals-agents">Agent permissions</TabsTrigger>
          <TabsTrigger value="audit" data-testid="tab-approvals-audit">Activity log</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="mt-4"><RequestList status="pending" highlightId={highlightId} /></TabsContent>
        <TabsContent value="history" className="mt-4"><RequestList status="history" highlightId={highlightId} /></TabsContent>
        <TabsContent value="rules" className="mt-4"><RulesTab /></TabsContent>
        <TabsContent value="agents" className="mt-4"><AgentPermissions /></TabsContent>
        <TabsContent value="audit" className="mt-4"><AuditTab /></TabsContent>
      </Tabs>
    </div>
  );
}
