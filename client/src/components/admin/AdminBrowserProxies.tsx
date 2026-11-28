/**
 * Admin → Integrations: the proxy pool for integrations that sign in through a browser (Airbnb). Each client gets one
 * proxy per integration and keeps it (taken from the pool on their first sign-in, preferring their country, or
 * assigned here), so the site always sees that account at the same address. Passwords are stored encrypted and never
 * shown. Server: server/integrations/browser/proxy-pool.ts.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Globe, Loader2, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/ui/confirm";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Proxy = {
  id: string; label: string; country: string | null; protocol: string; host: string; port: number; username: string | null; hasPassword: boolean;
  assigned: { userId: string; email: string; provider: string; since: string | null; connectionStatus: string | null } | null;
  lastCheck: { at: string; ip: string | null; error: string | null } | null;
};
type Provider = { id: string; name: string };
const KEY = "/api/admin/integrations/proxies";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useAction<T>(fn: (v: T) => Promise<unknown>, done: string) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [KEY] }); toast({ title: done }); },
    onError: (e) => toast({ title: "Not done", description: errorText(e), variant: "destructive" }),
  });
}

function AddProxy() {
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [country, setCountry] = useState("");
  const add = useAction(async () => (await apiRequest("POST", KEY, { address, label, country })).json(), "Proxy added");
  return (
    <form
      className="grid gap-3 md:grid-cols-[2fr_1fr_6rem_auto] md:items-end"
      onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => { setAddress(""); setLabel(""); setCountry(""); } }); }}
    >
      <div className="space-y-1">
        <Label htmlFor="proxy-address" className="text-xs text-muted-foreground">Address (host:port:username:password, as the provider gives it)</Label>
        <Input id="proxy-address" type="password" autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="gate.example.com:10001:user:pass" data-testid="input-proxy-address" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="proxy-label" className="text-xs text-muted-foreground">Name</Label>
        <Input id="proxy-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Dubai 1" data-testid="input-proxy-label" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="proxy-country" className="text-xs text-muted-foreground">Country</Label>
        <Input id="proxy-country" value={country} maxLength={2} onChange={(e) => setCountry(e.target.value.toUpperCase())} placeholder="AE" data-testid="input-proxy-country" />
      </div>
      <Button type="submit" disabled={!address.trim() || add.isPending} data-testid="button-add-proxy">
        {add.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add
      </Button>
    </form>
  );
}

function ProxyRow({ p, providers }: { p: Proxy; providers: Provider[] }) {
  const confirm = useConfirm();
  const [email, setEmail] = useState("");
  const [provider, setProvider] = useState(providers[0]?.id ?? "");
  const check = useAction(async () => (await apiRequest("POST", `${KEY}/${p.id}/check`)).json(), "Checked");
  const assign = useAction(async () => (await apiRequest("POST", `${KEY}/${p.id}/assign`, { email, provider })).json(), "Assigned");
  const unassign = useAction(async () => (await apiRequest("POST", `${KEY}/${p.id}/unassign`)).json(), "Freed");
  const remove = useAction(async () => apiRequest("DELETE", `${KEY}/${p.id}`), "Removed");
  const providerName = (id: string) => providers.find((x) => x.id === id)?.name ?? id;

  return (
    <div className="space-y-3 rounded-md border p-3" data-testid={`proxy-${p.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{p.label}</span>
        {p.country && <Badge variant="outline">{p.country}</Badge>}
        <span className="text-xs text-muted-foreground">{p.protocol}://{p.host}:{p.port}{p.username ? ` · ${p.username}` : ""}</span>
        <span className="ml-auto text-xs" data-testid={`proxy-check-${p.id}`}>
          {!p.lastCheck ? <span className="text-muted-foreground">Not checked yet</span>
            : p.lastCheck.error ? <span className="text-destructive">Check failed: {p.lastCheck.error}</span>
            : <span className="text-muted-foreground">Seen as {p.lastCheck.ip}</span>}
        </span>
        <Button size="sm" variant="outline" onClick={() => check.mutate(undefined)} disabled={check.isPending} data-testid={`button-check-proxy-${p.id}`}>
          {check.isPending && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}Check
        </Button>
      </div>
      {p.assigned ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Used by <span className="font-medium">{p.assigned.email}</span> for {providerName(p.assigned.provider)}</span>
          {p.assigned.connectionStatus && <Badge variant={p.assigned.connectionStatus === "connected" ? "default" : "secondary"}>{p.assigned.connectionStatus}</Badge>}
          <Button
            size="sm" variant="ghost" className="ml-auto"
            disabled={unassign.isPending}
            data-testid={`button-unassign-proxy-${p.id}`}
            onClick={async () => {
              if (await confirm({ title: `Free "${p.label}"?`, description: `${p.assigned!.email}'s next sign-in takes another address, which ${providerName(p.assigned!.provider)} may question.`, confirmLabel: "Free it", destructive: true })) unassign.mutate(undefined);
            }}
          >Free</Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => { e.preventDefault(); assign.mutate(undefined, { onSuccess: () => setEmail("") }); }}
        >
          <Badge variant="secondary">Free</Badge>
          <Input className="h-8 max-w-xs" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@email.com" data-testid={`input-assign-email-${p.id}`} />
          {providers.length > 1 && (
            <select className="h-8 rounded-md border bg-background px-2 text-sm" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          <Button size="sm" type="submit" variant="outline" disabled={!email.trim() || !provider || assign.isPending} data-testid={`button-assign-proxy-${p.id}`}>Assign</Button>
          <Button
            size="sm" type="button" variant="ghost" className="ml-auto text-destructive"
            disabled={remove.isPending}
            aria-label={`Remove ${p.label}`}
            data-testid={`button-remove-proxy-${p.id}`}
            onClick={async () => { if (await confirm({ title: `Remove "${p.label}"?`, confirmLabel: "Remove", destructive: true })) remove.mutate(undefined); }}
          ><Trash2 className="h-4 w-4" /></Button>
        </form>
      )}
    </div>
  );
}

export function AdminBrowserProxies({ providers }: { providers: Provider[] }) {
  const { data, isLoading } = useQuery<{ data: Proxy[] }>({ queryKey: [KEY] });
  const proxies = data?.data ?? [];
  const free = proxies.filter((p) => !p.assigned).length;
  return (
    <DataCard
      icon={Globe}
      title="Connection addresses (proxies)"
      description={`Each client's ${providers.map((p) => p.name).join(" / ")} goes through its own address, kept for good: taken from this pool on their first sign-in (in their country when there is one), or assigned here. Use dedicated static residential (ISP) proxies, one per client account.`}
      actions={<Badge variant={proxies.length && !free ? "destructive" : "secondary"} data-testid="badge-proxies-free">{proxies.length ? `${free} of ${proxies.length} free` : "None yet"}</Badge>}
    >
      <div className="space-y-4" data-testid="admin-browser-proxies">
        <AddProxy />
        {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          : proxies.length ? proxies.map((p) => <ProxyRow key={p.id} p={p} providers={providers} />)
          : <p className="text-sm text-muted-foreground">No proxies yet: clients connect from this server's own address (or the platform's .env setting). With proxies here, every new client gets one, and when none is free a new client can't connect until one is added.</p>}
      </div>
    </DataCard>
  );
}
