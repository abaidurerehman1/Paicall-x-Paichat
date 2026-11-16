/**
 * CHT-07: Inbox → Memory — the AI remembers returning customers across sessions and channels (a short summary per
 * contact). Privacy: switch it off for the workspace, and delete every summary.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "./shared";
import { useConfirm } from "@/components/ui/confirm";

type Data = { enabled: boolean; contacts: number; lastUpdated: string | null };
const KEY = "/api/conversations/memory-settings";

export function MemorySettingsDialog({ onClose }: { onClose: () => void }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data } = useQuery<{ data: Data }>({ queryKey: [KEY], staleTime: 0 });
  const refresh = () => queryClient.invalidateQueries({ queryKey: [KEY] });
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => (await apiRequest("PUT", KEY, { enabled })).json(),
    onSuccess: (_r, enabled) => { refresh(); toast({ title: enabled ? "Memory switched on" : "Memory switched off", description: enabled ? undefined : "Nothing new is remembered or shown to the AI." }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const wipe = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", "/api/conversations/memories")).json(),
    onSuccess: (r) => { refresh(); toast({ title: `${r.data.deleted} memories deleted` }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });
  const d = data?.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg" data-testid="memory-settings">
        <DialogHeader>
          <DialogTitle>Conversation memory</DialogTitle>
          <DialogDescription>
            The AI keeps a short summary of each customer's conversations (all channels) and greets returning customers with that context.
            It is used where the channel proves who is writing (WhatsApp, SMS, Messenger, Instagram, email). On the website chat the AI only sees that browser's own earlier chats.
          </DialogDescription>
        </DialogHeader>
        {d && (
          <div className="space-y-4">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Switch checked={d.enabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate(v)} data-testid="switch-memory" />
              Remember returning customers
            </label>
            <p className="text-sm text-muted-foreground" data-testid="memory-count">
              {d.contacts} customer{d.contacts === 1 ? "" : "s"} remembered{d.lastUpdated ? ` · last updated ${new Date(d.lastUpdated).toLocaleString()}` : ""}.
            </p>
          </div>
        )}
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="destructive" disabled={!d?.contacts || wipe.isPending}
            onClick={async () => { if (await confirm({ title: "Delete every saved customer memory?", description: "This can't be undone.", confirmLabel: "Delete all", destructive: true })) wipe.mutate(); }} data-testid="button-delete-memories">
            Delete all memories
          </Button>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
