/**
 * Settings → Messaging → Messenger & Instagram: Instagram accounts connected with Instagram (Meta's Unified Login) — no
 * Facebook Page or linking. Connect, each account's DMs on / off, connect again when the access lapsed, and what to
 * do when Instagram refused messages. Server: server/instagram/service.ts (provider "instagram_login").
 */
import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Instagram } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { INSTAGRAM_MESSAGES_OFF } from "@shared/instagram-messaging";

const PROVIDER = "instagram_login";
const ACCOUNTS = "/api/social/instagram-accounts";
type Account = { id: string; igUserId: string; username: string | null; messagingEnabled: boolean; lastError: string | null; needsReconnect: boolean };
type Integrations = { providers: Array<{ id: string; available: boolean }> };

const refreshAccounts = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(social|integrations)/.test(String(q.queryKey[0])) });

export function InstagramDirect() {
  const { toast } = useToast();
  const { data: accountsRaw } = useQuery<{ data: Account[] }>({ queryKey: [ACCOUNTS], staleTime: 0 });
  const { data: integrations } = useQuery<{ data: Integrations }>({ queryKey: ["/api/integrations"] });
  const accounts = accountsRaw?.data ?? [];
  const available = integrations?.data.providers.some((p) => p.id === PROVIDER && p.available) ?? false;

  // Back from Instagram's login page (the connection returns here): say how it went, then tidy the address bar.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("provider") !== PROVIDER) return;
    const ok = q.get("result") === "connected";
    toast(ok ? { title: "Instagram connected", description: "Its DMs now arrive in the Inbox." }
      : { title: "Instagram not connected", description: q.get("message") ?? "Try again.", variant: "destructive" });
    for (const k of ["provider", "result", "message"]) q.delete(k);
    window.history.replaceState(null, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}`);
    if (ok) refreshAccounts();
  }, [toast]);

  const connect = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/integrations/${PROVIDER}/connect`)).json() as Promise<{ data: { authorizeUrl: string } }>,
    onSuccess: (r) => { window.location.href = r.data.authorizeUrl; },
    onError: (e) => toast({ title: "Cannot connect Instagram", description: errText(e), variant: "destructive" }),
  });
  const toggle = useMutation({
    mutationFn: async (v: { id: string; enabled: boolean }) => (await apiRequest("PUT", `${ACCOUNTS}/${v.id}/messaging`, { enabled: v.enabled })).json(),
    onSuccess: (_r, v) => { refreshAccounts(); toast({ title: v.enabled ? "Instagram DMs now arrive in the Inbox" : "Instagram DMs switched off" }); },
    onError: (e) => { refreshAccounts(); toast({ title: "Not changed", description: errText(e), variant: "destructive" }); },
  });

  return (
    <div className="space-y-3 rounded-md border p-3 text-sm" data-testid="instagram-direct">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">Instagram only</p>
          <p className="text-xs text-muted-foreground">For an Instagram account without a Facebook Page: log in with Instagram (or Facebook), no Page or linking needed. Needs a professional (Business or Creator) account; Meta asks for a business portfolio and lets you create one. If your Instagram is linked to your Facebook Page, connect it through Facebook &amp; Instagram instead, not both.</p>
        </div>
        {available ? (
          <Button size="sm" variant={accounts.length ? "outline" : "default"} onClick={() => connect.mutate()} disabled={connect.isPending} data-testid="button-instagram-connect">
            <Instagram className="mr-1 h-4 w-4" />{accounts.length ? "Connect another" : "Connect Instagram"}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground" data-testid="instagram-direct-unavailable">Not set up on this platform yet (admin: Instagram Unified login).</span>
        )}
      </div>
      {accounts.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-md border p-2" data-testid={`instagram-account-${a.igUserId}`}>
          <Switch checked={a.messagingEnabled} disabled={toggle.isPending || a.needsReconnect} onCheckedChange={(v) => toggle.mutate({ id: a.id, enabled: v })}
            data-testid={`switch-instagram-account-${a.igUserId}`} />
          <Badge variant="outline"><Instagram className="mr-1 h-3 w-3" />{a.username ? `@${a.username}` : "Instagram"}</Badge>
          {a.needsReconnect && (
            <>
              <span className="text-xs text-destructive">Instagram access was removed.</span>
              {available && <Button size="sm" variant="outline" onClick={() => connect.mutate()} disabled={connect.isPending} data-testid={`button-instagram-reconnect-${a.igUserId}`}>Connect again</Button>}
            </>
          )}
          {a.lastError && (
            <span className="w-full text-xs text-destructive" data-testid={`instagram-account-error-${a.igUserId}`}>
              {a.lastError === INSTAGRAM_MESSAGES_OFF
                ? "Instagram didn't allow messages for this account: in the Instagram app turn on Settings → Messages and story replies → Message controls → Allow access to messages, then connect again."
                : a.lastError}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
