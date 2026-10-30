/**
 * /app/integrations (PLT-08): connect outside services, see their health, sync and logs.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearch, useLocation } from "wouter";
import { AlertCircle, CheckCircle2, Loader2, Plug, RefreshCw, FileText, PowerOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Conn = {
  id: string;
  accountLabel: string | null;
  status: "connected" | "error" | "disconnected";
  lastError: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  nextSyncAt: string | null;
  connectedAt: string;
};
type Provider = { id: string; name: string; description: string; category: string; available: boolean; connections: Conn[] };
type Log = { id: string; level: string; event: string; message: string; createdAt: string };

const KEY = "/api/integrations";

function when(v: string | null) {
  return v ? new Date(v).toLocaleString() : "—";
}

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}

export default function IntegrationsPage() {
  const { toast } = useToast();
  const search = useSearch();
  const [, setLocation] = useLocation();
  const { data, isLoading } = useQuery<{ data: { providers: Provider[] } }>({ queryKey: [KEY], refetchInterval: 30_000 });
  const [logsFor, setLogsFor] = useState<Conn | null>(null);
  const [disconnecting, setDisconnecting] = useState<{ provider: Provider; conn: Conn } | null>(null);

  // Result of the OAuth round trip (?result=connected|error&provider=…&message=…)
  useEffect(() => {
    const q = new URLSearchParams(search);
    const result = q.get("result");
    if (!result) return;
    if (result === "connected") toast({ title: "Connected", description: "The first sync starts within a minute." });
    else toast({ title: "Not connected", description: q.get("message") || "The connection did not complete.", variant: "destructive" });
    setLocation("/app/integrations", { replace: true });
    queryClient.invalidateQueries({ queryKey: [KEY] });
  }, [search]);

  const connect = useMutation({
    mutationFn: async (provider: string) => (await apiRequest("POST", `${KEY}/${provider}/connect`)).json(),
    onSuccess: (r: { data: { authorizeUrl: string } }) => {
      window.location.href = r.data.authorizeUrl;
    },
    onError: (e) => toast({ title: "Cannot connect", description: errorMessage(e), variant: "destructive" }),
  });
  const sync = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `${KEY}/connections/${id}/sync`, { mode: "incremental" })).json(),
    onSuccess: () => toast({ title: "Synced" }),
    onError: (e) => toast({ title: "Sync failed", description: errorMessage(e), variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${KEY}/connections/${id}`)).json(),
    onSuccess: () => {
      setDisconnecting(null);
      queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: "Disconnected", description: "Access was revoked and syncing stopped." });
    },
    onError: (e) => toast({ title: "Could not disconnect", description: errorMessage(e), variant: "destructive" }),
  });

  const providers = data?.data.providers ?? [];

  return (
    <div className="space-y-6" data-testid="integrations-page">
      <PageHeader title="Integrations" description="Connect the tools your business already uses. Access is stored encrypted and can be revoked any time." icon={Plug} />
      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((p) => (
            <Card key={p.id} className="space-y-4 p-5" data-testid={`card-integration-${p.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 font-semibold">
                    {p.name}
                    <Badge variant="outline" className="capitalize">{p.category}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
                </div>
                <Button
                  onClick={() => connect.mutate(p.id)}
                  disabled={!p.available || connect.isPending}
                  variant={p.connections.length ? "outline" : "default"}
                  data-testid={`button-connect-${p.id}`}
                >
                  {connect.isPending && connect.variables === p.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plug className="mr-2 h-4 w-4" />}
                  {p.connections.length ? "Connect another" : "Connect"}
                </Button>
              </div>
              {!p.available && <p className="text-xs text-muted-foreground">Not set up on this platform yet. The platform admin adds it in Admin → Integrations.</p>}

              {p.connections.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-lg border p-3 text-sm ${c.status === "error" ? "border-destructive/60 bg-destructive/5" : "border-border"}`}
                  data-testid={`connection-${c.id}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-medium">
                      {c.status === "connected" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label="Healthy" />
                      ) : (
                        <AlertCircle className="h-4 w-4 text-destructive" aria-label="Broken" />
                      )}
                      {c.accountLabel || "Connected account"}
                      <Badge variant={c.status === "connected" ? "default" : "destructive"} data-testid={`status-${c.id}`}>
                        {c.status === "connected" ? "Healthy" : "Needs attention"}
                      </Badge>
                    </span>
                    <div className="flex gap-1">
                      {c.status === "error" ? (
                        <Button size="sm" onClick={() => connect.mutate(p.id)} data-testid={`button-reconnect-${c.id}`}>Reconnect</Button>
                      ) : (
                        <Button size="sm" variant="ghost" onClick={() => sync.mutate(c.id)} disabled={sync.isPending} data-testid={`button-sync-${c.id}`}>
                          <RefreshCw className={`mr-1 h-4 w-4 ${sync.isPending && sync.variables === c.id ? "animate-spin" : ""}`} />Sync now
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setLogsFor(c)} data-testid={`button-logs-${c.id}`}><FileText className="mr-1 h-4 w-4" />Logs</Button>
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDisconnecting({ provider: p, conn: c })} data-testid={`button-disconnect-${c.id}`}>
                        <PowerOff className="mr-1 h-4 w-4" />Disconnect
                      </Button>
                    </div>
                  </div>
                  {c.status === "error" && c.lastError && <p className="mt-2 text-destructive">{c.lastError}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Connected {when(c.connectedAt)}</span>
                    <span>Last sync {when(c.lastSyncAt)}{c.lastSyncStatus === "failed" ? " (failed)" : ""}</span>
                    {c.status === "connected" && <span>Next sync {when(c.nextSyncAt)}</span>}
                  </div>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}

      {logsFor && <LogsDialog conn={logsFor} onClose={() => setLogsFor(null)} />}
      <Dialog open={Boolean(disconnecting)} onOpenChange={(o) => !o && setDisconnecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect {disconnecting?.provider.name}?</DialogTitle>
            <DialogDescription>
              Access to {disconnecting?.conn.accountLabel || "this account"} is revoked at {disconnecting?.provider.name} and syncing stops. You can connect again later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDisconnecting(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => disconnecting && remove.mutate(disconnecting.conn.id)} disabled={remove.isPending} data-testid="button-confirm-disconnect">
              {remove.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LogsDialog({ conn, onClose }: { conn: Conn; onClose: () => void }) {
  const { data, isLoading } = useQuery<{ data: Log[] }>({ queryKey: [`${KEY}/connections/${conn.id}/logs`] });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Logs: {conn.accountLabel || "connection"}</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <ul className="space-y-2 text-sm" data-testid="list-integration-logs">
            {(data?.data ?? []).map((l) => (
              <li key={l.id} className="flex gap-3">
                <span className="w-36 shrink-0 text-xs text-muted-foreground">{new Date(l.createdAt).toLocaleString()}</span>
                <Badge variant={l.level === "error" ? "destructive" : l.level === "warn" ? "secondary" : "outline"} className="h-5 shrink-0">{l.level}</Badge>
                <span>{l.message}</span>
              </li>
            ))}
            {(data?.data ?? []).length === 0 && <li className="text-muted-foreground">No entries yet.</li>}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
