/**
 * Duplicate leads of one person (same contact), merged into one from the CRM page. The button only shows when there
 * are duplicates; each group suggests keeping the oldest lead, and any lead of the group can be kept instead. Merging
 * moves the others' history onto the kept lead (server/inbound/merge.ts) and removes them.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type DuplicateLead = { id: string; name: string; email: string | null; phone: string | null; stage: string; sourceLabel: string | null; createdAt: string };
type DuplicateGroup = { contactId: string; leads: DuplicateLead[] };

const KEY = "/api/inbound/leads/duplicates";

/** Every list and count of leads changes after a merge. */
const refreshLeads = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(crm\/leads|inbound\/leads)/.test(String(q.queryKey[0])) });

export function DuplicateLeadsButton() {
  const [open, setOpen] = useState(false);
  const { data } = useQuery<{ data: DuplicateGroup[] }>({ queryKey: [KEY], staleTime: 30_000 });
  const groups = data?.data ?? [];
  if (!groups.length) return null;
  const extra = groups.reduce((n, g) => n + g.leads.length - 1, 0);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="button-duplicate-leads">
        <Copy className="mr-1.5 h-4 w-4" />Duplicates
        <Badge variant="secondary" className="ml-1.5 h-5 min-w-5 justify-center px-1">{extra}</Badge>
      </Button>
      {open && <DuplicateLeadsDialog groups={groups} onClose={() => setOpen(false)} />}
    </>
  );
}

function DuplicateLeadsDialog({ groups, onClose }: { groups: DuplicateGroup[]; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto" data-testid="duplicate-leads-dialog">
        <DialogHeader>
          <DialogTitle>Duplicate leads</DialogTitle>
          <DialogDescription>
            Open leads of the same person. Merging keeps one lead with everything the others had — calls, notes, activity, missing details — and removes the others.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {groups.map((g) => <DuplicateGroupCard key={g.contactId} group={g} />)}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DuplicateGroupCard({ group }: { group: DuplicateGroup }) {
  const { toast } = useToast();
  const [keepId, setKeepId] = useState(group.leads[0].id); // the oldest, suggested
  const merge = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/inbound/leads/merge", { keepId, mergeIds: group.leads.filter((l) => l.id !== keepId).map((l) => l.id) })).json(),
    onSuccess: (r: { data: { merged: number; name: string } }) => {
      toast({ title: `Merged into one lead`, description: `${r.data.name}: ${r.data.merged} duplicate${r.data.merged === 1 ? "" : "s"} merged.` });
      refreshLeads();
    },
    onError: (e) => toast({ title: "Not merged", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid={`duplicate-group-${group.contactId}`}>
      <div className="text-sm font-medium">{group.leads[0].name} · {group.leads.length} leads</div>
      <div className="space-y-1" role="radiogroup" aria-label="Lead to keep">
        {group.leads.map((l) => (
          <label key={l.id} className="flex cursor-pointer items-center gap-3 rounded border px-3 py-2 text-sm" data-testid={`duplicate-lead-${l.id}`}>
            <input type="radio" name={`keep-${group.contactId}`} checked={keepId === l.id} onChange={() => setKeepId(l.id)} className="accent-primary" />
            <span className="min-w-0 flex-1 truncate">{[l.email, l.phone].filter(Boolean).join(" · ") || l.name}</span>
            <span className="text-xs text-muted-foreground">{l.sourceLabel ?? "Lead"} · {new Date(l.createdAt).toLocaleString()}</span>
            <Badge variant="outline">{l.stage}</Badge>
            {keepId === l.id && <Badge>Keep</Badge>}
          </label>
        ))}
      </div>
      <div className="flex justify-end">
        <Button size="sm" onClick={() => merge.mutate()} disabled={merge.isPending} data-testid="button-merge-leads">
          {merge.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Merge {group.leads.length} into one
        </Button>
      </div>
    </div>
  );
}
