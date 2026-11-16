/**
 * INB-04: setting up a Google Ads / TikTok / LinkedIn lead form source — the webhook URL and key to paste into the
 * ad platform, the platform's steps, and LinkedIn's app credentials (stored encrypted, never shown back).
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { useConfirm } from "@/components/ui/confirm";

type Setup = { kind: string; path: string; key: string | null; secret: string | null; hasClientSecret: boolean; hasAccessToken: boolean; lastError: string | null };

function Field({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const { toast } = useToast();
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" data-testid={testId} />
        <Button variant="outline" size="icon" aria-label={`Copy ${label}`} onClick={() => { navigator.clipboard?.writeText(value); toast({ title: "Copied" }); }}><Copy className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

const STEPS: Record<string, string[]> = {
  google_ads: [
    "Google Ads → your lead form asset → Lead delivery → Webhook integration.",
    "Paste the webhook URL and the key below, then Save.",
    "Click “Send test data”: a test lead appears in your CRM, marked as a test, with the campaign, ad group, ad and form.",
  ],
  tiktok_lead_ads: [
    "TikTok Ads Manager → Tools → Leads Center → CRM integration (Webhook / custom API).",
    "Paste the webhook URL; add the header Authorization: Bearer <secret> with the secret below.",
    "Send a test lead from TikTok's lead testing tool: it appears in your CRM with the campaign, ad group, ad and form.",
  ],
  linkedin_lead_gen: [
    "LinkedIn needs Lead Sync API access for your developer app (apply in the LinkedIn Developer Portal → Products).",
    "Paste the app's Client secret and an access token (scope r_marketing_leadgen_automation) below.",
    "In the app's Webhooks settings, add the webhook URL (LinkedIn validates it with a challenge) and subscribe to lead notifications for your ad account.",
    "Submit a test lead from the form's preview in Campaign Manager: it appears in your CRM with the campaign and form.",
  ],
};

export function AdLeadSourceSetup({ sourceId }: { sourceId: string }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const key = `/api/inbound/sources/${sourceId}/ad-setup`;
  const { data } = useQuery<{ data: Setup }>({ queryKey: [key], staleTime: 0 });
  const [clientSecret, setClientSecret] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const save = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("PUT", `/api/inbound/sources/${sourceId}/ad-settings`, body)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [key] }); setClientSecret(""); setAccessToken(""); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const s = data?.data;
  if (!s) return null;
  const url = `${window.location.origin}${s.path}`;
  return (
    <div className="space-y-3" data-testid="ad-source-setup">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">{(STEPS[s.kind] ?? []).map((t) => <li key={t}>{t}</li>)}</ol>
      <Field label="Webhook URL" value={url} testId="ad-webhook-url" />
      {s.key && <Field label="Key (Google Ads “Key” field)" value={s.key} testId="ad-key" />}
      {s.secret && <Field label="Secret (Authorization: Bearer …)" value={s.secret} testId="ad-secret" />}
      {(s.key || s.secret) && (
        <Button variant="outline" size="sm" onClick={async () => (await confirm({ title: "Make a new key?", description: "The old one stops working at once.", confirmLabel: "New key", destructive: true })) && save.mutate({ regenerate: true })} data-testid="button-new-ad-key">
          <RefreshCw className="mr-1 h-4 w-4" />New key
        </Button>
      )}
      {s.kind === "linkedin_lead_gen" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label>Client secret {s.hasClientSecret ? "(saved — leave empty to keep)" : ""}</Label>
            <Input type="password" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} data-testid="input-li-client-secret" /></div>
          <div className="space-y-1"><Label>Access token {s.hasAccessToken ? "(saved — leave empty to keep)" : ""}</Label>
            <Input type="password" autoComplete="off" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} data-testid="input-li-access-token" /></div>
          <div className="sm:col-span-2 flex items-center gap-3">
            <Button size="sm" disabled={!clientSecret && !accessToken} onClick={() => save.mutate({ clientSecret, accessToken })} data-testid="button-save-li">Save LinkedIn credentials</Button>
            {s.lastError && <span className="text-sm text-destructive" data-testid="li-error">{s.lastError}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
