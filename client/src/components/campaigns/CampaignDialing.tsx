/**
 * CAL-03 / 04 / 05 / 06 / 09 on a campaign: who it calls (lists and segments to include / leave out, or an imported
 * file), its retry rules and pacing, what happens when a machine answers, why it is waiting, and the attempts per
 * contact with the next retry.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Gauge, History, Loader2, RefreshCw, Sparkles, Upload, Users, Voicemail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AuthStorage } from "@/lib/auth-storage";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { ImportWizard } from "@/components/contacts/ImportWizard";
import { useLists } from "@/components/contacts/ContactLists";
import { CallerIdCard } from "@/components/campaigns/CallerIds";
import {
  CALL_RESULT_LABEL, RETRYABLE, VOICEMAIL_ACTION_LABEL, VOICEMAIL_ACTIONS, type CallResult, type DialRules, type VoicemailRules,
} from "@shared/campaign-dialing";

type RulesResponse = { rules: DialRules; caps: { maxConcurrent: number; maxPerDay: number | null }; provider: string; dialStatus: string | null };
type Attempt = {
  id: string; name: string; phone: string; status: string; attempts: number; lastAttemptAt: string | null; lastResult: CallResult | null; nextCallAt: string | null;
  history: Array<{ attempt: number; result: CallResult; at: string; decision: string; detail: string | null }>;
};

const refresh = (id: string) => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`/api/campaigns/${id}`) });

export function CampaignDialing({ campaignId, campaignName }: { campaignId: string; campaignName: string }) {
  const [importing, setImporting] = useState(false);
  return (
    <div className="space-y-4" data-testid="campaign-dialing">
      <AudienceCard campaignId={campaignId} onImport={() => setImporting(true)} />
      <RulesCard campaignId={campaignId} />
      <CallerIdCard campaignId={campaignId} />
      <AttemptsCard campaignId={campaignId} />
      {importing && <ImportWizard target={{ type: "campaign", id: campaignId, name: campaignName }} onClose={() => { setImporting(false); refresh(campaignId); }} />}
    </div>
  );
}

function AudienceCard({ campaignId, onImport }: { campaignId: string; onImport: () => void }) {
  const { toast } = useToast();
  const { data: lists } = useLists();
  const { data } = useQuery<{ data: { include: string[]; exclude: string[] } }>({ queryKey: [`/api/campaigns/${campaignId}/audience`], staleTime: 0 });
  const [a, setA] = useState<{ include: string[]; exclude: string[] }>({ include: [], exclude: [] });
  useEffect(() => { if (data?.data) setA(data.data); }, [data?.data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `/api/campaigns/${campaignId}/audience`, a)).json(),
    onSuccess: (r: { data: { added: number; removed: number } }) => { refresh(campaignId); toast({ title: "Audience saved", description: `${r.data.added} added, ${r.data.removed} left out` }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const toggle = (kind: "include" | "exclude", id: string, on: boolean) => {
    const other = kind === "include" ? "exclude" : "include";
    setA({ ...a, [kind]: on ? [...a[kind], id] : a[kind].filter((x) => x !== id), [other]: a[other].filter((x) => x !== id) } as typeof a);
  };
  const all = lists?.data ?? [];
  return (
    <DataCard icon={Users} title="Who this campaign calls" description="Lists and segments (reused across campaigns), minus the lists to leave out; or import a file. Segments are re-read when the campaign starts."
      actions={<Button size="sm" variant="outline" onClick={onImport} data-testid="button-campaign-import"><Upload className="mr-1 h-4 w-4" />Import Excel / CSV</Button>}>
      {!all.length ? <p className="text-sm text-muted-foreground">No lists yet: create them on the Contacts page, or import a file.</p> : (
        <div className="space-y-3 text-sm">
          <div className="divide-y rounded-md border" data-testid="audience-lists">
            {all.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-3 p-2">
                <span className="min-w-0 flex-1 truncate">{l.name} <span className="text-xs text-muted-foreground">({l.count}{l.kind === "segment" ? ", segment" : ""})</span></span>
                <label className="flex items-center gap-1"><Checkbox checked={a.include.includes(l.id)} onCheckedChange={(v) => toggle("include", l.id, Boolean(v))} data-testid={`include-${l.id}`} />Call</label>
                <label className="flex items-center gap-1"><Checkbox checked={a.exclude.includes(l.id)} onCheckedChange={(v) => toggle("exclude", l.id, Boolean(v))} data-testid={`exclude-${l.id}`} />Leave out</label>
              </div>
            ))}
          </div>
          <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-audience">{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Apply</Button>
        </div>
      )}
    </DataCard>
  );
}

function RulesCard({ campaignId }: { campaignId: string }) {
  const { toast } = useToast();
  const key = `/api/campaigns/${campaignId}/dial-rules`;
  const { data } = useQuery<{ data: RulesResponse }>({ queryKey: [key], staleTime: 0, refetchInterval: 30_000 });
  const [r, setR] = useState<DialRules | null>(null);
  useEffect(() => { if (data?.data && !r) setR(data.data.rules); }, [data?.data, r]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key, r)).json(),
    onSuccess: () => { refresh(campaignId); toast({ title: "Retries and pacing saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!r || !data) return null;
  const elevenLabs = !["plivo", "twilio_openai"].includes(data.data.provider);
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <DataCard icon={Gauge} title="Retries and pacing" description="How often unanswered people are tried again, and how fast the campaign dials.">
      <div className="space-y-4 text-sm" data-testid="dial-rules">
        {data.data.dialStatus && <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2" data-testid="dial-status">Waiting: {data.data.dialStatus}</div>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1"><Label>Calls per contact (incl. the first)</Label><Input type="number" min={1} max={10} value={r.retry.maxAttempts} onChange={(e) => setR({ ...r, retry: { ...r.retry, maxAttempts: Number(e.target.value) } })} data-testid="input-max-attempts" /></div>
          <div className="space-y-1"><Label>At least … hours apart</Label><Input type="number" min={0.25} step={0.25} value={r.retry.minGapMinutes / 60} onChange={(e) => setR({ ...r, retry: { ...r.retry, minGapMinutes: Math.round(Number(e.target.value) * 60) } })} data-testid="input-gap-hours" /></div>
          <label className="flex items-center gap-2 pt-6"><Switch checked={r.retry.rotateTimeOfDay} onCheckedChange={(v) => setR({ ...r, retry: { ...r.retry, rotateTimeOfDay: v } })} />Try a different time of day</label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span>Retry when:</span>
          {RETRYABLE.map((x) => (
            <label key={x} className="flex items-center gap-1" title={x === "voicemail" && r.voicemail.action !== "off" ? "Set by 'When a machine answers' below" : undefined}>
              <Checkbox checked={r.retry.retryOn.includes(x)} data-testid={`retry-on-${x}`} disabled={x === "voicemail" && r.voicemail.action !== "off"}
                onCheckedChange={(v) => setR({ ...r, retry: { ...r.retry, retryOn: v ? [...r.retry.retryOn, x] : r.retry.retryOn.filter((y) => y !== x) } })} />{CALL_RESULT_LABEL[x]}</label>
          ))}
          <span className="text-xs text-muted-foreground">Answered calls (interested, not interested…) are never retried.</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="space-y-1"><Label>Calls at once</Label><Input type="number" min={1} max={data.data.caps.maxConcurrent} value={r.pacing.maxConcurrent} onChange={(e) => setR({ ...r, pacing: { ...r.pacing, maxConcurrent: Number(e.target.value) } })} data-testid="input-max-concurrent" /></div>
          <div className="space-y-1"><Label>Per hour</Label><Input type="number" min={1} value={r.pacing.perHour ?? ""} placeholder="No limit" onChange={(e) => setR({ ...r, pacing: { ...r.pacing, perHour: num(e.target.value) } })} /></div>
          <div className="space-y-1"><Label>Per day</Label><Input type="number" min={1} value={r.pacing.perDay ?? ""} placeholder="No limit" onChange={(e) => setR({ ...r, pacing: { ...r.pacing, perDay: num(e.target.value) } })} data-testid="input-per-day" /></div>
          <div className="space-y-1"><Label>Per caller ID per day</Label><Input type="number" min={1} value={r.pacing.perCallerIdPerDay ?? ""} placeholder="No limit" onChange={(e) => setR({ ...r, pacing: { ...r.pacing, perCallerIdPerDay: num(e.target.value) } })} /></div>
        </div>
        <p className="text-xs text-muted-foreground">
          Your plan allows up to {data.data.caps.maxConcurrent} calls at once{data.data.caps.maxPerDay ? ` and ${data.data.caps.maxPerDay} a day` : ""}. Calling hours, Do-not-call and the frequency cap always apply.
          {elevenLabs && " This agent's engine dials in batches: each batch takes at most the calls-at-once limit, and the next one starts when it has finished."}
        </p>
        <VoicemailSection campaignId={campaignId} value={r.voicemail} supported={!elevenLabs}
          onChange={(voicemail) => setR({
            ...r, voicemail,
            retry: {
              ...r.retry,
              retryOn: voicemail.action === "retry" ? [...new Set<CallResult>([...r.retry.retryOn, "voicemail"])]
                : voicemail.action === "off" ? r.retry.retryOn : r.retry.retryOn.filter((x) => x !== "voicemail"),
            },
          })} />
        <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-dial-rules">Save</Button>
      </div>
    </DataCard>
  );
}

/** CAL-09: what happens when an answering machine picks up. */
function VoicemailSection({ campaignId, value, supported, onChange }: { campaignId: string; value: VoicemailRules; supported: boolean; onChange: (v: VoicemailRules) => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<"upload" | "generate" | null>(null);
  const upload = async (file: File) => {
    setBusy("upload");
    try {
      const fd = new FormData();
      fd.append("audio", file);
      const auth = AuthStorage.getAuthHeader();
      const res = await fetch("/api/audio/upload", { method: "POST", body: fd, headers: auth ? { Authorization: auth } : {} });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.url) throw new Error(body?.error || "Upload failed");
      onChange({ ...value, audioUrl: body.url });
    } catch (e) {
      toast({ title: "Not uploaded", description: errText(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const generate = async () => {
    setBusy("generate");
    try {
      const res = await (await apiRequest("POST", `/api/campaigns/${campaignId}/voicemail/recording`, { text: value.text })).json();
      onChange({ ...value, audioUrl: res.data.audioUrl });
    } catch (e) {
      toast({ title: "Not generated", description: errText(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3 rounded-md border p-3" data-testid="voicemail-settings">
      <div className="flex flex-wrap items-center gap-3">
        <Voicemail className="h-4 w-4 text-muted-foreground" />
        <Label className="font-medium">When a machine answers</Label>
        <Select value={value.action} onValueChange={(action) => onChange({ ...value, action: action as VoicemailRules["action"] })} disabled={!supported && value.action === "off"}>
          <SelectTrigger className="w-80" data-testid="select-voicemail-action"><SelectValue /></SelectTrigger>
          <SelectContent>{VOICEMAIL_ACTIONS.map((a) => <SelectItem key={a} value={a}>{VOICEMAIL_ACTION_LABEL[a]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {!supported && <p className="text-xs text-muted-foreground">Voicemail handling needs a Plivo or Twilio + OpenAI agent (ElevenLabs places its calls itself).</p>}
      {value.action === "message" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Played after the beep, then the call ends. Upload an MP3 / WAV, or write the message and generate it in the agent's voice.</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-3 py-1.5 text-xs hover:bg-muted">
              {busy === "upload" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}Upload recording
              <input type="file" accept="audio/mpeg,audio/wav,.mp3,.wav" className="hidden" data-testid="input-voicemail-file" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
            {value.audioUrl && <audio controls src={value.audioUrl} className="h-8" data-testid="voicemail-audio" />}
            {value.audioUrl && <Button size="sm" variant="ghost" onClick={() => onChange({ ...value, audioUrl: null })}>Remove</Button>}
          </div>
          <Textarea rows={2} value={value.text ?? ""} placeholder="Hi {{first_name}}, this is Sara from Palm Homes about the villa launch. Call us back on 04 123 4567." onChange={(e) => onChange({ ...value, text: e.target.value })} data-testid="input-voicemail-text" />
          <Button size="sm" variant="outline" onClick={generate} disabled={busy !== null || !(value.text ?? "").trim()} data-testid="button-generate-voicemail">
            {busy === "generate" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}Generate recording from the text
          </Button>
        </div>
      )}
      {value.action === "ai_message" && (
        <div className="space-y-1">
          <Label className="text-xs">What the message should say</Label>
          <Textarea rows={3} value={value.text ?? ""} placeholder="Introduce Sara from Palm Homes, mention the new villas in Dubai Hills from AED 2M, ask them to call back on 04 123 4567." onChange={(e) => onChange({ ...value, text: e.target.value })} data-testid="input-voicemail-brief" />
          <p className="text-xs text-muted-foreground">For each person AI writes a short message from this (with their name and details) and leaves it in the agent's voice after the beep.</p>
        </div>
      )}
      {value.action === "retry" && <p className="text-xs text-muted-foreground">Hangs up and tries again later, by the retry rules above (calls per contact and time apart).</p>}
      {value.action === "hangup" && <p className="text-xs text-muted-foreground">Hangs up at once; the contact is not called again.</p>}
    </div>
  );
}

function AttemptsCard({ campaignId }: { campaignId: string }) {
  const { data } = useQuery<{ data: Attempt[] }>({ queryKey: [`/api/campaigns/${campaignId}/attempts`], staleTime: 0, refetchInterval: 20_000 });
  const rows = (data?.data ?? []).filter((r) => r.attempts > 0 || r.nextCallAt);
  return (
    <DataCard icon={History} title="Attempts per contact" description="Each call, how it ended, and the next retry."
      actions={<Button size="sm" variant="ghost" onClick={() => refresh(campaignId)} aria-label="Refresh"><RefreshCw className="h-4 w-4" /></Button>}>
      {!rows.length ? <p className="text-sm text-muted-foreground">No calls yet.</p> : (
        <div className="overflow-x-auto" data-testid="attempts-table">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Contact</th><th className="p-2">Attempts</th><th className="p-2">Calls</th><th className="p-2">Next retry</th></tr></thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id} data-testid={`attempts-${r.id}`}>
                  <td className="p-2"><div className="font-medium">{r.name || r.phone}</div><div className="text-xs text-muted-foreground">{r.phone}</div></td>
                  <td className="p-2">{r.attempts}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">{r.history.map((h) => <Badge key={h.attempt} variant={h.result === "answered" ? "default" : "outline"} title={h.detail ?? undefined}>{h.attempt}. {CALL_RESULT_LABEL[h.result]} · {new Date(h.at).toLocaleString()}</Badge>)}</div>
                  </td>
                  <td className="whitespace-nowrap p-2" data-testid="next-retry">{r.nextCallAt ? new Date(r.nextCallAt).toLocaleString() : r.status === "pending" ? "Not called yet" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DataCard>
  );
}
