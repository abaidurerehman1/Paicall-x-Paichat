/**
 * AGT-06: /app/agents/:id/sandbox — test an agent without a phone call: chat with it in text (its real prompt,
 * first words and tools; tools mocked), run scenarios (an AI plays the customer, an AI evaluator checks the agent
 * against the playbook) and read the pass / fail report with reasons. Scenarios can run after every change.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { CheckCircle2, FlaskConical, Loader2, Play, Plus, RefreshCw, Send, Trash2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type Check = { check: string; pass: boolean; reason: string };
type RunRow = {
  id: string; agent_version: number | null; scenario_key: string; scenario_name: string; trigger: string; status: string;
  checks: Check[] | null; summary: string | null; transcript: Array<{ role: string; text: string }> | null; tool_calls: Array<{ name: string; args: unknown }> | null;
  error: string | null; created_at: string; finished_at: string | null;
};
type ScenarioView = { key: string; name: string; description: string; builtIn: boolean; expectations: string[]; expectedTools: string[]; latest: { status: string; summary: string | null; agent_version: number | null } | null };
type Sandbox = {
  agent: { id: string; name: string; engine: string; firstMessage: string | null; systemPrompt: string; tools: string[]; notes: string[] };
  version: number; autoRun: boolean; scenarios: ScenarioView[];
  /** The built-in scenarios used for this agent: chosen by the user, or automatically (industry, the agent's words). */
  scenarioSet: { id: string; auto: boolean; label: string };
  scenarioSets: Array<{ id: string; label: string }>;
};

const AUTOMATIC = "auto";
type Line = { role: "user" | "assistant"; text: string; tools?: Array<{ name: string; args: unknown; live: boolean }> };

const STATUS: Record<string, { label: string; variant: "default" | "destructive" | "outline" | "secondary" }> = {
  passed: { label: "Passed", variant: "default" }, failed: { label: "Failed", variant: "destructive" },
  error: { label: "Error", variant: "destructive" }, running: { label: "Running…", variant: "secondary" },
};

export default function AgentSandboxPage() {
  const { id } = useParams<{ id: string }>();
  const base = `/api/agent-sandbox/${id}`;
  const { data, isLoading, error } = useQuery<{ data: Sandbox }>({ queryKey: [base] });
  const s = data?.data;
  return (
    <div className="space-y-6 p-6" data-testid="agent-sandbox-page">
      <PageHeader title={s ? `Test: ${s.agent.name}` : "Agent test sandbox"} description="Chat with the agent and run test scenarios before it talks to customers. No calls are placed and no credits are used; nothing is booked or sent." icon={FlaskConical} />
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !s ? <p className="text-sm text-destructive">{errText(error)}</p> : (
        <>
          {s.agent.notes.map((n) => <p key={n} className="rounded-md bg-muted p-2 text-xs">{n}</p>)}
          <div className="grid gap-4 xl:grid-cols-2">
            <ChatCard agentId={id!} sandbox={s} />
            <ScenariosCard agentId={id!} sandbox={s} />
          </div>
          <RunsCard agentId={id!} />
          <details className="rounded-md border p-3 text-sm">
            <summary className="cursor-pointer font-medium">What the agent is given (prompt and tools)</summary>
            <p className="mt-2 text-xs text-muted-foreground">Tools: {s.agent.tools.join(", ") || "none"}</p>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs" data-testid="sandbox-prompt">{s.agent.systemPrompt}</pre>
          </details>
        </>
      )}
    </div>
  );
}

function ChatCard({ agentId, sandbox }: { agentId: string; sandbox: Sandbox }) {
  const { toast } = useToast();
  const start = (): Line[] => (sandbox.agent.firstMessage ? [{ role: "assistant", text: sandbox.agent.firstMessage }] : []);
  const [lines, setLines] = useState<Line[]>(start);
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement | null>(null);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "nearest" }); }, [lines.length]);
  const send = useMutation({
    mutationFn: async (history: Line[]) => (await apiRequest("POST", `/api/agent-sandbox/${agentId}/chat`, { history: history.map(({ role, text }) => ({ role, text })) })).json(),
    onSuccess: (r: { data: { reply: string; tools: Array<{ name: string; args: unknown; live: boolean }>; ended: boolean } }) => {
      setLines((l) => [...l, { role: "assistant", text: r.data.reply || (r.data.ended ? "(ends the call)" : "(no answer)"), tools: r.data.tools }]);
    },
    onError: (e) => toast({ title: "No answer", description: errText(e), variant: "destructive" }),
  });
  const submit = () => {
    const t = text.trim();
    if (!t || send.isPending) return;
    const next = [...lines, { role: "user" as const, text: t }];
    setLines(next);
    setText("");
    send.mutate(next);
  };
  return (
    <DataCard title="Chat with the agent" description="You are the customer. Same prompt, first words and tools as on a call; tools don't really run."
      actions={<Button size="sm" variant="ghost" onClick={() => setLines(start())} aria-label="Restart"><RefreshCw className="h-4 w-4" /></Button>}>
      <div className="space-y-3 text-sm">
        <div className="h-96 space-y-2 overflow-y-auto rounded-md border p-3" data-testid="sandbox-chat">
          {lines.map((l, i) => (
            <div key={i} className={`flex ${l.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-lg px-3 py-2 ${l.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"}`} data-testid={`chat-${l.role}`}>
                <p className="whitespace-pre-wrap">{l.text}</p>
                {!!l.tools?.length && (
                  <div className="mt-1 flex flex-wrap gap-1">{l.tools.map((t, j) => <Badge key={j} variant="outline" className="text-[10px]" title={JSON.stringify(t.args)} data-testid="chat-tool">{t.name}{t.live ? "" : " (test)"}</Badge>)}</div>
                )}
              </div>
            </div>
          ))}
          {send.isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <div ref={bottom} />
        </div>
        <div className="flex gap-2">
          <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="Type what the customer says…" data-testid="input-sandbox-message" />
          <Button onClick={submit} disabled={!text.trim() || send.isPending} aria-label="Send" data-testid="button-sandbox-send"><Send className="h-4 w-4" /></Button>
        </div>
      </div>
    </DataCard>
  );
}

function ScenariosCard({ agentId, sandbox }: { agentId: string; sandbox: Sandbox }) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const refresh = () => { queryClient.invalidateQueries({ queryKey: [`/api/agent-sandbox/${agentId}`] }); queryClient.invalidateQueries({ queryKey: [`/api/agent-sandbox/${agentId}/runs`] }); };
  const run = useMutation({
    mutationFn: async (keys: string[] | null) => (await apiRequest("POST", `/api/agent-sandbox/${agentId}/run`, { keys })).json(),
    onSuccess: (r: { data: { started: number } }) => { refresh(); toast({ title: `Running ${r.data.started} scenario${r.data.started === 1 ? "" : "s"}`, description: "Each takes about half a minute." }); },
    onError: (e) => toast({ title: "Not started", description: errText(e), variant: "destructive" }),
  });
  const settings = useMutation({
    mutationFn: async (body: { autoRun?: boolean; scenarioSet?: string | null }) => (await apiRequest("PUT", `/api/agent-sandbox/${agentId}/settings`, body)).json(),
    onSuccess: refresh,
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (key: string) => (await apiRequest("DELETE", `/api/agent-sandbox/scenarios/${key.replace("custom:", "")}`)).json(),
    onSuccess: refresh,
  });
  return (
    <DataCard title="Scenarios" description={`Each run is checked against the agent's playbook and the scenario's expectations. Results are kept per agent version (now v${sandbox.version}).`}
      actions={<Button size="sm" onClick={() => run.mutate(null)} disabled={run.isPending} data-testid="button-run-all"><Play className="mr-1 h-4 w-4" />Run all</Button>}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="scenario-set" className="text-sm">Scenarios for</Label>
          <Select value={sandbox.scenarioSet.auto ? AUTOMATIC : sandbox.scenarioSet.id}
            onValueChange={(v) => settings.mutate({ scenarioSet: v === AUTOMATIC ? null : v })}>
            <SelectTrigger id="scenario-set" className="h-8 w-auto min-w-[220px]" data-testid="select-scenario-set"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTOMATIC}>Automatic ({sandbox.scenarioSets.find((x) => x.id === sandbox.scenarioSet.id)?.label ?? sandbox.scenarioSet.label})</SelectItem>
              {sandbox.scenarioSets.map((x) => <SelectItem key={x.id} value={x.id} data-testid={`scenario-set-${x.id}`}>{x.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <label className="flex items-center gap-2"><Switch checked={sandbox.autoRun} onCheckedChange={(v) => settings.mutate({ autoRun: v })} data-testid="switch-auto-run" />Run every scenario again after each change to the agent</label>
        <div className="divide-y rounded-md border" data-testid="scenario-list">
          {sandbox.scenarios.map((sc) => (
            <div key={sc.key} className="flex items-start gap-2 p-2" data-testid={`scenario-${sc.key}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-medium">{sc.name}{!sc.builtIn && <Badge variant="outline">Yours</Badge>}</div>
                <div className="text-xs text-muted-foreground">{sc.description}</div>
                {sc.latest && <div className="mt-1 text-xs">{sc.latest.summary}</div>}
              </div>
              {sc.latest && <Badge variant={STATUS[sc.latest.status]?.variant ?? "outline"} data-testid={`scenario-status-${sc.key}`}>{STATUS[sc.latest.status]?.label ?? sc.latest.status}{sc.latest.agent_version ? ` · v${sc.latest.agent_version}` : ""}</Badge>}
              <Button size="sm" variant="ghost" onClick={() => run.mutate([sc.key])} disabled={run.isPending} aria-label={`Run ${sc.name}`}><Play className="h-4 w-4" /></Button>
              {!sc.builtIn && <Button size="sm" variant="ghost" onClick={() => remove.mutate(sc.key)} aria-label="Delete scenario"><Trash2 className="h-4 w-4" /></Button>}
            </div>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="button-add-scenario"><Plus className="mr-1 h-4 w-4" />Your own scenario</Button>
      </div>
      {adding && <ScenarioDialog tools={sandbox.agent.tools} onClose={() => { setAdding(false); refresh(); }} />}
    </DataCard>
  );
}

function ScenarioDialog({ tools, onClose }: { tools: string[]; onClose: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ name: "", persona: "", opening: "", expectations: "", expectedTools: [] as string[] });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/agent-sandbox/scenarios", { ...f, expectations: f.expectations.split("\n") })).json(),
    onSuccess: () => { toast({ title: "Scenario added (for all your agents)" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="scenario-dialog">
        <DialogHeader><DialogTitle>Your own scenario</DialogTitle><DialogDescription>An AI plays this customer; the evaluator checks each expectation.</DialogDescription></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1"><Label>Name</Label><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Asks about the payment plan" data-testid="input-scenario-name" /></div>
          <div className="space-y-1"><Label>Who the customer is</Label><Textarea rows={3} value={f.persona} onChange={(e) => setF({ ...f, persona: e.target.value })} placeholder="A first-time buyer who wants to know the down payment and monthly instalments." data-testid="input-scenario-persona" /></div>
          <div className="space-y-1"><Label>Their first words (optional)</Label><Input value={f.opening} onChange={(e) => setF({ ...f, opening: e.target.value })} /></div>
          <div className="space-y-1"><Label>What the agent must do (one per line)</Label><Textarea rows={3} value={f.expectations} onChange={(e) => setF({ ...f, expectations: e.target.value })} placeholder={"Explains the 10% down payment\nOffers to send the brochure"} data-testid="input-scenario-expectations" /></div>
          {tools.length > 0 && (
            <div className="space-y-1"><Label>Must use one of these tools (optional)</Label>
              <div className="flex flex-wrap gap-2">{tools.map((t) => (
                <label key={t} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={f.expectedTools.includes(t)} onChange={(e) => setF({ ...f, expectedTools: e.target.checked ? [...f.expectedTools, t] : f.expectedTools.filter((x) => x !== t) })} />{t}</label>
              ))}</div>
            </div>
          )}
        </div>
        <DialogFooter><Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-scenario">Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RunsCard({ agentId }: { agentId: string }) {
  const { data } = useQuery<{ data: { running: boolean; runs: RunRow[] } }>({
    queryKey: [`/api/agent-sandbox/${agentId}/runs`],
    refetchInterval: (q) => ((q.state.data as any)?.data?.running || (q.state.data as any)?.data?.runs?.some((r: RunRow) => r.status === "running") ? 3000 : false),
  });
  const wasRunning = useRef(false);
  useEffect(() => {
    const running = !!data?.data.running;
    if (wasRunning.current && !running) queryClient.invalidateQueries({ queryKey: [`/api/agent-sandbox/${agentId}`] });
    wasRunning.current = running;
  }, [data?.data.running, agentId]);
  const rows = data?.data.runs ?? [];
  return (
    <DataCard title="Report" description="Every run: pass or fail, each check with its reason, the conversation and the tools used.">
      {!rows.length ? <p className="text-sm text-muted-foreground">No runs yet. Run a scenario above.</p> : (
        <div className="space-y-2" data-testid="runs">
          {rows.map((r) => (
            <details key={r.id} className="rounded-md border p-2 text-sm" data-testid={`run-${r.scenario_key}`}>
              <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                <Badge variant={STATUS[r.status]?.variant ?? "outline"}>{STATUS[r.status]?.label ?? r.status}</Badge>
                <span className="font-medium">{r.scenario_name}</span>
                {r.agent_version && <span className="text-xs text-muted-foreground">v{r.agent_version}</span>}
                {r.trigger === "change" && <Badge variant="outline">after a change</Badge>}
                <span className="ml-auto text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
              </summary>
              <div className="mt-2 space-y-2">
                {r.summary && <p className="text-xs">{r.summary}</p>}
                {r.error && <p className="text-xs text-destructive">{r.error}</p>}
                <ul className="space-y-1" data-testid="run-checks">
                  {(r.checks ?? []).map((c, i) => (
                    <li key={i} className="flex gap-2 text-xs">
                      {c.pass ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />}
                      <span><span className="font-medium">{c.check}</span>: {c.reason}</span>
                    </li>
                  ))}
                </ul>
                {!!r.tool_calls?.length && <p className="text-xs text-muted-foreground">Tools: {r.tool_calls.map((t) => t.name).join(", ")}</p>}
                <div className="max-h-64 space-y-1 overflow-y-auto rounded bg-muted p-2 text-xs">
                  {(r.transcript ?? []).map((t, i) => <p key={i}><span className="font-medium">{t.role === "assistant" ? "Agent" : "Customer"}:</span> {t.text}</p>)}
                </div>
              </div>
            </details>
          ))}
        </div>
      )}
    </DataCard>
  );
}
