/**
 * HHO-14 on the property page: its smart lock — battery and status, every door code (a guest's for
 * their stay, a supplier's for the visit, one-off ones) with its window and state, recent lock
 * events. The test lock can be tried with a code and made to report events.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Battery, Eye, KeyRound, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH } from "@/components/holiday-homes/shared";

type Code = { id: string; kind: string; label: string; code: string | null; startsAt: string; endsAt: string; status: string; state: string; error: string | null };
type Lock = {
  id: string; provider: string; name: string; externalId: string | null; batteryLevel: number | null; online: boolean; batteryTaskId: string | null;
  codes: Code[]; events: Array<{ id: string; type: string; data: Record<string, any>; created_at: string }>;
};

const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const STATE_TONE: Record<string, "default" | "secondary" | "outline" | "destructive"> = { active: "default", scheduled: "secondary", expired: "outline", revoked: "outline", failed: "destructive" };
const KIND: Record<string, string> = { reservation: "Guest", supplier: "Supplier", manual: "One-off" };
const EVENT: Record<string, (d: Record<string, any>) => string> = {
  battery: (d) => `Battery ${d.level}%`, failed_attempts: (d) => `${d.count} wrong codes`, offline: () => "Went offline", online: () => "Back online",
  code_used: (d) => `Opened with ${d.label ?? "a code"}`, code_rejected: () => "Wrong code entered",
};

export function SmartLockCard({ propertyId }: { propertyId: string }) {
  const { toast } = useToast();
  const key = [`${HH}/properties/${propertyId}/locks`];
  const { data, isLoading } = useQuery<{ data: Lock[] }>({ queryKey: key, refetchInterval: 30_000 });
  const lock = data?.data[0];
  const [name, setName] = useState("Front door");
  const [shown, setShown] = useState<Record<string, string>>({});
  const [tryCode, setTryCode] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const fail = (title: string) => (e: unknown) => toast({ title, description: errText(e), variant: "destructive" });

  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/properties/${propertyId}/locks`, { provider: "test", name: name.trim() })).json(),
    onSuccess: () => { refresh(); toast({ title: "Smart lock added", description: "Current and upcoming bookings get their door codes." }); },
    onError: fail("Not added"),
  });
  const remove = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `${HH}/locks/${lock!.id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Lock removed; its codes were revoked" }); },
    onError: fail("Not removed"),
  });
  const reveal = useMutation({
    mutationFn: async (id: string) => (await apiRequest("GET", `${HH}/lock-codes/${id}`)).json(),
    onSuccess: (r: { data: Code }) => setShown((s) => ({ ...s, [r.data.id]: r.data.code ?? "" })),
    onError: fail("Not shown"),
  });
  const revoke = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `${HH}/lock-codes/${id}/revoke`, {})).json(),
    onSuccess: () => { refresh(); toast({ title: "Code revoked" }); },
    onError: fail("Not revoked"),
  });
  const attempt = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/locks/${lock!.id}/try`, { code: tryCode })).json(),
    onSuccess: (r: { data: { opens: boolean; label: string | null } }) => { refresh(); toast({ title: r.data.opens ? `Opens — ${r.data.label}` : "Does not open" }); },
    onError: fail("Not tried"),
  });
  const simulate = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("POST", `${HH}/locks/${lock!.id}/simulate`, body)).json(),
    onSuccess: () => { refresh(); queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/tasks") }); toast({ title: "Event received" }); },
    onError: fail("Not sent"),
  });

  return (
    <Card className="p-4 space-y-3" data-testid="smart-lock">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold flex items-center gap-2"><KeyRound className="h-4 w-4" />Smart lock</h2>
          <p className="text-xs text-muted-foreground">Each booking gets its own code for the stay; a booked supplier gets one for the visit, revoked when the job is done.</p>
        </div>
        {lock && (
          <div className="flex items-center gap-2 text-sm">
            <Badge variant={lock.online ? "secondary" : "destructive"}>{lock.online ? "Online" : "Offline"}</Badge>
            {lock.batteryLevel != null && <Badge variant={lock.batteryLevel <= 20 ? "destructive" : "outline"} data-testid="lock-battery"><Battery className="h-3 w-3 mr-1" />{lock.batteryLevel}%</Badge>}
          </div>
        )}
      </div>

      {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !lock ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <div className="space-y-1"><Label>Lock name</Label><Input value={name} onChange={(e) => setName(e.target.value)} className="w-48" data-testid="input-lock-name" /></div>
          <Button type="submit" disabled={!name.trim() || add.isPending} data-testid="button-add-lock">Add a test lock</Button>
          <p className="text-xs text-muted-foreground w-full">The test lock simulates a keypad lock. Real brands (Nuki, TTLock, igloohome…) connect the same way.</p>
        </form>
      ) : (
        <>
          <p className="text-sm">{lock.name} <span className="text-muted-foreground">· {lock.provider === "test" ? "Test lock (simulated)" : lock.provider}</span></p>
          {lock.codes.length === 0 ? <p className="text-sm text-muted-foreground">No codes yet: they are made for bookings and supplier visits.</p> : (
            <div className="overflow-x-auto -mx-4 px-4">
              <table className="w-full min-w-[560px] text-sm" data-testid="lock-codes">
                <thead><tr className="text-left text-xs text-muted-foreground border-b"><th className="py-1.5 pr-2 font-medium">For</th><th className="py-1.5 pr-2 font-medium">Works</th><th className="py-1.5 pr-2 font-medium">Code</th><th className="py-1.5 pr-2 font-medium">State</th><th /></tr></thead>
                <tbody>
                  {lock.codes.map((c) => (
                    <tr key={c.id} className="border-b last:border-0 align-top" data-testid={`lock-code-${c.id}`}>
                      <td className="py-1.5 pr-2"><span className="text-xs text-muted-foreground">{KIND[c.kind] ?? c.kind}</span><div>{c.label}</div></td>
                      <td className="py-1.5 pr-2 text-xs">{when(c.startsAt)} →<br />{when(c.endsAt)}</td>
                      <td className="py-1.5 pr-2 font-mono">
                        {shown[c.id] ?? (c.status === "active" ? <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => reveal.mutate(c.id)} aria-label="Show code"><Eye className="h-3.5 w-3.5 mr-1" />Show</Button> : "••••••")}
                      </td>
                      <td className="py-1.5 pr-2"><Badge variant={STATE_TONE[c.state] ?? "outline"}>{c.state}</Badge>{c.error && <div className="text-xs text-destructive">{c.error}</div>}</td>
                      <td className="py-1.5 text-right">{c.status === "active" && <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => revoke.mutate(c.id)}>Revoke</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {lock.provider === "test" && (
            <div className="rounded-md border p-3 space-y-2" data-testid="lock-simulator">
              <p className="text-xs font-medium">Test lock</p>
              <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); attempt.mutate(); }}>
                <Input value={tryCode} onChange={(e) => setTryCode(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="Type a code" className="w-36 font-mono" inputMode="numeric" data-testid="input-try-code" />
                <Button type="submit" size="sm" variant="outline" disabled={tryCode.length < 4 || attempt.isPending} data-testid="button-try-code">Try it now</Button>
              </form>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => simulate.mutate({ event: "battery", level: 15 })} data-testid="button-sim-battery">Battery low (15%)</Button>
                <Button size="sm" variant="outline" onClick={() => simulate.mutate({ event: "battery", level: 100 })}>New batteries</Button>
                <Button size="sm" variant="outline" onClick={() => simulate.mutate({ event: "failed_attempts", count: 5 })}>5 wrong codes</Button>
              </div>
            </div>
          )}
          {lock.events.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Recent events</p>
              <ul className="text-xs space-y-0.5" data-testid="lock-events">
                {lock.events.slice(0, 8).map((e) => <li key={e.id}>{when(e.created_at)} · {EVENT[e.type]?.(e.data) ?? e.type}</li>)}
              </ul>
            </div>
          )}
          <div className="flex justify-end"><Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove.mutate()}>Remove lock</Button></div>
        </>
      )}
    </Card>
  );
}
