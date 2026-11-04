/**
 * DSH-05: /app/attention — everything waiting for a person, across modules, most urgent first: approvals,
 * quotes to approve, guest emergencies, conversations handed to a person, guest messages to check, overdue
 * tasks, finance checks, failed integrations, hot leads, double bookings, low stock. Approve / reject /
 * resolve right here, or open the record. Team members see what their role allows.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Loader2, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

export type AttentionItem = {
  kind: string; id: string; title: string; detail: string | null; link: string;
  severity: "critical" | "high" | "normal"; at: string | null; actions: Array<"approve" | "reject" | "resolve">;
};
export type AttentionData = { items: AttentionItem[]; counts: Record<string, number>; total: number; critical: number };

export const ATTENTION_KEY = "/api/attention";

const KIND_LABEL: Record<string, string> = {
  approval: "Approval", quote_approval: "Quote", emergency: "Emergency", handover: "Conversation", guest_message: "Guest message",
  overdue_task: "Overdue task", finance_flag: "Finance check", integration: "Integration", hot_lead: "Hot lead",
  double_booking: "Double booking", low_stock: "Low stock",
};
const SEVERITY_CLASS: Record<AttentionItem["severity"], string> = {
  critical: "border-l-4 border-l-destructive",
  high: "border-l-4 border-l-amber-500",
  normal: "border-l-4 border-l-muted",
};

const when = (at: string | null) => (at ? new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

export default function AttentionPage() {
  const { toast } = useToast();
  const [kind, setKind] = useState<string | null>(null);
  const { data, isLoading, isFetching, refetch } = useQuery<{ data: AttentionData }>({ queryKey: [ATTENTION_KEY], refetchInterval: 60_000, staleTime: 10_000, refetchOnMount: true });

  const act = useMutation({
    mutationFn: async ({ item, action }: { item: AttentionItem; action: "approve" | "reject" | "resolve" }) => {
      if (item.kind === "quote_approval") return (await apiRequest("POST", "/api/finance/approvals/approve", { kind: "quote", id: item.id })).json();
      if (action === "resolve") return (await apiRequest("POST", `/api/finance/checks/${item.id}/resolve`, { note: "Resolved from Needs attention" })).json();
      return (await apiRequest("POST", `/api/approvals/${item.id}/decide`, { decision: action })).json();
    },
    onSuccess: (_r, { action }) => {
      toast({ title: action === "reject" ? "Rejected" : action === "resolve" ? "Resolved" : "Approved" });
      queryClient.invalidateQueries({ queryKey: [ATTENTION_KEY] });
    },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });

  const d = data?.data;
  const items = (d?.items ?? []).filter((i) => !kind || i.kind === kind);
  const kinds = Object.entries(d?.counts ?? {}).filter(([, n]) => n > 0);

  return (
    <div className="space-y-4" data-testid="attention-page">
      <PageHeader
        icon={AlertTriangle}
        title="Needs attention"
        description="Decisions and problems waiting for a person, across your business."
        actions={<Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching} data-testid="button-attention-refresh"><RefreshCw className={`h-4 w-4 mr-2 ${isFetching ? "animate-spin" : ""}`} />Refresh</Button>}
      />

      {kinds.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="attention-filters">
          <Button size="sm" variant={kind ? "outline" : "default"} onClick={() => setKind(null)}>All ({d?.total ?? 0})</Button>
          {kinds.map(([k, n]) => (
            <Button key={k} size="sm" variant={kind === k ? "default" : "outline"} onClick={() => setKind(k)} data-testid={`filter-${k}`}>{KIND_LABEL[k] ?? k} ({n})</Button>
          ))}
        </div>
      )}

      {isLoading ? <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div> : !items.length ? (
        <Card className="flex flex-col items-center gap-2 p-10 text-center" data-testid="attention-empty">
          <CheckCircle2 className="h-8 w-8 text-green-600" />
          <p className="font-medium">Nothing waiting for you</p>
          <p className="text-sm text-muted-foreground">New approvals, problems and hot leads appear here as they happen.</p>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <Card key={`${item.kind}:${item.id}`} className={`flex flex-wrap items-center gap-3 p-3 ${SEVERITY_CLASS[item.severity]}`} data-testid={`attention-${item.kind}-${item.id}`}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {item.severity === "critical" && <AlertTriangle className="h-4 w-4 text-destructive" />}
                  <Badge variant={item.severity === "critical" ? "destructive" : "secondary"}>{KIND_LABEL[item.kind] ?? item.kind}</Badge>
                  <span className="font-medium">{item.title}</span>
                </div>
                {item.detail && <p className="mt-1 truncate text-sm text-muted-foreground">{item.detail}</p>}
                {item.at && <p className="mt-0.5 text-xs text-muted-foreground">{when(item.at)}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {item.actions.includes("approve") && <Button size="sm" onClick={() => act.mutate({ item, action: "approve" })} disabled={act.isPending} data-testid="button-attention-approve"><Check className="h-4 w-4 mr-1" />Approve</Button>}
                {item.actions.includes("reject") && <Button size="sm" variant="outline" onClick={() => act.mutate({ item, action: "reject" })} disabled={act.isPending} data-testid="button-attention-reject"><X className="h-4 w-4 mr-1" />Reject</Button>}
                {item.actions.includes("resolve") && <Button size="sm" variant="outline" onClick={() => act.mutate({ item, action: "resolve" })} disabled={act.isPending} data-testid="button-attention-resolve"><Check className="h-4 w-4 mr-1" />Resolve</Button>}
                <Button size="sm" variant="ghost" asChild><Link href={item.link} data-testid="link-attention-open">Open<ArrowRight className="h-4 w-4 ml-1" /></Link></Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
