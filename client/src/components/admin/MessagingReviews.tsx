/**
 * CMP-07 (admin): campaigns and automations paused automatically for a high bounce or complaint rate. An admin
 * clears one (the owner may resume) or keeps it blocked.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Item = { id: string; name: string; owner_email: string; owner_name: string | null; paused_reason: string; review_status: string; updated_at: string; rates: { sent: number; bounced: number; complained: number } };
const KEY = "/api/admin/messaging-reviews";

export default function MessagingReviews() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Item[] }>({ queryKey: [KEY] });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: async ({ id, decision }: { id: string; decision: "clear" | "block" }) => (await apiRequest("POST", `${KEY}/${id}`, { decision, note: notes[id] })).json(),
    onSuccess: (_r, v) => { queryClient.invalidateQueries({ queryKey: [KEY] }); toast({ title: v.decision === "clear" ? "Cleared: the owner can resume" : "Kept stopped" }); },
    onError: (e: any) => toast({ title: "Not saved", description: e?.message, variant: "destructive" }),
  });
  const rows = data?.data ?? [];
  return (
    <DataCard icon={ShieldAlert} title="Sending reviews" description="Paused automatically: bounce rate above 5% or spam complaints above 0.3% in the last 7 days. Clear one once the list is cleaned.">
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : !rows.length ? <p className="text-sm text-muted-foreground">Nothing to review.</p> : (
        <table className="w-full text-sm" data-testid="messaging-reviews">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Sending</th><th className="p-2">Owner</th><th className="p-2">Why</th><th className="p-2 text-right">7 days</th><th className="p-2" /></tr></thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="p-2 font-medium">{r.name}{r.review_status === "blocked" && <Badge variant="destructive" className="ml-2">Blocked</Badge>}</td>
                <td className="p-2 text-xs">{r.owner_name}<div className="text-muted-foreground">{r.owner_email}</div></td>
                <td className="p-2 text-xs">{r.paused_reason}</td>
                <td className="p-2 text-right text-xs">{r.rates.sent} sent · {r.rates.bounced} bounced · {r.rates.complained} spam</td>
                <td className="p-2">
                  <div className="flex items-center gap-1">
                    <Input className="h-8 w-40 text-xs" placeholder="Note to the owner" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                    <Button size="sm" onClick={() => decide.mutate({ id: r.id, decision: "clear" })} data-testid={`clear-${r.id}`}>Clear</Button>
                    {r.review_status !== "blocked" && <Button size="sm" variant="destructive" onClick={() => decide.mutate({ id: r.id, decision: "block" })}>Block</Button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </DataCard>
  );
}
