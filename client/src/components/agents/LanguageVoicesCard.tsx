/**
 * AGT-07: Agent → Voice → "Voice per language". For a multilingual agent: the voice to use for each language (e.g. a
 * Gulf Arabic voice for Arabic, a British voice for English). ElevenLabs agents switch to it when they detect the
 * caller's language (language detection on); OpenAI realtime calls start with the voice for the call's language.
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import VoiceSearchPicker from "@/components/VoiceSearchPicker";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { SUPPORTED_LANGUAGES, isProviderSupported } from "@/lib/languages";
import type { LanguageVoice } from "@shared/voice";

export function LanguageVoicesCard({ agentId, initial, openai, openaiVoices }: {
  agentId: string; initial: LanguageVoice[]; openai: boolean; openaiVoices: Array<{ value: string; label: string }>;
}) {
  const { toast } = useToast();
  const [rows, setRows] = useState<LanguageVoice[]>(initial);
  const languages = SUPPORTED_LANGUAGES.filter((l) => isProviderSupported(l.value, openai ? "openai" : "elevenlabs"));
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `/api/agents/${agentId}/language-voices`, { languageVoices: rows.filter((r) => r.language || r.voiceId) })).json(),
    onSuccess: (r) => {
      setRows(r.languageVoices);
      queryClient.invalidateQueries({ queryKey: ["/api/agents"] });
      toast({ title: "Voices per language saved", description: r.warning ?? (r.applied ? "The agent switches voice for these languages." : "Used from the next call.") });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const set = (i: number, patch: Partial<LanguageVoice>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="language-voices">
      <div>
        <Label>Voice per language</Label>
        <p className="text-xs text-muted-foreground">
          {openai ? "Calls in a language start with its voice." : "With language detection on, the agent switches to the voice for the caller's language."}
        </p>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[140px_1fr_36px] items-center gap-2" data-testid={`language-voice-${i}`}>
          <Select value={r.language} onValueChange={(v) => set(i, { language: v })}>
            <SelectTrigger aria-label="Language" data-testid={`select-lv-language-${i}`}><SelectValue placeholder="Language" /></SelectTrigger>
            <SelectContent>{languages.map((l) => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}</SelectContent>
          </Select>
          {openai ? (
            <Select value={r.voiceId} onValueChange={(v) => set(i, { voiceId: v })}>
              <SelectTrigger aria-label="Voice" data-testid={`select-lv-voice-${i}`}><SelectValue placeholder="Voice" /></SelectTrigger>
              <SelectContent>{openaiVoices.map((v) => <SelectItem key={v.value} value={v.value}>{v.label}</SelectItem>)}</SelectContent>
            </Select>
          ) : (
            <VoiceSearchPicker value={r.voiceId} onChange={(v) => set(i, { voiceId: v })} placeholder="Choose a voice" />
          )}
          <Button type="button" variant="ghost" size="icon" aria-label="Remove language" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { language: "", voiceId: "" }])} data-testid="button-add-language-voice">
          <Plus className="mr-1 h-4 w-4" />Add a language
        </Button>
        <Button type="button" size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-language-voices">
          {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save voices
        </Button>
      </div>
    </div>
  );
}
