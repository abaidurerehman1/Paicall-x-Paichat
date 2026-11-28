/**
 * DSH-01: /app — the command dashboard. Widgets for what the AI employees are doing and what needs attention, laid
 * out by the business's industry (holiday homes: arrivals, cleaning, issues, approvals; real estate: pipeline,
 * campaigns, appointments…). Each person can add, remove and reorder widgets ("Customize"), or go back to the
 * default. All widgets load in one request; each card links to its page.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowDown, ArrowUp, LayoutDashboard, Loader2, Plus, RotateCcw, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { WidgetBody } from "@/components/dashboard/CommandWidgets";
import type { WidgetId, WidgetInfo } from "@shared/dashboard-widgets";

type Layout = { widgets: WidgetId[]; custom: boolean; industry: string | null; available: Array<WidgetInfo & { id: WidgetId }> };
type WidgetsData = { widgets: Record<string, { data?: unknown; error?: string }>; ms: number };

const LAYOUT_KEY = ["/api/command-center/layout"];

export default function CommandDashboard() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  // IND-01: a new business that hasn't finished the setup wizard is taken there first.
  const { data: onboarding } = useQuery<{ data: { status: string } }>({ queryKey: ["/api/onboarding"], retry: false });
  useEffect(() => { if (onboarding?.data.status === "pending") setLocation("/app/onboarding"); }, [onboarding?.data.status, setLocation]);

  const { data: layoutRes, isLoading } = useQuery<{ data: Layout }>({ queryKey: LAYOUT_KEY });
  const layout = layoutRes?.data;
  const ids = layout?.widgets ?? [];
  const widgetsKey = `/api/command-center/widgets?ids=${ids.join(",")}`;
  const { data: widgetsRes, isFetching } = useQuery<{ data: WidgetsData }>({ queryKey: [widgetsKey], enabled: ids.length > 0, refetchInterval: 60_000 });
  const info = useMemo(() => Object.fromEntries((layout?.available ?? []).map((w) => [w.id, w])), [layout?.available]);

  const [editing, setEditing] = useState<WidgetId[] | null>(null);
  const save = useMutation({
    mutationFn: async (widgets: WidgetId[]) => (await apiRequest("PUT", "/api/command-center/layout", { widgets })).json(),
    onSuccess: (r) => { queryClient.setQueryData(LAYOUT_KEY, r); setEditing(null); toast({ title: "Dashboard saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const reset = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", "/api/command-center/layout")).json(),
    onSuccess: (r) => { queryClient.setQueryData(LAYOUT_KEY, r); setEditing(null); toast({ title: "Back to the default for your industry" }); },
  });

  if (isLoading || !layout) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const shown = editing ?? ids;
  const move = (i: number, d: -1 | 1) => { const next = [...shown]; [next[i], next[i + d]] = [next[i + d], next[i]]; setEditing(next); };

  return (
    <div className="space-y-4 p-4 sm:p-6" data-testid="command-dashboard">
      <PageHeader title="Dashboard" icon={LayoutDashboard} description="What your AI employees are doing and what needs you, at a glance."
        actions={editing ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={() => reset.mutate()} disabled={reset.isPending} data-testid="button-reset-layout"><RotateCcw className="mr-1 h-4 w-4" />Default</Button>
            <Button variant="outline" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
            <Button size="sm" onClick={() => save.mutate(editing)} disabled={save.isPending} data-testid="button-save-layout">Save</Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setEditing(ids)} data-testid="button-customize"><Settings2 className="mr-1 h-4 w-4" />Customize</Button>
        )} />

      {editing && (
        <Card className="space-y-2 p-3" data-testid="add-widgets">
          <div className="text-sm font-medium">Add a widget</div>
          <div className="flex flex-wrap gap-2">
            {layout.available.filter((w) => !editing.includes(w.id)).map((w) => (
              <Button key={w.id} size="sm" variant="secondary" onClick={() => setEditing([...editing, w.id])} title={w.description} data-testid={`add-widget-${w.id}`}>
                <Plus className="mr-1 h-3 w-3" />{w.title}
              </Button>
            ))}
            {layout.available.every((w) => editing.includes(w.id)) && <span className="text-sm text-muted-foreground">All widgets are on the dashboard.</span>}
          </div>
        </Card>
      )}

      {!shown.length && <Card className="p-6 text-center text-sm text-muted-foreground">No widgets yet. Use <b>Customize</b> to add some.</Card>}

      {/* Columns follow the room left beside the sidebar: one on phones and tablets, two from laptop width. */}
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3" data-testid="widget-grid">
        {shown.map((id, i) => {
          const w = info[id];
          if (!w) return null;
          const res = widgetsRes?.data.widgets[id];
          return (
            <Card key={id} className={`flex min-w-0 flex-col p-4 ${w.span === 2 ? "lg:col-span-2" : ""}`} data-testid={`widget-${id}`}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <Link href={w.link} className="font-semibold hover:underline" data-testid={`widget-link-${id}`}>{w.title}</Link>
                {editing ? (
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" className="h-7 w-7" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" data-testid={`up-${id}`}><ArrowUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" disabled={i === shown.length - 1} onClick={() => move(i, 1)} aria-label="Move down" data-testid={`down-${id}`}><ArrowDown className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditing(shown.filter((x) => x !== id))} aria-label="Remove" data-testid={`remove-${id}`}><X className="h-4 w-4" /></Button>
                  </div>
                ) : <Link href={w.link} className="text-xs text-primary">Open</Link>}
              </div>
              <div className="flex-1">
                {editing ? <p className="text-sm text-muted-foreground">{w.description}</p>
                  : res?.error ? <p className="text-sm text-muted-foreground">{res.error}</p>
                  : res ? <WidgetBody id={id} data={res.data} />
                  : <div className="space-y-2" aria-busy="true">{isFetching || ids.includes(id) ? <><div className="h-12 animate-pulse rounded bg-muted" /><div className="h-4 w-2/3 animate-pulse rounded bg-muted" /></> : null}</div>}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
