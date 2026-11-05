/**
 * Settings → Business (PLT-04): business profile and module switches (+ PLT-06 conversation history).
 * Timezone here is the account timezone (the same value as on the Profile tab).
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Building2, Loader2, Lock, Puzzle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { CURRENCIES, INDUSTRIES, LANGUAGES, type ModuleState } from "@shared/modules";
import { RetentionSetting } from "@/components/conversations/RetentionSetting";
import { DataRetentionCard } from "@/components/workspace/DataRetentionCard";

type WorkspaceModule = ModuleState & { label: string; description: string; status: "live" | "coming_soon" };
type Workspace = {
  profile: {
    legalName: string | null; industry: string; country: string | null; currency: string; defaultLanguage: string; timezone: string;
    /** FIN-01: default tax on invoices and revenue. The input keeps the typed text until saved. */
    taxName: string | null; taxRate: number | string;
  };
  planName: string;
  modules: WorkspaceModule[];
};

const KEY = "/api/workspace";

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}

function timezones(): string[] {
  try {
    return (Intl as any).supportedValuesOf("timeZone") as string[];
  } catch {
    return ["UTC", "Asia/Karachi", "Asia/Dubai", "Asia/Kolkata", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney"];
  }
}

export function BusinessSettings() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Workspace }>({ queryKey: [KEY] });
  const ws = data?.data;
  const [form, setForm] = useState<Workspace["profile"] | null>(null);
  // The browser list leaves out "UTC" itself; always offer it and the saved value.
  const tzList = useMemo(() => [...new Set(["UTC", ...(form?.timezone ? [form.timezone] : []), ...timezones()])], [form?.timezone]);

  useEffect(() => {
    if (ws && !form) setForm(ws.profile);
  }, [ws, form]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [KEY] });
    queryClient.invalidateQueries({ queryKey: ["/api/module-access"] });
    queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
  };

  const save = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", KEY, form)).json(),
    onSuccess: (res: { data: Workspace }) => {
      setForm(res.data.profile);
      refresh();
      toast({ title: "Business profile saved" });
    },
    onError: (e) => toast({ title: "Could not save", description: errorMessage(e), variant: "destructive" }),
  });

  const toggle = useMutation({
    mutationFn: async ({ module, enabled }: { module: string; enabled: boolean }) => (await apiRequest("PATCH", `${KEY}/modules`, { module, enabled })).json(),
    onSuccess: (_r, v) => {
      refresh();
      toast({ title: v.enabled ? "Module turned on" : "Module turned off" });
    },
    onError: (e) => toast({ title: "Could not change the module", description: errorMessage(e), variant: "destructive" }),
  });

  if (isLoading || !ws || !form) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  const set = (k: keyof Workspace["profile"], v: string) => setForm({ ...form, [k]: v });
  const changed = JSON.stringify(form) !== JSON.stringify(ws.profile);

  return (
    <div className="space-y-6" data-testid="business-settings">
      <DataCard icon={Building2} title="Business profile" description="Used across the platform. New modules (finance, tasks, scheduling) use this currency, tax and timezone.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ws-legal">Legal business name</Label>
            <Input id="ws-legal" value={form.legalName ?? ""} onChange={(e) => set("legalName", e.target.value)} placeholder="e.g. Paisol Technology (Pvt) Ltd" data-testid="input-ws-legal-name" />
          </div>
          <div className="space-y-1.5">
            <Label>Industry</Label>
            <Select value={form.industry} onValueChange={(v) => set("industry", v)}>
              <SelectTrigger data-testid="select-ws-industry"><SelectValue /></SelectTrigger>
              <SelectContent>{INDUSTRIES.map((i) => <SelectItem key={i.id} value={i.id}>{i.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ws-country">Country (2-letter code)</Label>
            <Input id="ws-country" maxLength={2} value={form.country ?? ""} onChange={(e) => set("country", e.target.value.toUpperCase())} placeholder="PK" data-testid="input-ws-country" />
          </div>
          <div className="space-y-1.5">
            <Label>Currency</Label>
            <Select value={form.currency} onValueChange={(v) => set("currency", v)}>
              <SelectTrigger data-testid="select-ws-currency"><SelectValue /></SelectTrigger>
              <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ws-tax-name">Tax name</Label>
              <Input id="ws-tax-name" maxLength={20} value={form.taxName ?? ""} onChange={(e) => set("taxName", e.target.value)} placeholder="e.g. VAT" data-testid="input-ws-tax-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ws-tax-rate">Tax rate %</Label>
              <Input id="ws-tax-rate" type="number" min={0} max={100} step="0.001" value={String(form.taxRate)} onChange={(e) => set("taxRate", e.target.value)} data-testid="input-ws-tax-rate" />
            </div>
            <p className="col-span-2 -mt-1 text-xs text-muted-foreground">Added to new invoices and revenue in Finance; you can change it on each record.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Default language</Label>
            <Select value={form.defaultLanguage} onValueChange={(v) => set("defaultLanguage", v)}>
              <SelectTrigger data-testid="select-ws-language"><SelectValue /></SelectTrigger>
              <SelectContent>{LANGUAGES.map((l) => <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Timezone</Label>
            <Select value={form.timezone} onValueChange={(v) => set("timezone", v)}>
              <SelectTrigger data-testid="select-ws-timezone"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-72">{tzList.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <Button onClick={() => save.mutate()} disabled={!changed || save.isPending} data-testid="button-ws-save">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </div>
      </DataCard>

      <DataCard icon={Puzzle} title="Modules" description={`Switch off what your business does not use; it disappears from the menu. Your plan: ${ws.planName}.`}>
        <ul className="divide-y divide-border">
          {ws.modules.map((m) => {
            const locked = !m.available;
            return (
              <li key={m.id} className="flex items-center justify-between gap-4 py-3" data-testid={`row-module-${m.id}`}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    {m.label}
                    {m.status === "coming_soon" && <Badge variant="secondary">Coming soon</Badge>}
                    {m.reason === "plan" && <Badge variant="outline" className="gap-1"><Lock className="h-3 w-3" />Not in your plan</Badge>}
                    {m.reason === "admin" && <Badge variant="outline" className="gap-1"><Lock className="h-3 w-3" />Off by platform</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{m.description}</p>
                </div>
                {m.reason === "plan" ? (
                  <Button asChild size="sm" variant="outline" data-testid={`button-upgrade-${m.id}`}><Link href="/app/billing?tab=plans">Upgrade</Link></Button>
                ) : (
                  <Switch
                    checked={m.enabled}
                    disabled={locked || toggle.isPending}
                    onCheckedChange={(enabled) => toggle.mutate({ module: m.id, enabled })}
                    aria-label={`${m.label} on or off`}
                    data-testid={`switch-module-${m.id}`}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </DataCard>

      <RetentionSetting />
      <DataRetentionCard />
    </div>
  );
}
