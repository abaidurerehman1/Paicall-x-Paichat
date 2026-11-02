/** CAL-01 / CAL-02: calls that were not placed (blocked) or moved to later (postponed), and why. */
import { useQuery } from "@tanstack/react-query";
import { Clock, Loader2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/layout/EmptyState";
import { REASON_LABEL } from "./api";

type Event = { id: string; phone: string; decision: "blocked" | "deferred"; reason: string; detail: string | null; purpose: string; campaignId: string | null; retryAt: string | null; createdAt: string };
type Summary = { decision: string; reason: string; n: number };

const PURPOSE_LABEL: Record<string, string> = { campaign: "Campaign", automation: "Automation", test: "Test call" };

export function ComplianceLogPanel({ campaignId }: { campaignId?: string }) {
  const url = `/api/calling/events?limit=200${campaignId ? `&campaignId=${campaignId}` : ""}`;
  const { data, isLoading } = useQuery<{ data: Event[]; summary: Summary[] }>({ queryKey: [url], staleTime: 0, refetchInterval: 30_000 });
  const events = data?.data ?? [];
  const total = (decision: string) => (data?.summary ?? []).filter((s) => s.decision === decision).reduce((n, s) => n + s.n, 0);

  return (
    <Card className="p-4 space-y-4" data-testid="panel-compliance-log">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Blocked and postponed calls</h2>
          <p className="text-sm text-muted-foreground">Every dial that the rules stopped or moved to a later time.</p>
        </div>
        <div className="flex gap-2">
          <Badge variant="destructive" data-testid="text-blocked-count">{total("blocked").toLocaleString()} blocked</Badge>
          <Badge variant="outline" data-testid="text-deferred-count">{total("deferred").toLocaleString()} postponed</Badge>
        </div>
      </div>
      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : events.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="Nothing blocked yet" description="Calls stopped by the do-not-call list, consent, the call cap or calling hours show up here." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Number</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>Why</TableHead>
                <TableHead>From</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.map((e) => (
                <TableRow key={e.id} data-testid={`row-event-${e.id}`}>
                  <TableCell className="text-sm whitespace-nowrap">{new Date(e.createdAt).toLocaleString()}</TableCell>
                  <TableCell className="font-mono text-sm whitespace-nowrap">{e.phone}</TableCell>
                  <TableCell>
                    {e.decision === "blocked" ? (
                      <Badge variant="destructive">Not called</Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1 whitespace-nowrap"><Clock className="h-3 w-3" />{e.retryAt ? `Later: ${new Date(e.retryAt).toLocaleString()}` : "Later"}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    <div className="font-medium">{REASON_LABEL[e.reason] ?? e.reason}</div>
                    {e.detail && <div className="text-muted-foreground">{e.detail}</div>}
                  </TableCell>
                  <TableCell className="text-sm">{PURPOSE_LABEL[e.purpose] ?? e.purpose}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}
