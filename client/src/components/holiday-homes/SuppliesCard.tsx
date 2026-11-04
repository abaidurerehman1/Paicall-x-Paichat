/**
 * HHO-16 on the property page: the property's supplies — stock against par, what is low (a restock
 * task is opened for those), counting, recording a restock (its cost becomes an expense on the
 * property) and the latest movements (used by cleaners, restocked, counted).
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Package, Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH } from "@/components/holiday-homes/shared";

type Supply = { id: string; name: string; category: string; unit: string | null; parLevel: number; reorderLevel: number; onHand: number; unitCost: number | null; low: boolean; toBring: number };
type Movement = { id: string; kind: string; change: number; onHandAfter: number; note: string | null; by: string; supplyName: string; financeRecordId: string | null; taskId: string | null; createdAt: string };
const CATEGORY: Record<string, string> = { toiletries: "Toiletries", linen: "Linen", kitchen: "Kitchen", cleaning: "Cleaning", other: "Other" };
const KIND: Record<string, string> = { used: "Used", restocked: "Restocked", counted: "Counted" };
const empty = { name: "", category: "toiletries", unit: "", parLevel: "10", reorderLevel: "3", onHand: "10", unitCost: "" };

export function SuppliesCard({ propertyId }: { propertyId: string }) {
  const { toast } = useToast();
  const key = [`${HH}/properties/${propertyId}/supplies`];
  const { data, isLoading } = useQuery<{ data: { supplies: Supply[]; history: Movement[] } }>({ queryKey: key });
  const [editing, setEditing] = useState<{ id: string | null; f: typeof empty } | null>(null);
  const [restock, setRestock] = useState<{ qty: Record<string, string>; cost: string } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) || String(q.queryKey[0]).startsWith("/api/tasks") || String(q.queryKey[0]).startsWith("/api/finance") });
  const supplies = data?.data.supplies ?? [];

  const save = useMutation({
    mutationFn: async () => {
      const f = editing!.f;
      const body = { propertyId, name: f.name, category: f.category, unit: f.unit.trim() || null, parLevel: Number(f.parLevel), reorderLevel: Number(f.reorderLevel), onHand: Number(f.onHand), unitCost: f.unitCost === "" ? null : Number(f.unitCost) };
      return (await apiRequest(editing!.id ? "PUT" : "POST", editing!.id ? `${HH}/supplies/${editing!.id}` : `${HH}/properties/${propertyId}/supplies`, body)).json();
    },
    onSuccess: () => { refresh(); setEditing(null); toast({ title: "Supply saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const doRestock = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/properties/${propertyId}/supplies/restock`, {
      items: Object.entries(restock!.qty).filter(([, q]) => Number(q) > 0).map(([supplyId, q]) => ({ supplyId, quantity: Number(q) })),
      totalCost: restock!.cost === "" ? null : Number(restock!.cost),
    })).json(),
    onSuccess: (r: { data: { cost: number; expenseId: string | null } }) => { refresh(); setRestock(null); toast({ title: "Restock recorded", description: r.data.expenseId ? `Cost ${r.data.cost} recorded as an expense on the property.` : undefined }); },
    onError: (e) => toast({ title: "Not recorded", description: errText(e), variant: "destructive" }),
  });
  const openRestock = () => setRestock({ qty: Object.fromEntries(supplies.map((s) => [s.id, s.low ? String(s.toBring) : ""])), cost: "" });
  const estimate = restock ? supplies.reduce((sum, s) => sum + (s.unitCost ?? 0) * (Number(restock.qty[s.id]) || 0), 0) : 0;
  const f = editing?.f;
  const setF = (k: keyof typeof empty, v: string) => setEditing((e) => e && { ...e, f: { ...e.f, [k]: v } });

  return (
    <Card className="p-4 space-y-3" data-testid="supplies">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold flex items-center gap-2"><Package className="h-4 w-4" />Supplies</h2>
          <p className="text-xs text-muted-foreground">Cleaners report what they use on their task. At or below the reorder level a restock task opens; record the restock here and its cost goes to the ledger.</p>
        </div>
        <div className="flex gap-2">
          {supplies.length > 0 && <Button size="sm" variant="outline" onClick={openRestock} data-testid="button-restock">Record restock</Button>}
          <Button size="sm" onClick={() => setEditing({ id: null, f: { ...empty } })} data-testid="button-add-supply"><Plus className="h-4 w-4 mr-1" />Add</Button>
        </div>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !supplies.length ? <p className="text-sm text-muted-foreground">No supplies tracked yet.</p> : (
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="w-full min-w-[480px] text-sm" data-testid="supplies-table">
            <thead><tr className="text-left text-xs text-muted-foreground border-b"><th className="py-1.5 pr-2 font-medium">Item</th><th className="py-1.5 pr-2 font-medium">On hand / par</th><th className="py-1.5 pr-2 font-medium">Reorder at</th><th className="py-1.5 pr-2 font-medium">Unit cost</th><th /></tr></thead>
            <tbody>
              {supplies.map((s) => (
                <tr key={s.id} className="border-b last:border-0" data-testid={`supply-${s.id}`}>
                  <td className="py-1.5 pr-2">{s.name}<span className="text-xs text-muted-foreground"> · {CATEGORY[s.category] ?? s.category}</span></td>
                  <td className="py-1.5 pr-2">{s.onHand} / {s.parLevel}{s.unit ? ` ${s.unit}` : ""} {s.low && <Badge variant="destructive" className="ml-1">Low</Badge>}</td>
                  <td className="py-1.5 pr-2">{s.reorderLevel}</td>
                  <td className="py-1.5 pr-2">{s.unitCost ?? "—"}</td>
                  <td className="py-1.5 text-right">
                    <Button size="icon" variant="ghost" aria-label={`Edit ${s.name}`} onClick={() => setEditing({ id: s.id, f: { name: s.name, category: s.category, unit: s.unit ?? "", parLevel: String(s.parLevel), reorderLevel: String(s.reorderLevel), onHand: String(s.onHand), unitCost: s.unitCost == null ? "" : String(s.unitCost) } })}><Pencil className="h-4 w-4" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(data?.data.history.length ?? 0) > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">Recent</p>
          <ul className="text-xs space-y-0.5" data-testid="supply-history">
            {data!.data.history.slice(0, 8).map((m) => (
              <li key={m.id}>{new Date(m.createdAt).toLocaleString()} · {KIND[m.kind] ?? m.kind} {m.supplyName} {m.change > 0 ? `+${m.change}` : m.change} → {m.onHandAfter} · {m.by}
                {m.financeRecordId && <> · <Link href={`/app/finance/${m.financeRecordId}`} className="underline">expense</Link></>}</li>
            ))}
          </ul>
        </div>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{editing?.id ? "Edit supply" : "Add a supply"}</DialogTitle></DialogHeader>
          {f && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2"><Label>Name</Label><Input value={f.name} onChange={(e) => setF("name", e.target.value)} placeholder="Toilet paper" data-testid="input-supply-name" /></div>
              <div className="space-y-1">
                <Label>Category</Label>
                <Select value={f.category} onValueChange={(v) => setF("category", v)}><SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(CATEGORY).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select>
              </div>
              <div className="space-y-1"><Label>Unit</Label><Input value={f.unit} onChange={(e) => setF("unit", e.target.value)} placeholder="rolls" /></div>
              <div className="space-y-1"><Label>Par level (full)</Label><Input type="number" min={1} value={f.parLevel} onChange={(e) => setF("parLevel", e.target.value)} data-testid="input-supply-par" /></div>
              <div className="space-y-1"><Label>Restock at or below</Label><Input type="number" min={0} value={f.reorderLevel} onChange={(e) => setF("reorderLevel", e.target.value)} data-testid="input-supply-reorder" /></div>
              <div className="space-y-1"><Label>On hand now</Label><Input type="number" min={0} value={f.onHand} onChange={(e) => setF("onHand", e.target.value)} data-testid="input-supply-onhand" /></div>
              <div className="space-y-1"><Label>Unit cost</Label><Input type="number" min={0} step="0.01" value={f.unitCost} onChange={(e) => setF("unitCost", e.target.value)} data-testid="input-supply-cost" /></div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={!f?.name.trim() || save.isPending} data-testid="button-save-supply">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(restock)} onOpenChange={(o) => !o && setRestock(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Record restock</DialogTitle><DialogDescription>How many of each you brought, and what it cost. The cost is recorded as an expense on this property.</DialogDescription></DialogHeader>
          {restock && (
            <div className="space-y-2">
              {supplies.map((s) => (
                <label key={s.id} className="flex items-center justify-between gap-3 text-sm">
                  <span>{s.name} <span className="text-xs text-muted-foreground">({s.onHand}/{s.parLevel})</span></span>
                  <Input type="number" min={0} className="w-24" value={restock.qty[s.id] ?? ""} onChange={(e) => setRestock({ ...restock, qty: { ...restock.qty, [s.id]: e.target.value } })} data-testid={`input-restock-${s.id}`} />
                </label>
              ))}
              <div className="space-y-1 pt-2"><Label>Total cost</Label><Input type="number" min={0} step="0.01" value={restock.cost} placeholder={estimate ? `${estimate.toFixed(2)} (from unit costs)` : "0"} onChange={(e) => setRestock({ ...restock, cost: e.target.value })} data-testid="input-restock-cost" /></div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestock(null)}>Cancel</Button>
            <Button onClick={() => doRestock.mutate()} disabled={doRestock.isPending || !restock || !Object.values(restock.qty).some((q) => Number(q) > 0)} data-testid="button-confirm-restock">Record</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
