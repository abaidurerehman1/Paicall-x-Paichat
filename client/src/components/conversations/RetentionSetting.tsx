/**
 * Settings → Business (PLT-06): how long conversation history is kept.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

const KEY = "/api/conversations/settings";
const LABEL: Record<number, string> = { 30: "30 days", 90: "90 days", 180: "6 months", 365: "1 year", 730: "2 years" };

export function RetentionSetting() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { retentionDays: number | null; choices: number[] } }>({ queryKey: [KEY] });
  const save = useMutation({
    mutationFn: async (retentionDays: number | null) => (await apiRequest("PUT", KEY, { retentionDays })).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: "Saved" });
    },
    onError: (e) => toast({ title: "Could not save", description: e instanceof Error ? e.message : "Error", variant: "destructive" }),
  });
  if (!data) return null;
  const value = data.data.retentionDays == null ? "forever" : String(data.data.retentionDays);
  return (
    <DataCard icon={History} title="Conversation history" description="Conversations (calls, chats, WhatsApp, email) older than this are deleted automatically.">
      <Select value={value} onValueChange={(v) => save.mutate(v === "forever" ? null : Number(v))} disabled={save.isPending}>
        <SelectTrigger className="w-[200px]" data-testid="select-conversation-retention"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="forever">Keep forever</SelectItem>
          {data.data.choices.map((d) => <SelectItem key={d} value={String(d)}>{LABEL[d] ?? `${d} days`}</SelectItem>)}
        </SelectContent>
      </Select>
    </DataCard>
  );
}
