/**
 * CAL-02: a workspace's calling rules: local calling hours, country presets, consent policy,
 * the opening AI disclosure / recording notice, and the call cap across campaigns.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Save } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "./api";

export type CallingRules = {
  localHours: boolean;
  countryRules: boolean;
  consentPolicy: "off" | "warn" | "block";
  disclosure: { enabled: boolean; text: string };
  recordingNotice: { enabled: boolean; text: string };
  frequencyCap: { perDay: number | null; perWeek: number | null };
  platformDnc: boolean;
};

export type CountryRule = {
  country: string; name: string; enabled: boolean; days: number[]; startTime: string; endTime: string; holidays: string[];
  notes: string | null; legalReviewed: boolean; reviewedBy: string | null; reviewedAt: string | null;
};

export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const daysLabel = (days: number[]) =>
  days.length === 7 ? "Every day" : [...days].sort().map((d) => DAY_SHORT[d]).join(", ");

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 py-4 border-b last:border-b-0">
      <div className="space-y-1 max-w-xl">
        <div className="font-medium text-sm">{title}</div>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const capValue = (v: string) => (v.trim() === "" ? null : Math.max(1, Math.floor(Number(v))) || null);

export function CallingRulesPanel() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: CallingRules }>({ queryKey: ["/api/calling/rules"], staleTime: 0 });
  const { data: countries } = useQuery<{ data: CountryRule[] }>({ queryKey: ["/api/calling/countries"], staleTime: 0 });
  const [rules, setRules] = useState<CallingRules | null>(null);
  useEffect(() => { if (data?.data) setRules(data.data); }, [data?.data]);

  const save = useMutation({
    mutationFn: async (r: CallingRules) => (await apiRequest("PUT", "/api/calling/rules", r)).json(),
    onSuccess: (res) => {
      queryClient.setQueryData(["/api/calling/rules"], res);
      toast({ title: "Calling rules saved" });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });

  if (!rules) return <Card className="p-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Card>;
  const set = (patch: Partial<CallingRules>) => setRules({ ...rules, ...patch });
  const preview = [rules.disclosure.enabled && rules.disclosure.text, rules.recordingNotice.enabled && rules.recordingNotice.text].filter(Boolean).join(" ");

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <h2 className="font-semibold">Calling hours</h2>
        <Row title="Use each contact's local time" hint="The campaign's hours apply in the contact's own time zone, worked out from the phone number (or the contact's time zone, when set). Contacts outside their hours are called later.">
          <Switch checked={rules.localHours} onCheckedChange={(v) => set({ localHours: v })} data-testid="switch-local-hours" />
        </Row>
        <Row title="Apply country rules" hint="Also keep to the allowed days, hours and holidays of the contact's country (presets below, kept by your platform admin).">
          <Switch checked={rules.countryRules} onCheckedChange={(v) => set({ countryRules: v })} data-testid="switch-country-rules" />
        </Row>
      </Card>

      <Card className="p-4">
        <h2 className="font-semibold">Consent</h2>
        <Row title="Contacts without a consent basis" hint="A consent basis (opt-in, existing customer, B2B) can be set on the contact or uploaded with the contact list. Contacts who opted out are never called.">
          <Select value={rules.consentPolicy} onValueChange={(v) => set({ consentPolicy: v as CallingRules["consentPolicy"] })}>
            <SelectTrigger className="w-[220px]" data-testid="select-consent-policy"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="warn">Warn at launch</SelectItem>
              <SelectItem value="block">Block: don't call them</SelectItem>
              <SelectItem value="off">Don't check</SelectItem>
            </SelectContent>
          </Select>
        </Row>
      </Card>

      <Card className="p-4">
        <h2 className="font-semibold">Opening notice</h2>
        <Row title="AI disclosure" hint="Spoken first on every call. {business} is replaced with your business name.">
          <Switch checked={rules.disclosure.enabled} onCheckedChange={(v) => set({ disclosure: { ...rules.disclosure, enabled: v } })} data-testid="switch-disclosure" />
        </Row>
        <Textarea
          rows={2}
          value={rules.disclosure.text}
          onChange={(e) => set({ disclosure: { ...rules.disclosure, text: e.target.value } })}
          disabled={!rules.disclosure.enabled}
          className="mb-2"
          data-testid="input-disclosure"
        />
        <Row title="Recording notice" hint="Spoken right after the disclosure, when switched on.">
          <Switch checked={rules.recordingNotice.enabled} onCheckedChange={(v) => set({ recordingNotice: { ...rules.recordingNotice, enabled: v } })} data-testid="switch-recording" />
        </Row>
        <Textarea
          rows={2}
          value={rules.recordingNotice.text}
          onChange={(e) => set({ recordingNotice: { ...rules.recordingNotice, text: e.target.value } })}
          disabled={!rules.recordingNotice.enabled}
          data-testid="input-recording"
        />
        {preview && (
          <p className="text-sm mt-3" data-testid="text-greeting-preview">
            <span className="text-muted-foreground">Calls open with: </span>“{preview}”
          </p>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="font-semibold">Call cap</h2>
        <Row title="Most calls to one number, across all campaigns" hint="Leave empty for no limit. A contact over the cap is called again once it allows.">
          <div className="flex items-center gap-2">
            <Input type="number" min={1} className="w-20" value={rules.frequencyCap.perDay ?? ""} onChange={(e) => set({ frequencyCap: { ...rules.frequencyCap, perDay: capValue(e.target.value) } })} data-testid="input-cap-day" />
            <span className="text-sm text-muted-foreground">a day</span>
            <Input type="number" min={1} className="w-20" value={rules.frequencyCap.perWeek ?? ""} onChange={(e) => set({ frequencyCap: { ...rules.frequencyCap, perWeek: capValue(e.target.value) } })} data-testid="input-cap-week" />
            <span className="text-sm text-muted-foreground">a week</span>
          </div>
        </Row>
        <Row title="Honour the platform do-not-call list" hint="Numbers your platform admin blocked for every account.">
          <Switch checked={rules.platformDnc} onCheckedChange={(v) => set({ platformDnc: v })} data-testid="switch-platform-dnc" />
        </Row>
      </Card>

      <div className="flex justify-end">
        <Button onClick={() => save.mutate(rules)} disabled={save.isPending} data-testid="button-save-calling-rules">
          {save.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}Save rules
        </Button>
      </div>

      <Card className="p-4 space-y-3">
        <div>
          <h2 className="font-semibold">Country rules in force</h2>
          <p className="text-sm text-muted-foreground">Kept by your platform admin. Contacts in other countries follow the campaign's hours only.</p>
        </div>
        {(countries?.data ?? []).some((c) => !c.legalReviewed) && (
          <Alert><AlertDescription>Presets marked “Needs legal review” are defaults, not legal advice. Check them with your compliance owner.</AlertDescription></Alert>
        )}
        <div className="divide-y">
          {(countries?.data ?? []).map((c) => (
            <div key={c.country} className="py-3 flex flex-wrap items-center justify-between gap-2" data-testid={`row-country-${c.country}`}>
              <div>
                <div className="font-medium text-sm">{c.name} <span className="text-muted-foreground">({c.country})</span>{!c.enabled && <Badge variant="outline" className="ml-2">Off</Badge>}</div>
                <div className="text-sm text-muted-foreground">
                  {daysLabel(c.days)} · {c.startTime}–{c.endTime}{c.holidays.length ? ` · ${c.holidays.length} holiday${c.holidays.length === 1 ? "" : "s"}` : ""}
                </div>
              </div>
              {c.legalReviewed ? (
                <Badge variant="secondary" className="gap-1"><CheckCircle2 className="h-3 w-3" />Signed off by {c.reviewedBy}{c.reviewedAt ? `, ${new Date(c.reviewedAt).toLocaleDateString()}` : ""}</Badge>
              ) : (
                <Badge variant="outline">Needs legal review</Badge>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
