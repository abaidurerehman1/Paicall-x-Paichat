/**
 * AGT-07: Voices → Pronunciation. How brand names and places are said on calls ("Business Bay" → "biz-ness bay"). Saved
 * for the whole workspace: ElevenLabs agents get it as a pronunciation dictionary, OpenAI realtime calls in their
 * instructions.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { MAX_PRONUNCIATIONS, type Pronunciation } from "@shared/voice";

const KEY = ["/api/workspace/pronunciations"];

export function PronunciationEditor() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: { entries: Pronunciation[] } }>({ queryKey: KEY });
  const [rows, setRows] = useState<Pronunciation[]>([]);
  useEffect(() => { if (data) setRows(data.data.entries.length ? data.data.entries : [{ term: "", sayAs: "" }]); }, [data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/workspace/pronunciations", { entries: rows.filter((r) => r.term.trim() || r.sayAs.trim()) })).json(),
    onSuccess: (r) => {
      queryClient.setQueryData(KEY, { data: { entries: r.data.entries } });
      const failed = r.data.failed as Array<{ agent: string; error: string }>;
      toast({
        title: "Pronunciations saved",
        description: `${r.data.agentsUpdated} ElevenLabs agent(s) updated; OpenAI calls use them from the next call.${failed.length ? ` Not updated: ${failed.map((f) => f.agent).join(", ")}.` : ""}`,
        variant: failed.length ? "destructive" : undefined,
      });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const set = (i: number, patch: Partial<Pronunciation>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Card className="space-y-4 p-4" data-testid="pronunciation-editor">
      <div>
        <h3 className="font-semibold">Pronunciation</h3>
        <p className="text-sm text-muted-foreground">How your AI agents say brand names, areas and people's names on every call. Write the word as it appears, then how it sounds.</p>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_1fr_40px] gap-2 text-xs font-medium text-muted-foreground sm:grid"><span>Word or name</span><span>Say it as</span><span /></div>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_40px]" data-testid={`pronunciation-row-${i}`}>
              <Input aria-label="Word or name" placeholder="Business Bay" value={r.term} maxLength={80} onChange={(e) => set(i, { term: e.target.value })} data-testid={`input-term-${i}`} />
              <Input aria-label="Say it as" placeholder="biz-ness bay" value={r.sayAs} maxLength={120} onChange={(e) => set(i, { sayAs: e.target.value })} data-testid={`input-say-as-${i}`} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${r.term || "row"}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" disabled={rows.length >= MAX_PRONUNCIATIONS} onClick={() => setRows([...rows, { term: "", sayAs: "" }])} data-testid="button-add-pronunciation">
              <Plus className="mr-1 h-4 w-4" />Add
            </Button>
            <Button type="button" size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-pronunciations">
              {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
