/**
 * CMP-08: /app/email-designs/:id — the designer. Blocks on the left (drag to reorder, or the arrows), the selected
 * block's settings with "Write with AI", and a live preview of the exact email HTML (desktop / mobile), with the
 * checks for what breaks in email clients and a test send.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, Loader2, Monitor, Palette, Plus, Send, Smartphone, Trash2, Upload, Wand2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText, uploadCsv } from "@/components/calling/api";
import { BLOCK_TYPES, type Block, type BlockType, type DesignIssue, type EmailDesign } from "@shared/email-design";
import { API, BrandKitDialog } from "./EmailDesignsPage";

const LABEL: Record<BlockType, string> = { logo: "Logo", heading: "Heading", text: "Text", button: "Button", image: "Image", columns: "Two columns", divider: "Divider", spacer: "Space", footer: "Footer" };
const summary = (b: Block) => (b.text ?? b.label ?? b.alt ?? b.left ?? "").replace(/\s+/g, " ").slice(0, 50);
const newBlock = (type: BlockType, n: number): Block => ({
  id: `b${Date.now().toString(36)}${n}`, type,
  ...(type === "heading" ? { text: "A clear headline", level: 1 as const, align: "left" as const } : {}),
  ...(type === "text" ? { text: "Write your message here.", align: "left" as const } : {}),
  ...(type === "button" ? { label: "Learn more", url: "https://", align: "center" as const } : {}),
  ...(type === "image" ? { src: "", alt: "", width: 560, align: "center" as const } : {}),
  ...(type === "columns" ? { left: "Left column", right: "Right column" } : {}),
  ...(type === "spacer" ? { height: 24 } : {}),
});

export default function EmailDesignerPage() {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const { data } = useQuery<{ data: { id: string; name: string; design: EmailDesign } }>({ queryKey: [`${API}/${id}`] });
  const [name, setName] = useState("");
  const [design, setDesign] = useState<EmailDesign | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const dragFrom = useRef<number | null>(null);
  useEffect(() => { if (data && !design) { setDesign(data.data.design); setName(data.data.name); } }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live preview (debounced)
  const [preview, setPreview] = useState<{ html: string; issues: DesignIssue[]; sizeKb: number } | null>(null);
  const kitVersion = queryClient.getQueryState([`${API}/brand-kit`])?.dataUpdatedAt ?? 0;
  useEffect(() => {
    if (!design) return;
    const t = setTimeout(() => {
      apiRequest("POST", `${API}/preview`, { design }).then((r) => r.json()).then((r) => setPreview(r.data)).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [design, kitVersion]);

  const set = (d: EmailDesign) => { setDesign(d); setDirty(true); };
  const update = (bid: string, patch: Partial<Block>) => design && set({ ...design, blocks: design.blocks.map((b) => (b.id === bid ? { ...b, ...patch } : b)) });
  const move = (from: number, to: number) => {
    if (!design || to < 0 || to >= design.blocks.length) return;
    const blocks = [...design.blocks];
    const [b] = blocks.splice(from, 1);
    blocks.splice(to, 0, b);
    set({ ...design, blocks });
  };
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${API}/${id}`, { name, design })).json(),
    onSuccess: () => { setDirty(false); queryClient.invalidateQueries({ queryKey: [API] }); toast({ title: "Design saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const [testTo, setTestTo] = useState("");
  const [subject, setSubject] = useState("");
  const test = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/test`, { design, subject: subject || name, to: testTo })).json(),
    onSuccess: (r) => toast({ title: "Test sent", description: r.data.detail }),
    onError: (e) => toast({ title: "Test not sent", description: errText(e), variant: "destructive" }),
  });

  const selected = useMemo(() => design?.blocks.find((b) => b.id === sel) ?? null, [design, sel]);
  if (!design) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const errors = preview?.issues.filter((i) => i.level === "error") ?? [];
  return (
    <div className="space-y-4 p-6" data-testid="email-designer">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/app/email-designs"><Button variant="ghost" size="sm"><ArrowLeft className="mr-1 h-4 w-4" />Designs</Button></Link>
        <Input className="w-72" value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} data-testid="input-design-title" />
        <span className="flex-1" />
        <Button variant="outline" size="sm" onClick={() => setKitOpen(true)} data-testid="button-open-kit"><Palette className="mr-1 h-4 w-4" />Brand kit</Button>
        <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || !dirty} data-testid="button-save-design">{dirty ? "Save" : "Saved"}</Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-[300px_340px_1fr]">
        {/* Blocks */}
        <Card className="space-y-2 p-3" data-testid="block-list">
          <div className="space-y-1"><Label className="text-xs">Preview line (shown after the subject)</Label>
            <Input value={design.preheader} onChange={(e) => set({ ...design, preheader: e.target.value })} data-testid="input-preheader" /></div>
          {design.blocks.map((b, i) => (
            <div key={b.id} draggable onDragStart={() => { dragFrom.current = i; }} onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragFrom.current !== null) move(dragFrom.current, i); dragFrom.current = null; }}
              className={`flex cursor-grab items-center gap-1 rounded-md border p-2 text-sm ${sel === b.id ? "border-primary bg-primary/5" : ""}`} data-testid={`block-${i}`}>
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSel(b.id)}>
                <div className="font-medium">{LABEL[b.type]}</div>
                {summary(b) && <div className="truncate text-xs text-muted-foreground">{summary(b)}</div>}
              </button>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move up" onClick={() => move(i, i - 1)} disabled={i === 0}><ArrowUp className="h-3 w-3" /></Button>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move down" onClick={() => move(i, i + 1)} disabled={i === design.blocks.length - 1}><ArrowDown className="h-3 w-3" /></Button>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove block" onClick={() => { set({ ...design, blocks: design.blocks.filter((x) => x.id !== b.id) }); if (sel === b.id) setSel(null); }}><Trash2 className="h-3 w-3" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-1 border-t pt-2">
            {BLOCK_TYPES.map((t) => (
              <Button key={t} variant="outline" size="sm" className="h-7 text-xs" onClick={() => { const b = newBlock(t, design.blocks.length); set({ ...design, blocks: [...design.blocks, b] }); setSel(b.id); }} data-testid={`add-block-${t}`}>
                <Plus className="mr-1 h-3 w-3" />{LABEL[t]}
              </Button>
            ))}
          </div>
        </Card>
        {/* Settings */}
        <Card className="space-y-3 p-3" data-testid="block-settings">
          {!selected ? <p className="text-sm text-muted-foreground">Choose a block to edit it. Text can use **bold**, *italic*, [a link](https://…) and personal details like {"{{contact.firstName|there}}"}.</p>
            : <BlockEditor key={selected.id} b={selected} onChange={(p) => update(selected.id, p)} context={design.blocks.map(summary).join(" | ")} />}
          <div className="space-y-2 border-t pt-3">
            <Label className="text-xs">Send a test</Label>
            <Input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="input-test-subject" />
            <div className="flex gap-2">
              <Input placeholder="you@example.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} data-testid="input-test-to" />
              <Button size="sm" variant="outline" onClick={() => test.mutate()} disabled={!testTo || test.isPending} data-testid="button-send-test"><Send className="h-4 w-4" /></Button>
            </div>
            <p className="text-xs text-muted-foreground">Check it in Gmail, Outlook and Apple Mail (or a rendering tool such as Litmus or Email on Acid) before a large send.</p>
          </div>
        </Card>
        {/* Preview */}
        <Card className="space-y-2 p-3">
          <div className="flex items-center gap-2">
            <Button size="sm" variant={mobile ? "outline" : "default"} onClick={() => setMobile(false)} data-testid="button-desktop"><Monitor className="mr-1 h-4 w-4" />Desktop</Button>
            <Button size="sm" variant={mobile ? "default" : "outline"} onClick={() => setMobile(true)} data-testid="button-mobile"><Smartphone className="mr-1 h-4 w-4" />Mobile</Button>
            <span className="ml-auto text-xs text-muted-foreground" data-testid="design-size">Shown for a sample person (Sara){preview ? ` · ${preview.sizeKb} KB` : ""}</span>
          </div>
          <div className="flex justify-center rounded-md border bg-muted/30 p-2">
            <iframe title="Email preview" sandbox="" srcDoc={preview?.html ?? ""} style={{ width: mobile ? 375 : "100%", maxWidth: 700, height: 640, border: 0, background: "white" }} data-testid="design-preview" />
          </div>
          <div className="space-y-1" data-testid="design-issues">
            {preview && !preview.issues.length && <p className="flex items-center gap-1 text-sm text-green-600"><CheckCircle2 className="h-4 w-4" />Ready for Gmail, Outlook, Apple Mail and phones</p>}
            {preview?.issues.map((i, n) => (
              <p key={n} className={`flex items-start gap-1 text-sm ${i.level === "error" ? "text-destructive" : "text-amber-600"}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{i.message}</p>
            ))}
            {errors.length > 0 && <Badge variant="destructive">Campaigns can't use it until the errors are fixed</Badge>}
          </div>
        </Card>
      </div>
      <BrandKitDialog open={kitOpen} onClose={() => { setKitOpen(false); setDesign({ ...design }); }} />
    </div>
  );
}

function BlockEditor({ b, onChange, context }: { b: Block; onChange: (p: Partial<Block>) => void; context: string }) {
  const { toast } = useToast();
  const [instruction, setInstruction] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const ai = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/ai-section`, { blockType: b.type, instruction, current: b.text ?? b.label ?? "", context })).json(),
    onSuccess: (r) => onChange(r.data),
    onError: (e) => toast({ title: "AI didn't write it", description: errText(e), variant: "destructive" }),
  });
  const upload = useMutation({
    mutationFn: (f: File) => uploadCsv<{ data: { url: string } }>(`${API}/images`, f),
    onSuccess: (r) => onChange({ src: r.data.url }),
    onError: (e) => toast({ title: "Upload failed", description: errText(e), variant: "destructive" }),
  });
  const align = (
    <div className="space-y-1"><Label className="text-xs">Align</Label>
      <Select value={b.align ?? "left"} onValueChange={(v) => onChange({ align: v as Block["align"] })}>
        <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="left">Left</SelectItem><SelectItem value="center">Centre</SelectItem><SelectItem value="right">Right</SelectItem></SelectContent>
      </Select>
    </div>
  );
  const writable = ["heading", "text", "button", "columns"].includes(b.type);
  return (
    <div className="space-y-3" data-testid={`editor-${b.type}`}>
      <div className="font-medium">{LABEL[b.type]}</div>
      {b.type === "heading" && <>
        <Input value={b.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} data-testid="edit-heading" />
        <Select value={String(b.level ?? 1)} onValueChange={(v) => onChange({ level: v === "2" ? 2 : 1 })}><SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="1">Large</SelectItem><SelectItem value="2">Medium</SelectItem></SelectContent></Select>
        {align}
      </>}
      {b.type === "text" && <><Textarea rows={8} value={b.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} data-testid="edit-text" />{align}</>}
      {b.type === "button" && <>
        <Input value={b.label ?? ""} onChange={(e) => onChange({ label: e.target.value })} placeholder="Label" data-testid="edit-button-label" />
        <Input value={b.url ?? ""} onChange={(e) => onChange({ url: e.target.value })} placeholder="https://…" data-testid="edit-button-url" />
        {align}
      </>}
      {b.type === "image" && <>
        <div className="flex gap-2">
          <Input value={b.src ?? ""} onChange={(e) => onChange({ src: e.target.value })} placeholder="https:// image address" data-testid="edit-image-src" />
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} data-testid="input-image-file" />
          <Button variant="outline" size="icon" aria-label="Upload image" onClick={() => fileRef.current?.click()}>{upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}</Button>
        </div>
        <Input value={b.alt ?? ""} onChange={(e) => onChange({ alt: e.target.value })} placeholder="Alt text (what the image shows)" data-testid="edit-image-alt" />
        <Input value={b.url ?? ""} onChange={(e) => onChange({ url: e.target.value })} placeholder="Link (optional)" />
        <Input type="number" min={40} max={560} value={b.width ?? 560} onChange={(e) => onChange({ width: Number(e.target.value) || 560 })} />
      </>}
      {b.type === "columns" && <>
        <Textarea rows={5} value={b.left ?? ""} onChange={(e) => onChange({ left: e.target.value })} data-testid="edit-left" />
        <Textarea rows={5} value={b.right ?? ""} onChange={(e) => onChange({ right: e.target.value })} data-testid="edit-right" />
      </>}
      {b.type === "spacer" && <Input type="number" min={4} max={80} value={b.height ?? 24} onChange={(e) => onChange({ height: Number(e.target.value) || 24 })} />}
      {b.type === "logo" && <>{align}<p className="text-xs text-muted-foreground">The logo comes from the brand kit.</p></>}
      {b.type === "footer" && <p className="text-xs text-muted-foreground">Footer text, address and social links come from the brand kit. The unsubscribe link is added when the email is sent.</p>}
      {writable && (
        <div className="space-y-1 rounded-md border p-2">
          <Label className="text-xs">Write with AI</Label>
          <Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. invite them to the open house on Saturday" data-testid="input-ai-instruction" />
          <Button size="sm" variant="outline" onClick={() => ai.mutate()} disabled={!instruction.trim() || ai.isPending} data-testid="button-ai-section">
            {ai.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Wand2 className="mr-1 h-4 w-4" />}Write this section
          </Button>
        </div>
      )}
    </div>
  );
}
