/**
 * PLT-14: Settings → Business — how long call recordings, transcripts and messages are kept. A daily job deletes
 * what is older (recordings also at ElevenLabs / Twilio where possible).
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { RETENTION_CHOICES, type RetentionSettings } from "@shared/privacy";

const KEY = "/api/privacy/retention";
const LABEL: Record<number, string> = { 30: "30 days", 60: "60 days", 90: "90 days", 180: "6 months", 365: "1 year", 730: "2 years", 1095: "3 years" };
const ROWS: Array<{ key: keyof RetentionSettings; label: string; hint: string }> = [
  { key: "recordingsDays", label: "Call recordings", hint: "Audio of AI and staff calls" },
  { key: "transcriptsDays", label: "Call transcripts", hint: "The written call; summaries and outcomes stay" },
  { key: "messagesDays", label: "Messages", hint: "WhatsApp, SMS, email, chat, Messenger / Instagram, with attachments" },
];

export function DataRetentionCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: RetentionSettings }>({ queryKey: [KEY], staleTime: 0 });
  const save = useMutation({
    mutationFn: async (patch: Partial<RetentionSettings>) => (await apiRequest("PUT", KEY, patch)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [KEY] }); toast({ title: "Saved", description: "Older data is deleted within the hour." }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!data) return null;
  return (
    <DataCard icon={ShieldCheck} title="Data retention" description="Personal data older than this is deleted automatically. Opt-outs, do-not-call entries and consent proof are always kept.">
      <div className="space-y-3" data-testid="data-retention">
        {ROWS.map((r) => {
          const v = data.data[r.key];
          return (
            <div key={r.key} className="flex flex-wrap items-center justify-between gap-3">
              <div><div className="text-sm font-medium">{r.label}</div><div className="text-xs text-muted-foreground">{r.hint}</div></div>
              <Select value={v == null ? "keep" : String(v)} onValueChange={(x) => save.mutate({ [r.key]: x === "keep" ? null : Number(x) })} disabled={save.isPending}>
                <SelectTrigger className="w-[180px]" data-testid={`select-retention-${r.key}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="keep">Keep</SelectItem>
                  {RETENTION_CHOICES.map((d) => <SelectItem key={d} value={String(d)}>{LABEL[d]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          );
        })}
      </div>
    </DataCard>
  );
}
