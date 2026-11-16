/**
 * CAL-12 on a campaign: A/B variants (another agent and/or first message and script, each with a share of the
 * contacts), their results side by side with a significance hint, and applying the winner to the rest.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FlaskConical, Loader2, Plus, Trash2, Trophy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { MAX_VARIANTS, type Verdict } from "@shared/ab-testing";
import type { Costs, Funnel } from "@shared/campaign-analytics";
import { useConfirm } from "@/components/ui/confirm";

type Variant = { id?: string; name: string; agentId: string; agentName?: string | null; firstMessage: string | null; instructions: string | null; weight: number; status?: "active" | "stopped" | "winner"; contacts?: number };
type VariantsResponse = { supported: boolean; campaignAgentId: string; variants: Variant[] };
type Result = Variant & { id: string; funnel: Funnel; costs: Costs; connectRate: number | null; successRate: number | null; appointmentRate: number | null };
type Agent = { id: string; name: string; telephonyProvider?: string | null };

const refresh = (id: string) => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`/api/campaigns/${id}`) });
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

export function CampaignVariants({ campaignId }: { campaignId: string }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const key = `/api/campaigns/${campaignId}/variants`;
  const { data } = useQuery<{ data: VariantsResponse }>({ queryKey: [key], staleTime: 0 });
  const { data: agentsRaw } = useQuery<Agent[]>({ queryKey: ["/api/agents"] });
  const [draft, setDraft] = useState<Variant[] | null>(null);
  useEffect(() => { if (data?.data && draft === null) setDraft(data.data.variants.map((v) => ({ ...v }))); }, [data?.data, draft]);

  const save = useMutation({
    mutationFn: async (variants: Variant[]) => (await apiRequest("PUT", key, { variants: variants.map(({ id, name, agentId, firstMessage, instructions, weight }) => ({ id, name, agentId, firstMessage, instructions, weight })) })).json(),
    onSuccess: (r: { data: VariantsResponse }) => { setDraft(r.data.variants); refresh(campaignId); toast({ title: r.data.variants.length ? "A/B test saved: contacts split by the shares" : "A/B test switched off" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const stop = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${key}/stop`)).json(),
    onSuccess: (r: { data: VariantsResponse }) => { setDraft(r.data.variants); refresh(campaignId); toast({ title: "Test ended: everyone not called yet goes back to the campaign's agent" }); },
    onError: (e) => toast({ title: "Not stopped", description: errText(e), variant: "destructive" }),
  });

  if (!data?.data || draft === null) return <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const { supported, campaignAgentId } = data.data;
  const provider = (agentsRaw ?? []).find((a) => a.id === campaignAgentId)?.telephonyProvider ?? null;
  const agents = (agentsRaw ?? []).filter((a) => !provider || a.telephonyProvider === provider);
  const running = data.data.variants.some((v) => v.status !== "stopped");
  const total = draft.reduce((s, v) => s + (Number(v.weight) || 0), 0) || 1;
  const set = (i: number, patch: Partial<Variant>) => setDraft(draft.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const start = () => setDraft([
    { name: "A", agentId: campaignAgentId, firstMessage: null, instructions: null, weight: 50 },
    { name: "B", agentId: campaignAgentId, firstMessage: null, instructions: null, weight: 50 },
  ]);

  return (
    <div className="space-y-4" data-testid="campaign-variants">
      <DataCard icon={FlaskConical} title="A/B test" description="Call part of the contacts with another agent or script and see which one converts better.">
        {!supported ? (
          <p className="text-sm text-muted-foreground">A/B testing needs a Plivo or Twilio + OpenAI agent on this campaign (ElevenLabs runs its batches with one agent).</p>
        ) : !draft.length ? (
          <div className="space-y-2 text-sm">
            <p className="text-muted-foreground">No test on this campaign. Variants can use another agent, or the same agent with a different first message or script.</p>
            <Button size="sm" onClick={start} data-testid="button-start-ab"><Plus className="mr-1 h-4 w-4" />Set up an A/B test</Button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="grid gap-3 lg:grid-cols-2">
              {draft.map((v, i) => (
                <div key={v.id ?? `new-${i}`} className="space-y-2 rounded-md border p-3" data-testid={`variant-${i}`}>
                  <div className="flex items-center gap-2">
                    <Input value={v.name} onChange={(e) => set(i, { name: e.target.value })} className="w-28 font-medium" maxLength={40} data-testid={`variant-name-${i}`} />
                    {v.status && v.status !== "active" && <Badge variant={v.status === "winner" ? "default" : "outline"}>{v.status === "winner" ? "Winner" : "Stopped"}</Badge>}
                    {v.contacts !== undefined && <span className="text-xs text-muted-foreground">{v.contacts} contacts</span>}
                    <Button size="sm" variant="ghost" className="ml-auto" aria-label="Remove variant" disabled={draft.length <= 2}
                      onClick={() => setDraft(draft.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                  <div className="grid grid-cols-[1fr_7rem] gap-2">
                    <div className="space-y-1"><Label className="text-xs">Agent</Label>
                      <Select value={v.agentId} onValueChange={(agentId) => set(i, { agentId })}>
                        <SelectTrigger data-testid={`variant-agent-${i}`}><SelectValue placeholder="Choose an agent" /></SelectTrigger>
                        <SelectContent>{agents.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1"><Label className="text-xs">Share ({Math.round(((Number(v.weight) || 0) / total) * 100)}%)</Label>
                      <Input type="number" min={1} max={100} value={v.weight} onChange={(e) => set(i, { weight: Number(e.target.value) })} data-testid={`variant-weight-${i}`} />
                    </div>
                  </div>
                  <div className="space-y-1"><Label className="text-xs">First message (empty = the agent's)</Label>
                    <Textarea rows={2} value={v.firstMessage ?? ""} onChange={(e) => set(i, { firstMessage: e.target.value || null })} placeholder="Hi {{first_name}}, …" data-testid={`variant-first-${i}`} />
                  </div>
                  <div className="space-y-1"><Label className="text-xs">Script: added to the agent's instructions (optional)</Label>
                    <Textarea rows={3} value={v.instructions ?? ""} onChange={(e) => set(i, { instructions: e.target.value || null })} placeholder="Lead with the payment plan (10% down) before the location." data-testid={`variant-script-${i}`} />
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.length < MAX_VARIANTS && <Button size="sm" variant="outline" data-testid="button-add-variant"
                onClick={() => setDraft([...draft, { name: String.fromCharCode(65 + draft.length), agentId: campaignAgentId, firstMessage: null, instructions: null, weight: 50 }])}><Plus className="mr-1 h-4 w-4" />Add variant</Button>}
              <Button size="sm" onClick={() => save.mutate(draft)} disabled={save.isPending} data-testid="button-save-variants">{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save and split contacts</Button>
              {running && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "End the test?", description: "Everyone not called yet goes back to the campaign's agent. Results are kept.", confirmLabel: "End test" })) stop.mutate(); }} data-testid="button-stop-ab">End test</Button>}
              {!data.data.variants.length && <Button size="sm" variant="ghost" onClick={() => setDraft([])}>Cancel</Button>}
            </div>
            <p className="text-xs text-muted-foreground">Contacts not called yet are split again when you save. The split follows the shares exactly (e.g. 70/30 of 100 contacts = 70 and 30).</p>
          </div>
        )}
      </DataCard>
      {data.data.variants.length > 0 && <Results campaignId={campaignId} />}
    </div>
  );
}

function Results({ campaignId }: { campaignId: string }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const key = `/api/campaigns/${campaignId}/variants/results`;
  const { data } = useQuery<{ data: { variants: Result[]; verdict: Verdict } }>({ queryKey: [key], staleTime: 0, refetchInterval: 30_000 });
  const winner = useMutation({
    mutationFn: async (variantId: string) => (await apiRequest("POST", `/api/campaigns/${campaignId}/variants/winner`, { variantId })).json(),
    onSuccess: (r: { data: { moved: number } }) => { refresh(campaignId); toast({ title: "Winner applied", description: `${r.data.moved} contacts not finished yet will be called with it.` }); },
    onError: (e) => toast({ title: "Not applied", description: errText(e), variant: "destructive" }),
  });
  if (!data?.data) return null;
  const { variants, verdict } = data.data;
  const leader = "leaderId" in verdict ? verdict.leaderId : null;
  const rows: Array<[string, (v: Result) => string]> = [
    ["Contacts", (v) => String(v.contacts ?? 0)],
    ["Dialed", (v) => String(v.funnel.dialed)],
    ["Connected", (v) => `${v.funnel.connected} (${pct(v.connectRate)})`],
    ["Interested", (v) => `${v.funnel.interested} (${pct(v.successRate)} of connected)`],
    ["Appointments", (v) => `${v.funnel.appointments} (${pct(v.appointmentRate)} of connected)`],
    ["Credits", (v) => String(v.costs.credits)],
    ["Credits per appointment", (v) => (v.costs.perAppointment === null ? "—" : String(v.costs.perAppointment))],
  ];
  return (
    <DataCard icon={Trophy} title="Results per variant" description="Interested per connected call decides the winner.">
      <div className="space-y-3 text-sm">
        <div className={`rounded-md border p-2 ${verdict.kind === "winner" ? "border-emerald-500/50 bg-emerald-500/10" : "bg-muted/40"}`} data-testid="ab-verdict">{verdict.text}</div>
        <div className="overflow-x-auto">
          <table className="w-full" data-testid="ab-results">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="p-2" />{variants.map((v) => (
                <th key={v.id} className="p-2">
                  <div className="flex items-center gap-1 text-sm text-foreground">{v.name}{v.id === leader && <Trophy className="h-4 w-4 text-amber-500" />}{v.status === "winner" && <Badge>Winner</Badge>}</div>
                  <div className="font-normal">{v.agentName}</div>
                </th>
              ))}</tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(([label, f]) => (
                <tr key={label}><td className="p-2 text-muted-foreground">{label}</td>{variants.map((v) => <td key={v.id} className="p-2">{f(v)}</td>)}</tr>
              ))}
              <tr>
                <td />
                {variants.map((v) => (
                  <td key={v.id} className="p-2">
                    {v.status !== "winner" && <Button size="sm" variant={v.id === leader ? "default" : "outline"} disabled={winner.isPending} data-testid={`button-winner-${v.name}`}
                      onClick={async () => { if (await confirm({ title: `Use ${v.name} for the rest of the campaign?`, description: "The other variants stop.", confirmLabel: `Use ${v.name}` })) winner.mutate(v.id); }}>Use for the rest</Button>}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </DataCard>
  );
}
