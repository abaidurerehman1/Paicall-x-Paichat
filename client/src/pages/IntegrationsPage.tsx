/**
 * /app/integrations (PLT-08): connect outside services, see their health, sync and logs.
 * OAuth providers open the provider's sign-in page; API-key providers (e.g. Hostaway, HHO-03)
 * open a dialog for the account id and key.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearch, useLocation } from "wouter";
import { AlertCircle, CheckCircle2, Loader2, Plug, RefreshCw, FileText, PowerOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/layout/PageHeader";
import { IntegrationsTabs } from "@/components/IntegrationsTabs";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { CrmSyncDialog } from "@/components/integrations/CrmSyncDialog";
import { FinanceSyncDialog } from "@/components/integrations/FinanceSyncDialog";
import { LiveLoginDialog } from "@/components/integrations/LiveLoginDialog";
import { isIntegrationShown } from "@/lib/hidden-integrations";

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
type CredentialField = { key: string; label: string; secret: boolean; placeholder: string | null; help: string | null };
type Provider = {
  id: string; name: string; description: string; category: string; available: boolean; connections: Conn[];
  auth?: "oauth" | "credentials" | "browser"; credentialFields?: CredentialField[]; instructions?: string | null;
  /** A note about this provider for this account (e.g. an Instagram account connected through two providers). */
  warning?: string | null;
};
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
  const [crmFor, setCrmFor] = useState<Conn | null>(null);
  const [financeFor, setFinanceFor] = useState<Conn | null>(null);
  const [disconnecting, setDisconnecting] = useState<{ provider: Provider; conn: Conn } | null>(null);
  const [credentialsFor, setCredentialsFor] = useState<Provider | null>(null);
  const [liveLoginFor, setLiveLoginFor] = useState<Provider | null>(null);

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

  const startConnect = (p: Provider) =>
    p.auth === "credentials" ? setCredentialsFor(p) : p.auth === "browser" ? setLiveLoginFor(p) : connect.mutate(p.id);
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

  const providers = (data?.data.providers ?? []).filter((p) => isIntegrationShown(p.id));

  return (
    <div className="space-y-6" data-testid="integrations-page">
      <IntegrationsTabs active="connections" />
      <PageHeader title="Integrations" description="Connect the tools your business already uses. Access is stored encrypted and can be revoked any time." icon={Plug} />
      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((p) => (
            <Card key={p.id} className="min-w-0 space-y-4 p-5 [overflow-wrap:anywhere]" data-testid={`card-integration-${p.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-semibold">
                    {p.name}
                    <Badge variant="outline" className={p.category === "pms" || p.category === "crm" ? "uppercase" : "capitalize"}>{p.category}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
                  {p.warning && (
                    <p className="mt-2 flex items-start gap-1.5 text-sm text-amber-600 dark:text-amber-400" data-testid={`text-integration-warning-${p.id}`}>
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{p.warning}
                    </p>
                  )}
                </div>
                <Button
                  onClick={() => startConnect(p)}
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
                        <Button size="sm" onClick={() => startConnect(p)} data-testid={`button-reconnect-${c.id}`}>Reconnect</Button>
                      ) : p.category === "crm" ? (
                        <Button size="sm" variant="ghost" onClick={() => setCrmFor(c)} data-testid={`button-crm-settings-${c.id}`}>
                          <RefreshCw className="mr-1 h-4 w-4" />Sync settings
                        </Button>
                      ) : p.category === "accounting" ? (
                        <Button size="sm" variant="ghost" onClick={() => setFinanceFor(c)} data-testid={`button-finance-settings-${c.id}`}>
                          <RefreshCw className="mr-1 h-4 w-4" />Sync settings
                        </Button>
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
                  {c.status === "connected" && c.lastSyncStatus === "failed" && c.lastError && (
                    <p className="mt-2 text-sm text-amber-600 dark:text-amber-400" data-testid={`text-sync-warning-${c.id}`}>{c.lastError}</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Connected {when(c.connectedAt)}</span>
                    {p.category !== "crm" && p.category !== "accounting" && (
                      <span>{c.lastSyncAt ? `Last sync ${when(c.lastSyncAt)}${c.lastSyncStatus === "failed" ? " (failed)" : ""}` : c.status === "connected" ? "First sync in progress" : "Not synced yet"}</span>
                    )}
                    {c.status === "connected" && p.category !== "crm" && p.category !== "accounting" && <span>Next sync {when(c.nextSyncAt)}</span>}
                    {p.category === "crm" && <span>Two-way sync every few seconds</span>}
                    {p.category === "accounting" && <span>Sends changes every minute</span>}
                  </div>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}

      {logsFor && <LogsDialog conn={logsFor} onClose={() => setLogsFor(null)} />}
      {crmFor && <CrmSyncDialog connectionId={crmFor.id} onClose={() => setCrmFor(null)} />}
      {financeFor && <FinanceSyncDialog connectionId={financeFor.id} onClose={() => setFinanceFor(null)} />}
      {credentialsFor && <CredentialsDialog provider={credentialsFor} onClose={() => setCredentialsFor(null)} />}
      {liveLoginFor && <LiveLoginDialog provider={liveLoginFor} onClose={() => setLiveLoginFor(null)} />}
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

/** API-key providers: the owner pastes their account id and key; the server checks them with the provider. */
function CredentialsDialog({ provider, onClose }: { provider: Provider; onClose: () => void }) {
  const { toast } = useToast();
  const fields = provider.credentialFields ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${KEY}/${provider.id}/connect-credentials`, values)).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: `${provider.name} connected`, description: "The first import starts within a minute." });
      onClose();
    },
    onError: (e) => toast({ title: "Not connected", description: errorMessage(e).replace(/^\d+:\s*/, ""), variant: "destructive" }),
  });
  const complete = fields.every((f) => values[f.key]?.trim());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect {provider.name}</DialogTitle>
          {provider.instructions && <DialogDescription>{provider.instructions}</DialogDescription>}
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (complete) save.mutate(); }}>
          {fields.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <Label htmlFor={`cred-${f.key}`}>{f.label}</Label>
              <Input
                id={`cred-${f.key}`}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                placeholder={f.placeholder ?? undefined}
                value={values[f.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                data-testid={`input-cred-${f.key}`}
              />
              {f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}
            </div>
          ))}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!complete || save.isPending} data-testid="button-save-credentials">
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
