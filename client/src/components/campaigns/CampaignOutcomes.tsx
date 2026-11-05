/**
 * CAL-07: a campaign's calls by outcome — counts, a filtered list, and the CSV export of just those calls.
 */
import { useMemo, useState } from "react";
import { Download, ListChecks } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type CallWithOutcome = {
  id: string; phoneNumber?: string | null; toNumber?: string | null; status?: string | null; aiSummary?: string | null;
  startedAt?: string | null; createdAt?: string; outcome?: string | null; outcomeLabel?: string | null;
};

export function CampaignOutcomes({ campaignId, calls }: { campaignId: string; calls: CallWithOutcome[] }) {
  const { toast } = useToast();
  const [selected, setSelected] = useState<string | null>(null);
  const counts = useMemo(() => {
    const m = new Map<string, { label: string; n: number }>();
    for (const c of calls) if (c.outcome) m.set(c.outcome, { label: c.outcomeLabel ?? c.outcome, n: (m.get(c.outcome)?.n ?? 0) + 1 });
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [calls]);
  const shown = selected ? calls.filter((c) => c.outcome === selected) : [];
  const exportCsv = async () => {
    try {
      const blob = await (await apiRequest("GET", `/api/campaigns/${campaignId}/export${selected ? `?outcome=${encodeURIComponent(selected)}` : ""}`)).blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `campaign-${selected ?? "all"}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(href);
    } catch (e) {
      toast({ title: "Export failed", description: errText(e), variant: "destructive" });
    }
  };
  return (
    <Card className="space-y-3 p-6" data-testid="campaign-outcomes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 text-lg font-semibold"><ListChecks className="h-5 w-5" />Call outcomes</h3>
        <Button size="sm" variant="outline" onClick={exportCsv} data-testid="button-export-outcome">
          <Download className="mr-1 h-4 w-4" />Export {selected ? counts.find(([k]) => k === selected)?.[1].label : "all"}
        </Button>
      </div>
      {!counts.length ? <p className="text-sm text-muted-foreground">Outcomes appear here a minute after each answered call ends.</p> : (
        <div className="flex flex-wrap gap-2" data-testid="outcome-counts">
          {counts.map(([key, v]) => (
            <button key={key} type="button" onClick={() => setSelected(selected === key ? null : key)} data-testid={`outcome-${key}`}>
              <Badge variant={selected === key ? "default" : "outline"}>{v.label} · {v.n}</Badge>
            </button>
          ))}
        </div>
      )}
      {selected && (
        <div className="divide-y rounded-md border text-sm" data-testid="outcome-calls">
          {shown.map((c) => (
            <div key={c.id} className="flex flex-wrap gap-x-4 gap-y-1 p-2">
              <span className="font-medium">{c.phoneNumber || c.toNumber || "—"}</span>
              <span className="text-muted-foreground">{new Date(c.startedAt ?? c.createdAt ?? Date.now()).toLocaleString()}</span>
              {c.aiSummary && <span className="w-full text-muted-foreground">{c.aiSummary}</span>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
