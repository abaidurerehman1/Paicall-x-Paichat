/**
 * AGT-03: Approvals → Agent permissions — per agent (voice agent, incoming agent, chatbot), what each action does:
 * account default, Off, Needs approval or Autonomous (with a daily limit, or an auto-approve amount), saved at once
 * for the next action. Voice agents: changes are versioned, and the agent (with this matrix) can be exported and
 * imported.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { invalidateAgentsAndNumbers } from "@/lib/agent-number-lists";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type Mode = "autonomous" | "needs_approval" | "forbidden";
type Choice = Mode | "inherit";
type Agent = { id: string; name: string; kind: "voice_agent" | "incoming_agent" | "chatbot" };
type Row = {
  actionKey: string; label: string; description: string; category: string; risk: string; hasAmount: boolean;
  own: { mode: Mode; dailyLimit: number | null; autoApproveBelow: number | null } | null;
  effective: { mode: Mode; scope: "agent" | "account" | "default"; dailyLimit: number | null };
};
type Draft = Record<string, { mode: Choice; dailyLimit: string; autoApproveBelow: string }>;

const KIND_LABEL: Record<Agent["kind"], string> = { voice_agent: "Voice agent", incoming_agent: "Incoming agent", chatbot: "Chatbot" };
const MODE_LABEL: Record<Mode, string> = { forbidden: "Off", needs_approval: "Needs approval", autonomous: "Autonomous" };
const CHOICES: Choice[] = ["inherit", "forbidden", "needs_approval", "autonomous"];

function draftOf(rows: Row[]): Draft {
  return Object.fromEntries(rows.map((r) => [r.actionKey, {
    mode: r.own?.mode ?? "inherit", dailyLimit: r.own?.dailyLimit != null ? String(r.own.dailyLimit) : "", autoApproveBelow: r.own?.autoApproveBelow != null ? String(r.own.autoApproveBelow) : "",
  }]));
}

export function AgentPermissions() {
  const { toast } = useToast();
  const { data: agents } = useQuery<{ data: Agent[] }>({ queryKey: ["/api/approvals/agents"], staleTime: 0 });
  const [agentId, setAgentId] = useState<string>("");
  useEffect(() => { if (!agentId && agents?.data[0]) setAgentId(agents.data[0].id); }, [agents, agentId]);
  const key = `/api/approvals/agents/${agentId}/matrix`;
  const { data } = useQuery<{ data: { agent: Agent; rows: Row[] } }>({ queryKey: [key], enabled: Boolean(agentId), staleTime: 0 });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => { if (data?.data) setDraft(draftOf(data.data.rows)); }, [data]);
  const agent = agents?.data.find((a) => a.id === agentId);
  const dirty = useMemo(() => data?.data && draft && JSON.stringify(draftOf(data.data.rows)) !== JSON.stringify(draft), [data, draft]);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key, {
      rows: Object.entries(draft ?? {}).map(([actionKey, d]) => ({
        actionKey, mode: d.mode, dailyLimit: d.mode === "autonomous" && d.dailyLimit ? Number(d.dailyLimit) : null,
        autoApproveBelow: d.mode === "needs_approval" && d.autoApproveBelow ? Number(d.autoApproveBelow) : null,
      })),
    })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/approvals") }); toast({ title: "Permissions saved", description: "They apply to the agent's next action." }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });

  const exportAgent = async () => {
    try {
      const res = await apiRequest("GET", `/api/approvals/agents/${agentId}/export`);
      const blob = new Blob([JSON.stringify(await res.json(), null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `agent-${(agent?.name ?? "export").replace(/[^\w-]+/g, "_")}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast({ title: "Not exported", description: errText(e), variant: "destructive" });
    }
  };
  const importAgent = useMutation({
    mutationFn: async (file: File) => {
      const parsed = JSON.parse(await file.text());
      const { data: bundle } = await (await apiRequest("POST", "/api/approvals/agents/import/check", parsed)).json();
      // The agent is created like any new agent (validation, voice set-up), then gets the exported permissions.
      const created = await (await apiRequest("POST", "/api/agents", { ...bundle.agent, name: `${bundle.agent.name} (imported)` })).json();
      const id = created?.id ?? created?.data?.id;
      if (!id) throw new Error("The agent was not created");
      if (bundle.permissions.length) await apiRequest("PUT", `/api/approvals/agents/${id}/matrix`, { rows: bundle.permissions });
      return id as string;
    },
    onSuccess: (id) => {
      queryClient.invalidateQueries({ predicate: (q) => /\/api\/(approvals|agents)/.test(String(q.queryKey[0])) });
      invalidateAgentsAndNumbers();
      setAgentId(id);
      toast({ title: "Agent imported", description: "Its settings and permissions were copied. Check its phone number and knowledge base." });
    },
    onError: (e) => toast({ title: "Not imported", description: e instanceof SyntaxError ? "That file is not valid JSON" : errText(e), variant: "destructive" }),
  });

  const rows = data?.data.rows ?? [];
  const categories = [...new Set(rows.map((r) => r.category))];
  return (
    <div className="space-y-4" data-testid="agent-permissions">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <Select value={agentId || undefined} onValueChange={(v) => { setAgentId(v); setDraft(null); }}>
          <SelectTrigger className="w-72" data-testid="select-permissions-agent"><SelectValue placeholder="Choose an agent" /></SelectTrigger>
          <SelectContent>{agents?.data.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} · {KIND_LABEL[a.kind]}</SelectItem>)}</SelectContent>
        </Select>
        <span className="flex-1 text-sm text-muted-foreground">What this agent may do on its own. "Account default" follows the Rules tab. Changes apply to its next action.</span>
        {agent?.kind === "voice_agent" && <Button variant="outline" size="sm" onClick={exportAgent} data-testid="button-export-agent"><Download className="h-4 w-4 mr-1" />Export agent</Button>}
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={importAgent.isPending} data-testid="button-import-agent"><Upload className="h-4 w-4 mr-1" />Import agent</Button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" data-testid="input-import-agent"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) importAgent.mutate(f); e.target.value = ""; }} />
      </Card>

      {draft && categories.map((cat) => (
        <Card key={cat} className="overflow-x-auto p-0">
          <div className="border-b bg-muted/40 px-4 py-2 text-sm font-semibold">{cat}</div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="p-2 pl-4">Action</th>{CHOICES.map((c) => <th key={c} className="p-2 text-center">{c === "inherit" ? "Account default" : MODE_LABEL[c]}</th>)}<th className="p-2">Limit</th></tr>
            </thead>
            <tbody>
              {rows.filter((r) => r.category === cat).map((r) => {
                const d = draft[r.actionKey];
                const set = (patch: Partial<Draft[string]>) => setDraft({ ...draft, [r.actionKey]: { ...d, ...patch } });
                return (
                  <tr key={r.actionKey} className="border-t" data-testid={`perm-row-${r.actionKey}`}>
                    <td className="p-2 pl-4">
                      <div className="font-medium">{r.label} {r.risk === "high" && <Badge variant="destructive" className="ml-1">high risk</Badge>}</div>
                      <div className="text-xs text-muted-foreground">{r.description}</div>
                    </td>
                    {CHOICES.map((c) => (
                      <td key={c} className="p-2 text-center">
                        <input type="radio" name={`perm-${r.actionKey}`} checked={d.mode === c} onChange={() => set({ mode: c })} aria-label={`${r.label}: ${c}`}
                          data-testid={`perm-${r.actionKey}-${c}`} />
                        {c === "inherit" && d.mode === "inherit" && <div className="text-[10px] text-muted-foreground">{MODE_LABEL[r.effective.mode]}</div>}
                      </td>
                    ))}
                    <td className="p-2">
                      {d.mode === "autonomous" && (
                        <Input type="number" min={1} className="h-8 w-28" placeholder="max / day" value={d.dailyLimit} onChange={(e) => set({ dailyLimit: e.target.value })} data-testid={`perm-limit-${r.actionKey}`} />
                      )}
                      {d.mode === "needs_approval" && r.hasAmount && (
                        <Input type="number" min={1} className="h-8 w-28" placeholder="auto below" value={d.autoApproveBelow} onChange={(e) => set({ autoApproveBelow: e.target.value })} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ))}
      {draft && (
        <div className="flex justify-end gap-2">
          {dirty && <Button variant="ghost" onClick={() => data && setDraft(draftOf(data.data.rows))}>Discard</Button>}
          <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending} data-testid="button-save-permissions">Save permissions</Button>
        </div>
      )}
      {agents && !agents.data.length && <p className="text-sm text-muted-foreground">No agents or chatbots yet.</p>}
    </div>
  );
}
