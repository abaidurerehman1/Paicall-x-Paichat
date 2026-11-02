/**
 * CHT-05: manage saved (canned) replies. In the composer, type "/" and the shortcut to insert one.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "./shared";

type Canned = { id: string; title: string; shortcut: string | null; body: string };
const KEY = "/api/conversations/canned-replies";

export function CannedRepliesDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Canned[] }>({ queryKey: [KEY] });
  const [edit, setEdit] = useState<Partial<Canned>>({});
  const save = useMutation({
    mutationFn: async () => (await apiRequest(edit.id ? "PATCH" : "POST", edit.id ? `${KEY}/${edit.id}` : KEY, { title: edit.title, shortcut: edit.shortcut, body: edit.body })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [KEY] }); setEdit({}); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${KEY}/${id}`)).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Saved replies</DialogTitle>
          <DialogDescription>Answers you send often. In a reply, type / and the shortcut to insert one.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-md border border-border p-3">
          <div className="grid grid-cols-[1fr_120px] gap-2">
            <Input value={edit.title ?? ""} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Title, e.g. Opening hours" data-testid="input-canned-title" />
            <Input value={edit.shortcut ?? ""} onChange={(e) => setEdit({ ...edit, shortcut: e.target.value })} placeholder="/hours" data-testid="input-canned-shortcut" />
          </div>
          <Textarea rows={3} value={edit.body ?? ""} onChange={(e) => setEdit({ ...edit, body: e.target.value })} placeholder="We are open Monday to Friday, 9:00–18:00." data-testid="input-canned-body" />
          <div className="flex justify-end gap-2">
            {edit.id && <Button variant="ghost" onClick={() => setEdit({})}>Cancel</Button>}
            <Button onClick={() => save.mutate()} disabled={save.isPending || !edit.title?.trim() || !edit.body?.trim()} data-testid="button-save-canned">{edit.id ? "Update" : "Add"}</Button>
          </div>
        </div>
        <ul className="divide-y divide-border">
          {(data?.data ?? []).map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-2 py-2 text-sm">
              <div className="min-w-0"><div className="font-medium">{c.title}{c.shortcut && <span className="ml-2 text-xs text-muted-foreground">/{c.shortcut}</span>}</div><p className="line-clamp-2 text-muted-foreground">{c.body}</p></div>
              <div className="flex shrink-0">
                <Button variant="ghost" size="icon" onClick={() => setEdit(c)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                <Button variant="ghost" size="icon" onClick={() => remove.mutate(c.id)} aria-label="Delete"><Trash2 className="h-4 w-4" /></Button>
              </div>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
