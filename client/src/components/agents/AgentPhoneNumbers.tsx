/**
 * The numbers that ring a phone agent, connected or removed right where the agent is set up — through the same
 * incoming-connection APIs (and checks) as the Incoming Connections page, for each engine:
 *   twilio          /api/incoming-connections             (DELETE by connection id)
 *   twilio_openai   /api/twilio-openai/incoming-connections (DELETE by connection id)
 *   plivo           /api/plivo/incoming-connections        (DELETE by phone number id)
 * SIP engines take their number from the SIP trunk, so there is nothing to connect here.
 *
 * Before the agent exists (a new AI employee) the number is only chosen (`pending`); the form connects it after saving.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Loader2, Phone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { invalidateAgentsAndNumbers, refreshAgentsAndNumbersIfMissing } from "@/lib/agent-number-lists";
import { useToast } from "@/hooks/use-toast";

type Engine = "twilio" | "twilio_openai" | "plivo" | "elevenlabs-sip" | "openai-sip";
type Available = { id: string; phoneNumber: string; friendlyName: string | null; isConflicted?: boolean; conflictReason?: string | null };
type Connected = { key: string; phoneNumber: string; agentId: string | null };

const ENDPOINT: Partial<Record<Engine, string>> = {
  twilio: "/api/incoming-connections",
  twilio_openai: "/api/twilio-openai/incoming-connections",
  plivo: "/api/plivo/incoming-connections",
};

/** The connections of one engine, in one shape (the three APIs answer a little differently). */
function connectionsOf(engine: Engine, data: any): Connected[] {
  const list: any[] = Array.isArray(data?.connections) ? data.connections : [];
  if (engine === "plivo") return list.map((c) => ({ key: c.phoneNumberId, phoneNumber: c.phoneNumber, agentId: c.agent?.id ?? null }));
  return list.map((c) => ({ key: c.id, phoneNumber: c.phoneNumber?.phoneNumber ?? "", agentId: c.agentId ?? c.agent?.id ?? null }));
}

/** Connects a number to an agent (used after a new AI employee is saved). */
export async function connectAgentNumber(engine: Engine, agentId: string, phoneNumberId: string) {
  const url = ENDPOINT[engine];
  if (!url) return;
  await apiRequest("POST", url, { agentId, phoneNumberId });
  await invalidateAgentsAndNumbers();
}

export function AgentPhoneNumbers({ engine, agentId, pending, onPendingChange }: {
  engine: Engine; agentId: string | null; pending: string | null; onPendingChange: (id: string | null) => void;
}) {
  const { toast } = useToast();
  const url = ENDPOINT[engine];
  // The picker sends a number id, so it never offers numbers cached from an earlier visit.
  const { data, isLoading } = useQuery<any>({ queryKey: [url ?? "none"], enabled: Boolean(url), refetchOnMount: "always" });
  const connected = url ? connectionsOf(engine, data).filter((c) => agentId && c.agentId === agentId) : [];
  const available: Available[] = Array.isArray(data?.availablePhoneNumbers) ? data.availablePhoneNumbers : [];
  const refresh = () => Promise.all([invalidateAgentsAndNumbers(), queryClient.invalidateQueries({ queryKey: ["/api/ai-employees"] })]);

  const connect = useMutation({
    mutationFn: async (phoneNumberId: string) => (await apiRequest("POST", url!, { agentId, phoneNumberId })).json(),
    onSuccess: () => { refresh(); toast({ title: "Number connected", description: "Calls to it are now answered by this agent." }); },
    onError: (e: any) => {
      refreshAgentsAndNumbersIfMissing(e);
      toast({ title: "Not connected", description: e?.message ?? String(e), variant: "destructive" });
    },
  });
  const disconnect = useMutation({
    mutationFn: async (key: string) => (await apiRequest("DELETE", `${url}/${key}`)).json().catch(() => ({})),
    onSuccess: () => { refresh(); toast({ title: "Number removed from this agent" }); },
    onError: (e: any) => toast({ title: "Not removed", description: e?.message ?? String(e), variant: "destructive" }),
  });

  if (!url) {
    return <p className="text-xs text-muted-foreground" data-testid="phone-numbers-sip">SIP engines answer on your SIP trunk's numbers (Phone numbers → SIP); there is nothing to connect here.</p>;
  }
  const choose = (id: string) => (agentId ? connect.mutate(id) : onPendingChange(id === "none" ? null : id));
  return (
    <div className="space-y-2" data-testid="agent-phone-numbers">
      <Label>Phone number</Label>
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : (
        <>
          {connected.map((c) => (
            <div key={c.key} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm" data-testid="connected-number">
              <span className="flex items-center gap-2"><Phone className="h-4 w-4" />{c.phoneNumber}</span>
              <Button size="icon" variant="ghost" aria-label="Remove number" disabled={disconnect.isPending} onClick={() => disconnect.mutate(c.key)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {available.length > 0 ? (
            <Select value={agentId ? "" : pending ?? "none"} onValueChange={choose} disabled={connect.isPending}>
              <SelectTrigger data-testid="select-phone-number">
                <SelectValue placeholder={connected.length ? "Connect another number" : "Choose a number for this agent"} />
              </SelectTrigger>
              <SelectContent>
                {!agentId && <SelectItem value="none">No number for now</SelectItem>}
                {available.map((n) => (
                  <SelectItem key={n.id} value={n.id} disabled={Boolean(n.isConflicted)}>
                    {n.phoneNumber}{n.friendlyName ? ` · ${n.friendlyName}` : ""}{n.isConflicted ? ` (${n.conflictReason || "in use"})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : !connected.length ? (
            <p className="text-xs text-muted-foreground">No free number for this engine. <Link href="/app/phone-numbers" className="underline">Buy or add one</Link> first.</p>
          ) : null}
          {!agentId && pending && <p className="text-xs text-muted-foreground">Connected when you save.</p>}
        </>
      )}
    </div>
  );
}
