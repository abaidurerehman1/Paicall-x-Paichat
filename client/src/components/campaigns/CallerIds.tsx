/**
 * CAL-13: a campaign's caller IDs (the pool it rotates through, local presence, skipping flagged numbers) and the
 * account's number health (answer rate per caller ID against the average, flagged numbers, registration guidance).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, PhoneCall, RefreshCw, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import type { NumberPool } from "@shared/caller-id";

type PoolNumber = { id: string; phone: string; name: string | null; country: string | null; flagged: boolean; reason: string | null; dialed: number; answered: number; averageRate: number | null };
type PoolResponse = { supported: boolean; pool: NumberPool; numbers: PoolNumber[]; defaultNumberId: string | null };
type Health = {
  windowDays: number;
  numbers: Array<{ phone: string; name: string | null; country: string | null; dialed: number; answered: number; rate: number | null; averageRate: number | null; flagged: boolean; reason: string | null; guidance: string }>;
};

const rate = (n: PoolNumber) => (n.dialed ? `${Math.round((n.answered / n.dialed) * 100)}% answered (${n.dialed} calls)` : "no calls yet");

export function CallerIdCard({ campaignId }: { campaignId: string }) {
  const { toast } = useToast();
  const key = `/api/campaigns/${campaignId}/number-pool`;
  const { data } = useQuery<{ data: PoolResponse }>({ queryKey: [key], staleTime: 0 });
  const [p, setP] = useState<NumberPool | null>(null);
  useEffect(() => { if (data?.data && !p) setP(data.data.pool); }, [data?.data, p]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key, p)).json(),
    onSuccess: (r: { data: PoolResponse }) => { setP(r.data.pool); queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: r.data.pool.enabled ? "The campaign rotates its numbers" : "Caller IDs saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!data?.data || !p) return null;
  const { supported, numbers, defaultNumberId } = data.data;
  const toggle = (id: string, on: boolean) => setP({ ...p, numberIds: on ? [...p.numberIds, id] : p.numberIds.filter((x) => x !== id) });
  return (
    <DataCard icon={PhoneCall} title="Caller IDs" description="Rotate several numbers and call from the one closest to each contact (local presence), to keep answer rates up.">
      <div className="space-y-3 text-sm" data-testid="caller-ids">
        {!supported ? (
          <p className="text-muted-foreground">Number rotation needs a Plivo or Twilio + OpenAI agent (ElevenLabs dials a batch from one number).</p>
        ) : numbers.length < 2 ? (
          <p className="text-muted-foreground">Rotation needs at least 2 numbers of this calling engine on the account (Phone numbers).</p>
        ) : (
          <>
            <label className="flex items-center gap-2"><Switch checked={p.enabled} onCheckedChange={(v) => setP({ ...p, enabled: v, numberIds: v && !p.numberIds.length ? numbers.map((n) => n.id) : p.numberIds })} data-testid="switch-pool" />Rotate through these numbers</label>
            <div className="divide-y rounded-md border" data-testid="pool-numbers">
              {numbers.map((n) => (
                <label key={n.id} className="flex items-center gap-3 p-2" data-testid={`pool-number-${n.phone}`}>
                  <Checkbox checked={p.numberIds.includes(n.id)} disabled={!p.enabled} onCheckedChange={(v) => toggle(n.id, !!v)} />
                  <span className="font-mono">{n.phone}</span>
                  {n.name && <span className="text-muted-foreground">{n.name}</span>}
                  {n.id === defaultNumberId && <Badge variant="outline">Campaign's number</Badge>}
                  <span className="ml-auto text-xs text-muted-foreground">{rate(n)}</span>
                  {n.flagged && <Badge variant="destructive" title={n.reason ?? undefined}><AlertTriangle className="mr-1 h-3 w-3" />Low answer rate</Badge>}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2"><Switch checked={p.localPresence} disabled={!p.enabled} onCheckedChange={(v) => setP({ ...p, localPresence: v })} />Local presence: call from the number closest to the contact's (country, area code)</label>
              <label className="flex items-center gap-2"><Switch checked={p.skipFlagged} disabled={!p.enabled} onCheckedChange={(v) => setP({ ...p, skipFlagged: v })} />Skip numbers flagged for a low answer rate</label>
            </div>
            <p className="text-xs text-muted-foreground">Each call uses the least-used number today among the closest ones. "Per caller ID per day" (above) applies to every number; the campaign waits only when all of them reached it.</p>
          </>
        )}
        {supported && numbers.length >= 2 && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-pool">Save</Button>}
      </div>
    </DataCard>
  );
}

export function NumberHealthCard() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Health }>({ queryKey: ["/api/caller-ids/health"] });
  const check = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/caller-ids/health/check")).json(),
    onSuccess: (r) => { queryClient.setQueryData(["/api/caller-ids/health"], r); toast({ title: "Number health checked" }); },
    onError: (e) => toast({ title: "Not checked", description: errText(e), variant: "destructive" }),
  });
  const rows = data?.data.numbers ?? [];
  return (
    <DataCard icon={ShieldAlert} title="Number health" description={`Answer rate of each caller ID over the last ${data?.data.windowDays ?? 7} days, against your average. A number answering at less than half the average is flagged: it may be labelled as spam.`}
      actions={<Button size="sm" variant="outline" onClick={() => check.mutate()} disabled={check.isPending} data-testid="button-check-health">{check.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Check now</Button>}>
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : !rows.length ? (
        <p className="text-sm text-muted-foreground">No outbound calls in this period yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="number-health">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Number</th><th className="p-2 text-right">Calls</th><th className="p-2 text-right">Answered</th><th className="p-2">Status</th></tr></thead>
            <tbody className="divide-y">
              {rows.map((n) => (
                <tr key={n.phone} data-testid={`health-${n.phone}`}>
                  <td className="p-2"><div className="font-mono">{n.phone}</div>{n.name && <div className="text-xs text-muted-foreground">{n.name}</div>}</td>
                  <td className="p-2 text-right">{n.dialed}</td>
                  <td className="p-2 text-right">{n.rate === null ? "—" : `${n.rate}%`}<div className="text-xs text-muted-foreground">avg {n.averageRate === null ? "—" : `${n.averageRate}%`}</div></td>
                  <td className="max-w-md p-2">
                    {n.flagged ? (
                      <div className="space-y-1"><Badge variant="destructive"><AlertTriangle className="mr-1 h-3 w-3" />Flagged</Badge><p className="text-xs">{n.reason}</p><p className="text-xs text-muted-foreground">{n.guidance}</p></div>
                    ) : n.dialed < 20 ? <span className="text-xs text-muted-foreground">Needs 20 calls to judge</span> : <Badge variant="outline">Healthy</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DataCard>
  );
}
