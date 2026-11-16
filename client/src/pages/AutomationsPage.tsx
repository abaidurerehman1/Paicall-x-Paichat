/**
 * PLT-09: list of automations (triggers → conditions → actions across channels); CMP-05: replies to them.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Loader2, Pause, Play, Plus, Trash2, Workflow } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { TRIGGERS, type TriggerType } from "@/components/automations/catalog";
import { CampaignReplies } from "@/components/automations/CampaignReplies";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";

export type AutomationSummary = {
  id: string; name: string; description: string | null; status: "draft" | "active" | "paused"; trigger: { type: TriggerType; config: any };
  publishedVersion: number | null; counts?: { live: number; completed: number; exited: number; failed: number }; updatedAt: string;
};

const KEY = "/api/automations";
const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^\d+:\s*/, "") : "Something went wrong");
export const STATUS_VARIANT = { draft: "secondary", active: "default", paused: "outline" } as const;

export default function AutomationsPage() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const { data, isLoading } = useQuery<{ data: AutomationSummary[] }>({ queryKey: [KEY], refetchInterval: 15_000 });
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", KEY, { name: "New automation" })).json(),
    onSuccess: (r) => { queryClient.invalidateQueries({ queryKey: [KEY] }); navigate(`/app/automations/${r.data.id}`); },
    onError: (e) => toast({ title: "Could not create", description: errText(e), variant: "destructive" }),
  });
  const action = useMutation({
    mutationFn: async ({ id, op }: { id: string; op: "activate" | "pause" | "delete" }) =>
      (await apiRequest(op === "delete" ? "DELETE" : "POST", op === "delete" ? `${KEY}/${id}` : `${KEY}/${id}/${op}`)).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const items = data?.data ?? [];
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get("tab") === "replies" ? "replies" : "automations"));

  return (
    <div className="space-y-6" data-testid="automations-page">
      <PageHeader
        title="Automations"
        description="Multi-step follow-ups across calls, WhatsApp, SMS and email: when something happens, do the next steps for each contact."
        icon={Workflow}
        actions={<Button onClick={() => create.mutate()} disabled={create.isPending} data-testid="button-new-automation"><Plus className="mr-2 h-4 w-4" />New automation</Button>}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="automations" data-testid="tab-automations">Automations</TabsTrigger>
          <TabsTrigger value="replies" data-testid="tab-replies">Replies</TabsTrigger>
        </TabsList>
        <TabsContent value="replies" className="mt-4"><CampaignReplies /></TabsContent>
        <TabsContent value="automations" className="mt-4">
      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      ) : !items.length ? (
        <EmptyState icon={Workflow} title="No automations yet" description="Example: when a lead arrives → send WhatsApp → wait 1 hour → if no reply, call → if interested, book a meeting." />
      ) : (
        <div className="grid gap-3" data-testid="list-automations">
          {items.map((a) => {
            const T = TRIGGERS[a.trigger?.type]?.icon ?? Workflow;
            return (
              <Card key={a.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid={`automation-${a.id}`}>
                <Link href={`/app/automations/${a.id}`} className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium hover:underline">{a.name}</span>
                    <Badge variant={STATUS_VARIANT[a.status]}>{a.status}</Badge>
                    {a.publishedVersion && <span className="text-xs text-muted-foreground">v{a.publishedVersion}</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><T className="h-3 w-3" />{TRIGGERS[a.trigger?.type]?.label ?? "Trigger"}</span>
                    {a.counts && <span>{a.counts.live} in progress · {a.counts.completed} completed · {a.counts.exited} stopped</span>}
                  </div>
                </Link>
                <div className="flex shrink-0 gap-2">
                  {a.status === "active" ? (
                    <Button variant="outline" size="sm" onClick={() => action.mutate({ id: a.id, op: "pause" })}><Pause className="mr-1 h-4 w-4" />Pause</Button>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => action.mutate({ id: a.id, op: "activate" })}><Play className="mr-1 h-4 w-4" />Activate</Button>
                  )}
                  <Button variant="ghost" size="icon" aria-label="Delete" onClick={async () => { if (await confirm({ title: `Delete "${a.name}"?`, description: "Contacts in it stop. This can't be undone.", confirmLabel: "Delete", destructive: true })) action.mutate({ id: a.id, op: "delete" }); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
