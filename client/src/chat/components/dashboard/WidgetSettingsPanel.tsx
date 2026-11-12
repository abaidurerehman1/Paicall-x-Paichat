/**
 * CHT-08: Chatbot builder → Widget. The proactive message (when and on which pages), visitor uploads, the consent
 * notice with the privacy link, and the widget's language. Saved with the chatbot.
 */
import { Plus, X } from "lucide-react";
import { Button } from "@/chat/components/ui/button";
import { Checkbox } from "@/chat/components/ui/checkbox";
import { Input } from "@/chat/components/ui/input";
import { Label } from "@/chat/components/ui/label";
import { Textarea } from "@/chat/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/chat/components/ui/select";
import { URL_RULE_TYPES, type UrlRuleType, type WidgetSettings } from "@shared/chat-widget";

const RULE_LABEL: Record<UrlRuleType, string> = { contains: "Address contains", starts_with: "Address starts with", equals: "Address is exactly" };

export function WidgetSettingsPanel({ value, onChange }: { value: WidgetSettings; onChange: (v: WidgetSettings) => void }) {
  const p = value.proactive;
  const setP = (patch: Partial<WidgetSettings["proactive"]>) => onChange({ ...value, proactive: { ...p, ...patch } });
  const c = value.consent;
  const setC = (patch: Partial<WidgetSettings["consent"]>) => onChange({ ...value, consent: { ...c, ...patch } });
  return (
    <div className="space-y-5" data-testid="widget-settings">
      <section className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox checked={p.enabled} onCheckedChange={(v) => setP({ enabled: Boolean(v) })} data-testid="check-proactive" />
          Proactive message
        </label>
        <p className="text-xs text-muted-foreground">A short message next to the chat button that invites visitors to chat; shown once per visit.</p>
        {p.enabled && (
          <div className="space-y-3 pl-6">
            <div className="space-y-1"><Label>Message</Label>
              <Input value={p.message} maxLength={300} onChange={(e) => setP({ message: e.target.value })} data-testid="input-proactive-message" /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label>After (seconds on the page)</Label>
                <Input type="number" min={0} max={600} value={p.delaySeconds} onChange={(e) => setP({ delaySeconds: Number(e.target.value) })} data-testid="input-proactive-delay" /></div>
              <label className="flex items-end gap-2 pb-2 text-sm">
                <Checkbox checked={p.exitIntent} onCheckedChange={(v) => setP({ exitIntent: Boolean(v) })} />
                Also when the visitor is about to leave
              </label>
            </div>
            <div className="space-y-2">
              <Label>Only on these pages (none = every page)</Label>
              {p.urlRules.map((r, i) => (
                <div key={i} className="flex gap-2">
                  <Select value={r.type} onValueChange={(t) => setP({ urlRules: p.urlRules.map((x, j) => (j === i ? { ...x, type: t as UrlRuleType } : x)) })}>
                    <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                    <SelectContent>{URL_RULE_TYPES.map((t) => <SelectItem key={t} value={t}>{RULE_LABEL[t]}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input value={r.value} placeholder="/pricing" onChange={(e) => setP({ urlRules: p.urlRules.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} data-testid={`input-url-rule-${i}`} />
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove page rule" onClick={() => setP({ urlRules: p.urlRules.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setP({ urlRules: [...p.urlRules, { type: "contains", value: "" }] })} data-testid="button-add-url-rule">
                <Plus className="mr-1 h-4 w-4" />Add a page rule
              </Button>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-1">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox checked={value.uploads.enabled} onCheckedChange={(v) => onChange({ ...value, uploads: { enabled: Boolean(v) } })} data-testid="check-uploads" />
          Visitors can send photos and PDFs
        </label>
        <p className="pl-6 text-xs text-muted-foreground">Up to 10 MB each; they appear in the conversation in the inbox.</p>
      </section>

      <section className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox checked={c.enabled} onCheckedChange={(v) => setC({ enabled: Boolean(v) })} data-testid="check-consent" />
          Consent notice
        </label>
        {c.enabled && (
          <div className="space-y-3 pl-6">
            <div className="space-y-1"><Label>Notice</Label><Textarea rows={2} maxLength={500} value={c.text} onChange={(e) => setC({ text: e.target.value })} data-testid="input-consent-text" /></div>
            <div className="space-y-1"><Label>Privacy policy link</Label>
              <Input type="url" placeholder="https://www.example.com/privacy" value={c.privacyUrl ?? ""} onChange={(e) => setC({ privacyUrl: e.target.value || null })} data-testid="input-privacy-url" /></div>
          </div>
        )}
      </section>

      <section className="space-y-1">
        <Label>Widget language</Label>
        <Select value={value.language} onValueChange={(v) => onChange({ ...value, language: v as WidgetSettings["language"] })}>
          <SelectTrigger className="w-64" data-testid="select-widget-language"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Automatic (the visitor's language)</SelectItem>
            <SelectItem value="en">English</SelectItem>
            <SelectItem value="ar">Arabic</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">The AI always answers in the language the visitor writes in.</p>
      </section>
    </div>
  );
}
