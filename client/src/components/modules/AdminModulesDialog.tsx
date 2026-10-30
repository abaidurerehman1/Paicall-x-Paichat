/**
 * Admin → Users → Modules (PLT-04): per-account override of each module.
 * Default = plan + owner decide; Force on = available even if the plan lacks it; Force off.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { ModuleState } from "@shared/modules";

type Mod = ModuleState & { label: string; status: string };

export function AdminModulesDialog({ userId, userLabel, onClose }: { userId: string; userLabel: string; onClose: () => void }) {
  const { toast } = useToast();
  const key = `/api/admin/workspaces/${userId}`;
  const { data, isLoading } = useQuery<{ data: { planName: string; modules: Mod[] } }>({ queryKey: [key] });
  const [overrides, setOverrides] = useState<Record<string, "default" | "on" | "off">>({});

  useEffect(() => {
    if (data?.data) setOverrides(Object.fromEntries(data.data.modules.map((m) => [m.id, m.adminOverride ?? "default"])));
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      const body = Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, v === "default" ? null : v]));
      return (await apiRequest("PATCH", key, { overrides: body })).json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [key] });
      toast({ title: "Modules updated", description: userLabel });
      onClose();
    },
    onError: (e) => toast({ title: "Could not save", description: e instanceof Error ? e.message : "Error", variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Modules for {userLabel}</DialogTitle>
          <DialogDescription>
            Default follows the plan{data?.data ? ` (${data.data.planName})` : ""} and the account's own switches. Force on unlocks a module the plan does not include.
          </DialogDescription>
        </DialogHeader>
        {isLoading || !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <ul className="space-y-2" data-testid="admin-modules-list">
            {data.data.modules.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 text-sm">
                <span>
                  {m.label}{" "}
                  <Badge variant={m.enabled ? "default" : "secondary"} className="ml-1">{m.enabled ? "on" : "off"}</Badge>
                </span>
                <Select value={overrides[m.id] ?? "default"} onValueChange={(v) => setOverrides({ ...overrides, [m.id]: v as any })}>
                  <SelectTrigger className="h-8 w-[130px]" data-testid={`select-admin-module-${m.id}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default</SelectItem>
                    <SelectItem value="on">Force on</SelectItem>
                    <SelectItem value="off">Force off</SelectItem>
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !data} data-testid="button-admin-modules-save">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
