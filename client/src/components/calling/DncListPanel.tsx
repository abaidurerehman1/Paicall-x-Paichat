/**
 * CAL-01: a do-not-call list: search, add, remove, CSV import (own list or a registry file) and
 * export. Used for the workspace list and, with baseUrl /api/admin/calling, the platform list.
 */
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Loader2, PhoneOff, Plus, Search, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, errText, SOURCE_LABEL, uploadCsv } from "./api";
import { useConfirm } from "@/components/ui/confirm";

type Entry = { id: string; phone: string; source: string; reason: string | null; sourceRef: string | null; createdAt: string };
type ListResponse = { data: Entry[]; total: number; page: number; pageSize: number };
type ImportResult = { data: { added: number; alreadyListed: number; invalid: number; total: number } };

export function DncListPanel({ baseUrl = "/api/calling", title = "Do-not-call list", description }: { baseUrl?: string; title?: string; description?: string }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [importKind, setImportKind] = useState<"import" | "registry">("import");
  const fileRef = useRef<HTMLInputElement>(null);

  const listUrl = `${baseUrl}/dnc?page=${page}&pageSize=50${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ""}`;
  const { data, isLoading } = useQuery<ListResponse>({ queryKey: [listUrl], staleTime: 0 });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`${baseUrl}/dnc`) });

  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${baseUrl}/dnc`, { phone, reason: reason || null })).json(),
    onSuccess: () => {
      refresh();
      setAdding(false);
      setPhone("");
      setReason("");
      toast({ title: "Number added to the do-not-call list" });
    },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${baseUrl}/dnc/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Removed from the list" }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const importFile = useMutation({
    mutationFn: (file: File) => uploadCsv<ImportResult>(`${baseUrl}/dnc/import?source=${importKind}`, file),
    onSuccess: ({ data: r }) => {
      refresh();
      toast({
        title: `${r.added.toLocaleString()} number${r.added === 1 ? "" : "s"} added`,
        description: [r.alreadyListed && `${r.alreadyListed.toLocaleString()} already on the list`, r.invalid && `${r.invalid.toLocaleString()} unreadable`].filter(Boolean).join(", ") || undefined,
      });
    },
    onError: (e) => toast({ title: "Import failed", description: errText(e), variant: "destructive" }),
  });
  const exportList = useMutation({
    mutationFn: () => downloadCsv(`${baseUrl}/dnc/export`, "do-not-call.csv"),
    onError: (e) => toast({ title: "Export failed", description: errText(e), variant: "destructive" }),
  });

  const entries = data?.data ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Card className="p-4 space-y-4" data-testid="panel-dnc">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">
            {description ?? "Numbers here are never called: campaigns skip them, uploads remove them and test calls are refused."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={importKind} onValueChange={(v) => setImportKind(v as "import" | "registry")}>
            <SelectTrigger className="w-[150px]" data-testid="select-dnc-import-kind"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="import">Own list (CSV)</SelectItem>
              <SelectItem value="registry">DNC registry (CSV)</SelectItem>
            </SelectContent>
          </Select>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="hidden"
            data-testid="input-dnc-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile.mutate(f); e.target.value = ""; }}
          />
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importFile.isPending} data-testid="button-dnc-import">
            {importFile.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}Import
          </Button>
          <Button variant="outline" onClick={() => exportList.mutate()} disabled={exportList.isPending} data-testid="button-dnc-export">
            <Download className="h-4 w-4 mr-2" />Export
          </Button>
          <Button onClick={() => setAdding(true)} data-testid="button-dnc-add"><Plus className="h-4 w-4 mr-2" />Add number</Button>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-9"
          placeholder="Search number, reason or source"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          data-testid="input-dnc-search"
        />
      </div>

      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : entries.length === 0 ? (
        <EmptyState icon={PhoneOff} title={search ? "No matching numbers" : "No numbers yet"} description="Add a number, import a CSV, or let calls and WhatsApp STOP replies add them." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => (
                <TableRow key={e.id} data-testid={`row-dnc-${e.id}`}>
                  <TableCell className="font-mono text-sm whitespace-nowrap">{e.phone}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="whitespace-nowrap">{SOURCE_LABEL[e.source] ?? e.source}</Badge>
                    {e.sourceRef && <div className="text-xs text-muted-foreground mt-1 truncate max-w-[220px]" title={e.sourceRef}>{e.sourceRef}</div>}
                  </TableCell>
                  <TableCell className="text-sm max-w-[280px]">{e.reason ?? <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{new Date(e.createdAt).toLocaleString()}</TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${e.phone}`}
                      onClick={async () => { if (await confirm({ title: `Remove ${e.phone} from the do-not-call list?`, description: "It can then be called again.", confirmLabel: "Remove", destructive: true })) remove.mutate(e.id); }}
                      data-testid={`button-dnc-remove-${e.id}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {data && data.total > 0 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span data-testid="text-dnc-total">{data.total.toLocaleString()} number{data.total === 1 ? "" : "s"}</span>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span>{page} / {pages}</span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </div>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a number</DialogTitle>
            <DialogDescription>It will not be called again by any campaign, automation or test call.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="dnc-phone">Phone number</Label>
              <Input id="dnc-phone" placeholder="+1 212 555 0100" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="input-dnc-phone" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="dnc-reason">Reason</Label>
              <Input id="dnc-reason" placeholder="e.g. Asked by email" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-dnc-reason" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={() => add.mutate()} disabled={!phone.trim() || add.isPending} data-testid="button-dnc-save">
              {add.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
