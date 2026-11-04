/**
 * OPS-03: /t/:token — the private task page a staff member opens from WhatsApp / SMS, on their
 * phone, without logging in or installing anything: what to do and where, accept / start / done,
 * "running late" and "problem" with a few words, the checklist, photos and a note.
 * HHO-16: on cleaning work, the supplies used at the property.
 */
import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { AlertTriangle, Camera, Check, Clock, Loader2, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { FILE_TYPES } from "@shared/files";

type View = {
  business: string; staffName: string; yours: boolean;
  task: {
    number: number; title: string; description: string | null; status: string; statusLabel: string; statusReason: string | null;
    location: string | null; dueAt: string | null; timeZone: string; checklist: Array<{ id: string; text: string; done: boolean }>;
    photos: Array<{ name: string; uploadedAt: string }>;
  };
  actions: Array<"accept" | "decline" | "start" | "done" | "delayed" | "blocked">;
  supplies?: Array<{ id: string; name: string; unit: string | null; onHand: number; low: boolean }>;
};

const LABEL: Record<string, string> = { accept: "Accept", decline: "I can't do it", start: "Start", done: "Done", delayed: "Running late", blocked: "Problem" };
const NEEDS_TEXT = new Set(["delayed", "blocked"]);

async function call(path: string, init?: RequestInit) {
  const res = await fetch(path, { ...init, headers: init?.body instanceof FormData ? undefined : { "Content-Type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Something went wrong");
  return body.data;
}

export default function TaskLinkPage() {
  const [, params] = useRoute("/t/:token");
  const base = `/api/public/tasks/${params?.token ?? ""}`;
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [used, setUsed] = useState<Record<string, string>>({});
  const photo = useRef<HTMLInputElement>(null);

  useEffect(() => { call(base).then(setView, (e) => setError(e.message)); }, [base]);

  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setNotice(null);
    try {
      const data = await fn();
      if (data?.view) { setView(data.view); setNotice(data.message ?? null); } else if (data) setView(data);
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  };
  const act = (action: string, withText?: string) => run(async () => {
    const r = await call(`${base}/action`, { method: "POST", body: JSON.stringify({ action, text: withText ?? null }) });
    setPending(null);
    setText("");
    return r;
  });

  if (error) return <div className="mx-auto max-w-md p-6 text-center text-sm text-muted-foreground" data-testid="link-error">{error}</div>;
  if (!view) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 text-muted-foreground" /></div>;
  const t = view.task;
  const due = t.dueAt ? new Intl.DateTimeFormat(undefined, { timeZone: t.timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t.dueAt)) : null;
  const done = t.checklist.filter((i) => i.done).length;

  return (
    <div className="mx-auto max-w-md space-y-4 p-4" data-testid="task-link-page">
      <div className="text-sm text-muted-foreground">{view.business} · for {view.staffName}</div>
      <div>
        <h1 className="text-xl font-semibold" data-testid="link-title">#{t.number} {t.title}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={t.status === "blocked" || t.status === "delayed" ? "destructive" : "secondary"} data-testid="link-status">{t.statusLabel}</Badge>
          {due && <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="h-3.5 w-3.5" />{due}</span>}
        </div>
      </div>
      {t.location && (
        <a href={`https://maps.google.com/?q=${encodeURIComponent(t.location)}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-sm underline">
          <MapPin className="h-4 w-4 shrink-0" />{t.location}
        </a>
      )}
      {t.description && <p className="whitespace-pre-wrap text-sm">{t.description}</p>}
      {t.statusReason && (t.status === "blocked" || t.status === "delayed") && (
        <Card className="flex items-start gap-2 border-destructive/40 bg-destructive/5 p-3 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />{t.statusReason}</Card>
      )}
      {notice && <Card className="p-3 text-sm" data-testid="link-notice">{notice}</Card>}

      {view.yours ? (
        <div className="grid grid-cols-2 gap-2">
          {view.actions.map((a) => (
            <Button key={a} size="lg" variant={a === "blocked" || a === "decline" || a === "delayed" ? "outline" : "default"} disabled={busy}
              onClick={() => (NEEDS_TEXT.has(a) || a === "decline" ? setPending(a) : act(a))} data-testid={`link-action-${a}`}>
              {LABEL[a]}
            </Button>
          ))}
        </div>
      ) : <p className="text-sm text-muted-foreground" data-testid="link-closed">This task is {t.statusLabel.toLowerCase()}{t.status !== "completed" && t.status !== "cancelled" ? " or no longer yours" : ""}. Thank you!</p>}

      {pending && (
        <Card className="space-y-2 p-3">
          <div className="text-sm font-medium">{pending === "delayed" ? "How late, and why?" : pending === "blocked" ? "What is the problem?" : "Why can't you do it? (optional)"}</div>
          <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={pending === "blocked" ? "e.g. No key in the lockbox" : pending === "delayed" ? "e.g. 30 minutes, traffic" : ""} data-testid="link-reason" />
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => { setPending(null); setText(""); }}>Back</Button>
            <Button onClick={() => act(pending, text.trim())} disabled={busy || (NEEDS_TEXT.has(pending) && !text.trim())} data-testid="link-reason-send">Send</Button>
          </div>
        </Card>
      )}

      {t.checklist.length > 0 && (
        <Card className="space-y-2 p-3">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Checklist</h2><span className="text-xs text-muted-foreground" data-testid="link-progress">{done}/{t.checklist.length}</span></div>
          {t.checklist.map((i) => (
            <label key={i.id} className="flex items-center gap-3 py-1 text-base">
              <Checkbox className="h-5 w-5" checked={i.done} disabled={!view.yours || busy} data-testid={`link-check-${i.id}`}
                onCheckedChange={(v) => run(() => call(`${base}/checklist/${i.id}`, { method: "POST", body: JSON.stringify({ done: v === true }) }))} />
              <span className={i.done ? "text-muted-foreground line-through" : ""}>{i.text}</span>
            </label>
          ))}
        </Card>
      )}

      {view.yours && (view.supplies?.length ?? 0) > 0 && (
        <Card className="space-y-2 p-3" data-testid="link-supplies">
          <h2 className="font-semibold">Supplies used</h2>
          <p className="text-xs text-muted-foreground">How many of each did you use? Low items are restocked.</p>
          {view.supplies!.map((s) => (
            <label key={s.id} className="flex items-center justify-between gap-3 text-sm">
              <span>{s.name}{s.unit ? ` (${s.unit})` : ""}{s.low && <span className="text-xs text-destructive"> · low</span>}</span>
              <input type="number" min={0} inputMode="numeric" className="h-10 w-20 rounded-md border bg-background px-2 text-right" value={used[s.id] ?? ""}
                onChange={(e) => setUsed({ ...used, [s.id]: e.target.value })} data-testid={`link-used-${s.id}`} />
            </label>
          ))}
          <Button variant="outline" className="w-full" disabled={busy || !Object.values(used).some((q) => Number(q) > 0)} data-testid="link-supplies-send"
            onClick={() => run(async () => {
              const items = Object.entries(used).filter(([, q]) => Number(q) > 0).map(([supplyId, q]) => ({ supplyId, quantity: Math.round(Number(q)) }));
              const v = await call(`${base}/supplies`, { method: "POST", body: JSON.stringify({ items }) });
              setUsed({});
              setNotice("Supplies reported — thank you");
              return v;
            })}>
            Report supplies used
          </Button>
        </Card>
      )}

      {view.yours && (
        <Card className="space-y-2 p-3">
          <h2 className="font-semibold">Photos</h2>
          {t.photos.length > 0 && <ul className="text-sm text-muted-foreground" data-testid="link-photos">{t.photos.map((p, i) => <li key={i} className="flex items-center gap-1"><Check className="h-3.5 w-3.5" />{p.name}</li>)}</ul>}
          <Button variant="outline" className="w-full" disabled={busy} onClick={() => photo.current?.click()} data-testid="link-add-photo"><Camera className="mr-2 h-4 w-4" />Add a photo</Button>
          <input ref={photo} type="file" accept={Object.keys(FILE_TYPES).join(",")} capture="environment" className="hidden" data-testid="link-photo-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              const form = new FormData();
              form.append("file", file);
              run(async () => { const v = await call(`${base}/photos`, { method: "POST", body: form }); setNotice("Photo added"); return v; });
            }} />
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for your coordinator" data-testid="link-note" />
          <Button variant="outline" className="w-full" disabled={busy || !note.trim()} data-testid="link-note-send"
            onClick={() => run(async () => { const v = await call(`${base}/comment`, { method: "POST", body: JSON.stringify({ text: note.trim() }) }); setNote(""); setNotice("Note sent"); return v; })}>
            Send note
          </Button>
        </Card>
      )}
    </div>
  );
}
