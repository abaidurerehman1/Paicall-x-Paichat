/**
 * PLT-14: on a contact — download everything held about the person (JSON / CSV), or erase it everywhere.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Download, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type Rule = { what: string; done: "deleted" | "anonymised" | "kept" };
const DONE_VARIANT = { deleted: "destructive", anonymised: "secondary", kept: "outline" } as const;

export function PrivacyActions({ contactId, name }: { contactId: string; name: string }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const { data: rules } = useQuery<{ data: Rule[] }>({ queryKey: ["/api/privacy/rules"], enabled: open });

  const download = async (format: "json" | "csv") => {
    try {
      const blob = await (await apiRequest("GET", `/api/privacy/contacts/${contactId}/export?format=${format}`)).blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = `${name.replace(/[^\w.-]+/g, "_") || "contact"}-data.${format}`;
      link.click();
      URL.revokeObjectURL(href);
    } catch (e) {
      toast({ title: "Export failed", description: errText(e), variant: "destructive" });
    }
  };

  const erase = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `/api/privacy/contacts/${contactId}`, { confirm })).json(),
    onSuccess: (r: { data: { counts: Record<string, number> } }) => {
      queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(global-contacts|crm|conversations|contacts)/.test(String(q.queryKey[0])) });
      const total = Object.values(r.data.counts).reduce((a, b) => a + b, 0);
      toast({ title: `${name}'s data was erased`, description: `${total} records removed or anonymised.` });
      navigate("/app/contacts");
    },
    onError: (e) => toast({ title: "Not erased", description: errText(e), variant: "destructive" }),
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" data-testid="button-export-contact"><Download className="mr-2 h-4 w-4" />Export data</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => download("json")} data-testid="export-json">JSON (everything, structured)</DropdownMenuItem>
          <DropdownMenuItem onClick={() => download("csv")} data-testid="export-csv">CSV (one row per record)</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="outline" className="text-destructive" onClick={() => { setConfirm(""); setOpen(true); }} data-testid="button-erase-contact">
        <ShieldX className="mr-2 h-4 w-4" />Delete all data
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Erase {name}'s data?</DialogTitle>
            <DialogDescription>For a deletion request (GDPR "right to be forgotten"). This can't be undone; export the data first if the person asked for a copy.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1.5 text-sm" data-testid="erasure-rules">
            {(rules?.data ?? []).map((r) => (
              <li key={r.what} className="flex items-start justify-between gap-3"><span>{r.what}</span><Badge variant={DONE_VARIANT[r.done]} className="shrink-0">{r.done}</Badge></li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Copies in other systems (e.g. a connected CRM, your email provider) must be deleted there.</p>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type DELETE to confirm" data-testid="input-erase-confirm" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="destructive" disabled={confirm !== "DELETE" || erase.isPending} onClick={() => erase.mutate()} data-testid="button-erase-confirm">Erase everything</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
