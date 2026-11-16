/**
 * CMP-08: /app/email-designs — saved email designs and the brand kit (logo, colours, font, footer, social links)
 * every design uses. A design opens in the designer (/app/email-designs/:id).
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Loader2, Palette, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText, uploadCsv } from "@/components/calling/api";
import { FONT_STACKS, type BrandKit, type EmailDesign } from "@shared/email-design";
import { useConfirm } from "@/components/ui/confirm";

export const API = "/api/email-designs";
type DesignRow = { id: string; name: string; design: EmailDesign; updatedAt: string };

export function useBrandKit() {
  return useQuery<{ data: BrandKit }>({ queryKey: [`${API}/brand-kit`] });
}

export function BrandKitDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useBrandKit();
  const [k, setK] = useState<BrandKit | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open && data) setK(data.data); }, [open, data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${API}/brand-kit`, k)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) }); toast({ title: "Brand kit saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const upload = useMutation({
    mutationFn: (f: File) => uploadCsv<{ data: { url: string } }>(`${API}/images`, f),
    onSuccess: (r) => k && setK({ ...k, logoUrl: r.data.url }),
    onError: (e) => toast({ title: "Upload failed", description: errText(e), variant: "destructive" }),
  });
  if (!k) return null;
  const color = (field: "primaryColor" | "backgroundColor" | "contentColor" | "textColor", label: string) => (
    <div className="space-y-1"><Label>{label}</Label>
      <div className="flex gap-2"><input type="color" value={k[field]} onChange={(e) => setK({ ...k, [field]: e.target.value })} className="h-9 w-12 rounded border" aria-label={label} />
        <Input value={k[field]} onChange={(e) => setK({ ...k, [field]: e.target.value })} className="font-mono" data-testid={`kit-${field}`} /></div>
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="brand-kit-dialog">
        <DialogHeader><DialogTitle>Brand kit</DialogTitle><DialogDescription>Used by every email design: change it once, every design follows.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2"><Label>Logo</Label>
            <div className="flex items-center gap-3">
              {k.logoUrl && <img src={k.logoUrl} alt="Logo" className="max-h-12 rounded border bg-white p-1" />}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" data-testid="input-logo-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={upload.isPending}>{upload.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Upload</Button>
              <Input placeholder="or an https:// image address" value={k.logoUrl} onChange={(e) => setK({ ...k, logoUrl: e.target.value })} data-testid="kit-logo-url" />
            </div>
          </div>
          <div className="space-y-1"><Label>Logo width (px)</Label><Input type="number" min={40} max={400} value={k.logoWidth} onChange={(e) => setK({ ...k, logoWidth: Number(e.target.value) || 140 })} /></div>
          <div className="space-y-1"><Label>Font</Label>
            <Select value={k.font} onValueChange={(v) => setK({ ...k, font: v })}>
              <SelectTrigger data-testid="kit-font"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.keys(FONT_STACKS).map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {color("primaryColor", "Brand colour (buttons, links)")}
          {color("textColor", "Text colour")}
          {color("backgroundColor", "Page background")}
          {color("contentColor", "Email background")}
          <div className="space-y-1 sm:col-span-2"><Label>Footer text</Label><Textarea rows={2} value={k.footerText} onChange={(e) => setK({ ...k, footerText: e.target.value })} data-testid="kit-footer" /></div>
          <div className="space-y-1 sm:col-span-2"><Label>Postal address (required for marketing email in many countries)</Label><Input value={k.address} onChange={(e) => setK({ ...k, address: e.target.value })} data-testid="kit-address" /></div>
          {(["website", "facebook", "instagram", "linkedin", "x"] as const).map((s) => (
            <div key={s} className="space-y-1"><Label>{s === "x" ? "X" : s[0].toUpperCase() + s.slice(1)} (https://…)</Label>
              <Input value={k.social[s]} onChange={(e) => setK({ ...k, social: { ...k.social, [s]: e.target.value } })} /></div>
          ))}
        </div>
        <DialogFooter><Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-kit">Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function EmailDesignsPage() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const { data, isLoading } = useQuery<{ data: { designs: DesignRow[]; starters: Array<{ key: string; name: string }> } }>({ queryKey: [API] });
  const [kitOpen, setKitOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState("");
  const [starter, setStarter] = useState("announcement");
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", API, { name, starter: starter === "blank" ? undefined : starter })).json(),
    onSuccess: (r) => { queryClient.invalidateQueries({ queryKey: [API] }); navigate(`/app/email-designs/${r.data.id}`); },
    onError: (e) => toast({ title: "Not created", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${API}/${id}`)).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [API] }),
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });
  const designs = data?.data.designs ?? [];
  return (
    <div className="space-y-6 p-6">
      <PageHeader title="Email designs" description="Branded, mobile-friendly emails built from blocks — no HTML needed. Use them in messaging campaigns and automations." icon={Palette}
        actions={<div className="flex gap-2">
          <Button variant="outline" onClick={() => setKitOpen(true)} data-testid="button-brand-kit"><Palette className="mr-1 h-4 w-4" />Brand kit</Button>
          <Button onClick={() => setNewOpen(true)} data-testid="button-new-design"><Plus className="mr-1 h-4 w-4" />New design</Button>
        </div>} />
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !designs.length ? (
        <EmptyState icon={Palette} title="No designs yet" description="Start from a ready-made layout (announcement, offer, newsletter) and set your brand kit once." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {designs.map((d) => (
            <Card key={d.id} className="flex items-center justify-between gap-2 p-4" data-testid={`design-${d.id}`}>
              <Link href={`/app/email-designs/${d.id}`} className="min-w-0">
                <div className="truncate font-medium underline">{d.name}</div>
                <div className="text-xs text-muted-foreground">{d.design.blocks.length} blocks · edited {new Date(d.updatedAt).toLocaleString()}</div>
              </Link>
              <Button variant="ghost" size="icon" aria-label={`Delete ${d.name}`} onClick={async () => (await confirm({ title: `Delete "${d.name}"?`, confirmLabel: "Delete", destructive: true })) && remove.mutate(d.id)}><Trash2 className="h-4 w-4" /></Button>
            </Card>
          ))}
        </div>
      )}
      <BrandKitDialog open={kitOpen} onClose={() => setKitOpen(false)} />
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>New design</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spring offer" data-testid="input-design-name" /></div>
            <div className="space-y-1"><Label>Start from</Label>
              <Select value={starter} onValueChange={setStarter}>
                <SelectTrigger data-testid="select-starter"><SelectValue /></SelectTrigger>
                <SelectContent>{(data?.data.starters ?? []).map((s) => <SelectItem key={s.key} value={s.key}>{s.name}</SelectItem>)}<SelectItem value="blank">Blank</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter><Button onClick={() => create.mutate()} disabled={!name.trim() || create.isPending} data-testid="button-create-design">Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
