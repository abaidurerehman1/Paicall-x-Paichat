/**
 * Admin → Integrations (PLT-08): the OAuth app (client id / secret) for each provider.
 * The secret is stored encrypted and never sent back. API-key providers (e.g. Hostaway) need no
 * platform app: each account brings its own key, so only the on/off switch is shown.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Loader2, Plug } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AdminBrowserProxies } from "./AdminBrowserProxies";
import { isIntegrationShown } from "@/lib/hidden-integrations";

type P = {
  id: string; name: string; description: string; category: string; auth?: "oauth" | "credentials" | "browser"; setupHint: string | null; redirectUri: string;
  enabled: boolean; configured: boolean; clientId: string | null; hasClientSecret: boolean; credentialsFrom: "admin" | "env" | null;
  connections: { connected: number; broken: number };
};
const KEY = "/api/admin/integrations";

function ProviderForm({ p }: { p: P }) {
  const { toast } = useToast();
  const [clientId, setClientId] = useState(p.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [enabled, setEnabled] = useState(p.enabled);
  const oauth = p.auth !== "credentials" && p.auth !== "browser";
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `${KEY}/${p.id}`, oauth ? { enabled, clientId, ...(secret ? { clientSecret: secret } : {}) } : { enabled })).json(),
    onSuccess: () => {
      setSecret("");
      queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: `${p.name} saved` });
    },
    onError: (e) => toast({ title: "Could not save", description: e instanceof Error ? e.message : "Error", variant: "destructive" }),
  });
  const configured = p.auth === "browser" ? p.configured : !oauth || Boolean(p.clientId && p.hasClientSecret);
  return (
    <DataCard
      icon={Plug}
      title={p.name}
      description={p.description}
      actions={<Badge variant={configured && p.enabled ? "default" : "secondary"}>{!p.enabled ? "Off" : configured ? "Ready" : "Not set up"}</Badge>}
    >
      <div className="space-y-4" data-testid={`admin-integration-${p.id}`}>
        {p.setupHint && <p className="text-sm text-muted-foreground">{p.setupHint}</p>}
        {p.auth === "credentials" && <p className="text-sm text-muted-foreground">Each account connects with its own {p.name} API key. Nothing to set up here.</p>}
        {p.auth === "browser" && (
          <p className="text-sm text-muted-foreground">
            Each account signs in to {p.name} in a live window; the session is stored encrypted.{" "}
            {p.configured ? "Chrome is installed on this server." : "Chrome is not installed on this server yet (or set BROWSER_EXECUTABLE_PATH)."}
          </p>
        )}
        {oauth && <>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Redirect URI (add this to the provider's OAuth app)</Label>
          <div className="flex gap-2">
            <Input readOnly value={p.redirectUri} className="font-mono text-xs" />
            <Button variant="outline" size="icon" aria-label="Copy redirect URI" onClick={() => navigator.clipboard?.writeText(p.redirectUri).then(() => toast({ title: "Copied" }), () => {})}>
              <Copy className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`cid-${p.id}`}>Client ID</Label>
            <Input id={`cid-${p.id}`} value={clientId} onChange={(e) => setClientId(e.target.value)} data-testid={`input-client-id-${p.id}`} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`cs-${p.id}`}>Client secret</Label>
            <Input id={`cs-${p.id}`} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={p.hasClientSecret ? "Saved — leave empty to keep" : ""} data-testid={`input-client-secret-${p.id}`} />
          </div>
        </div>
        {p.credentialsFrom === "env" && <p className="text-xs text-muted-foreground">Currently using credentials from the server environment. Saving here overrides them.</p>}
        </>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={enabled} onCheckedChange={setEnabled} /> Available to accounts
          </label>
          <span className="text-xs text-muted-foreground">{p.connections.connected} connected · {p.connections.broken} need attention</span>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid={`button-save-integration-${p.id}`}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </div>
      </div>
    </DataCard>
  );
}

export function AdminIntegrations() {
  const { data, isLoading } = useQuery<{ data: P[] }>({ queryKey: [KEY] });
  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  const providers = (data?.data ?? []).filter((p) => isIntegrationShown(p.id));
  const browserProviders = providers.filter((p) => p.auth === "browser").map((p) => ({ id: p.id, name: p.name }));
  return (
    <div className="space-y-6">
      {providers.map((p) => <ProviderForm key={p.id} p={p} />)}
      {browserProviders.length > 0 && <AdminBrowserProxies providers={browserProviders} />}
    </div>
  );
}
