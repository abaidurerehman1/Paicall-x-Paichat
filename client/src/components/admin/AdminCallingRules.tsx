/**
 * CAL-01 / CAL-02 admin: country presets for calling hours (with the compliance owner's
 * sign-off) and the platform-wide do-not-call list.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { DncListPanel } from "@/components/calling/DncListPanel";
import { DAY_SHORT, daysLabel, type CountryRule } from "@/components/calling/CallingRulesPanel";
import { errText } from "@/components/calling/api";
import { useConfirm } from "@/components/ui/confirm";

const URL = "/api/admin/calling/countries";
type Form = Omit<CountryRule, "reviewedAt"> & { holidaysText: string; isNew: boolean };

const blank = (): Form => ({
  country: "", name: "", enabled: true, days: [1, 2, 3, 4, 5], startTime: "09:00", endTime: "18:00", holidays: [], holidaysText: "",
  notes: "", legalReviewed: false, reviewedBy: "", isNew: true,
});

export function AdminCallingRules() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: CountryRule[] }>({ queryKey: [URL], staleTime: 0 });
  const [form, setForm] = useState<Form | null>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [URL] });
    queryClient.invalidateQueries({ queryKey: ["/api/calling/countries"] });
  };

  const save = useMutation({
    mutationFn: async (f: Form) => (await apiRequest("PUT", `${URL}/${f.country.trim().toUpperCase()}`, {
      name: f.name, enabled: f.enabled, days: f.days, startTime: f.startTime, endTime: f.endTime,
      holidays: f.holidaysText.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean),
      notes: f.notes || null, legalReviewed: f.legalReviewed, reviewedBy: f.reviewedBy || null,
    })).json(),
    onSuccess: () => { refresh(); setForm(null); toast({ title: "Country rule saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (country: string) => (await apiRequest("DELETE", `${URL}/${country}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Country rule removed" }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });

  // Any change to the rule itself needs a new sign-off.
  const change = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch, legalReviewed: false } : f));

  return (
    <div className="space-y-6">
      <Card className="p-4 space-y-4" data-testid="panel-country-rules">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Country calling rules</h2>
            <p className="text-sm text-muted-foreground">Allowed days, hours (in the contact's local time) and holidays per country. Workspaces apply them when “Apply country rules” is on.</p>
          </div>
          <Button onClick={() => setForm(blank())} data-testid="button-add-country"><Plus className="h-4 w-4 mr-2" />Add country</Button>
        </div>
        <Alert>
          <AlertDescription>
            The UAE, UK and US presets are starting points, not legal advice. Your legal / compliance owner must review each one and sign it off here.
          </AlertDescription>
        </Alert>
        {isLoading ? (
          <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="divide-y">
            {(data?.data ?? []).map((c) => (
              <div key={c.country} className="py-3 flex flex-wrap items-center justify-between gap-3" data-testid={`row-admin-country-${c.country}`}>
                <div className="min-w-0">
                  <div className="font-medium">{c.name} <span className="text-muted-foreground">({c.country})</span>{!c.enabled && <Badge variant="outline" className="ml-2">Off</Badge>}</div>
                  <div className="text-sm text-muted-foreground">{daysLabel(c.days)} · {c.startTime}–{c.endTime}{c.holidays.length ? ` · ${c.holidays.length} holidays` : ""}</div>
                  {c.notes && <div className="text-xs text-muted-foreground mt-1 max-w-2xl">{c.notes}</div>}
                </div>
                <div className="flex items-center gap-2">
                  {c.legalReviewed ? (
                    <Badge variant="secondary" className="gap-1"><CheckCircle2 className="h-3 w-3" />Signed off by {c.reviewedBy}{c.reviewedAt ? `, ${new Date(c.reviewedAt).toLocaleDateString()}` : ""}</Badge>
                  ) : (
                    <Badge variant="outline">Needs legal review</Badge>
                  )}
                  <Button variant="ghost" size="icon" aria-label={`Edit ${c.name}`} onClick={() => setForm({ ...c, holidaysText: c.holidays.join("\n"), notes: c.notes ?? "", reviewedBy: c.reviewedBy ?? "", isNew: false })} data-testid={`button-edit-country-${c.country}`}><Pencil className="h-4 w-4" /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Remove ${c.name}`} onClick={async () => { if (await confirm({ title: `Remove the ${c.name} rule?`, description: "Contacts there then follow the campaign's hours only.", confirmLabel: "Remove", destructive: true })) remove.mutate(c.country); }}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <DncListPanel
        baseUrl="/api/admin/calling"
        title="Platform-wide do-not-call list"
        description="Numbers no account may call (unless a workspace switches the platform list off in its calling rules)."
      />

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-lg">
          {form && (
            <>
              <DialogHeader>
                <DialogTitle>{form.isNew ? "Add a country" : `${form.name} (${form.country})`}</DialogTitle>
                <DialogDescription>Hours are in the contact's local time. Changing the rule clears its sign-off.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                <div className="grid grid-cols-[100px,1fr] gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="cc">Code</Label>
                    <Input id="cc" maxLength={2} placeholder="GB" value={form.country} disabled={!form.isNew} onChange={(e) => change({ country: e.target.value.toUpperCase() })} data-testid="input-country-code" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="cn">Name</Label>
                    <Input id="cn" value={form.name} onChange={(e) => change({ name: e.target.value })} data-testid="input-country-name" />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Allowed days</Label>
                  <div className="flex flex-wrap gap-3">
                    {DAY_SHORT.map((d, i) => (
                      <label key={d} className="flex items-center gap-1.5 text-sm">
                        <Checkbox
                          checked={form.days.includes(i)}
                          onCheckedChange={(v) => change({ days: v ? [...form.days, i].sort() : form.days.filter((x) => x !== i) })}
                          data-testid={`checkbox-day-${i}`}
                        />{d}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="cs">From</Label>
                    <Input id="cs" type="time" value={form.startTime} onChange={(e) => change({ startTime: e.target.value })} data-testid="input-country-start" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="ce">Until</Label>
                    <Input id="ce" type="time" value={form.endTime} onChange={(e) => change({ endTime: e.target.value })} data-testid="input-country-end" />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ch">Holidays (YYYY-MM-DD, one per line)</Label>
                  <Textarea id="ch" rows={3} value={form.holidaysText} onChange={(e) => change({ holidaysText: e.target.value })} data-testid="input-country-holidays" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cno">Notes</Label>
                  <Textarea id="cno" rows={2} value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="cen">Rule on</Label>
                  <Switch id="cen" checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />
                </div>
                <div className="rounded-md border p-3 space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Checkbox checked={form.legalReviewed} onCheckedChange={(v) => setForm({ ...form, legalReviewed: !!v })} data-testid="checkbox-legal-reviewed" />
                    Reviewed and signed off by legal / compliance
                  </label>
                  <Input placeholder="Reviewer's name" value={form.reviewedBy ?? ""} onChange={(e) => setForm({ ...form, reviewedBy: e.target.value })} disabled={!form.legalReviewed} data-testid="input-reviewed-by" />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setForm(null)}>Cancel</Button>
                <Button onClick={() => save.mutate(form)} disabled={save.isPending || form.country.length !== 2 || !form.name.trim() || !form.days.length} data-testid="button-save-country">
                  {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
