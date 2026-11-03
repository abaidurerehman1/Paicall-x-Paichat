/**
 * OPS-05: /s/:token — the staff app. A field staff member's personal link, installable on the
 * home screen, no login: today's tasks, directions, accept / start / done, running late / problem,
 * checklist, photos, clock in / out and notes.
 *
 * Poor signal is normal on site: every action goes to the outbox (IndexedDB) and shows at once;
 * it is sent when there is a connection (in order, each applied once). The service worker
 * (/staff-sw.js) keeps the app and the last task data available offline and shows push
 * notifications.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { AlertTriangle, Bell, Camera, Check, ChevronLeft, Clock, Loader2, MapPin, Navigation, RefreshCw, WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { FILE_TYPES } from "@shared/files";
import { enqueue, flush, newClientId, pending, type OutboxItem } from "@/components/staff/outbox";

type Summary = {
  id: string; number: number; title: string; status: string; statusLabel: string; priority: string; dueAt: string | null;
  deadlineAt: string | null; deadlineLabel: string | null; location: string | null; propertyName: string | null; done: number; items: number;
};
type Home = { staffName: string; business: string; timeZone: string; today: Summary[]; upcoming: Summary[]; later: Summary[]; done: Summary[] };
type TaskView = {
  id: string; number: number; title: string; description: string | null; status: string; statusLabel: string; statusReason: string | null; priority: string;
  dueAt: string | null; deadlineAt: string | null; deadlineLabel: string | null; location: string | null; propertyName: string | null; mapsUrl: string | null;
  checklist: Array<{ id: string; text: string; done: boolean }>; photos: Array<{ id: string; name: string }>;
  timeEntries: Array<{ id: string; clockInAt: string; clockOutAt: string | null; minutes: number | null }>; clockedIn: boolean; actions: string[];
  /** HHO-15: photos still needed before Done counts (turnover cleans); damage / missing items can be reported. */
  photosNeeded: number; canReport: boolean;
};

const LABEL: Record<string, string> = { accept: "Accept", decline: "I can't do it", start: "Start", done: "Done", delayed: "Running late", blocked: "Problem" };
const time = (v: string, zone?: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(v));
const hhmm = (v: string) => new Date(v).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

async function getJson(url: string) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Could not load");
  return body.data;
}

/** The buttons a task offers in each status (as the server decides), so offline taps update them too. */
function actionsFor(status: string): string[] {
  if (status === "pending") return ["accept", "decline", "blocked"];
  if (status === "in_progress") return ["done", "delayed", "blocked"];
  if (status === "completed" || status === "cancelled") return [];
  return ["start", "delayed", "blocked"];
}

/** Where the phone is, if it says within 5 s (clock in / out); never blocks the tap. */
function position(): Promise<{ latitude: number; longitude: number } | null> {
  if (!("geolocation" in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 5000);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(timer); resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }); },
      () => { clearTimeout(timer); resolve(null); },
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 60_000 },
    );
  });
}

export default function StaffAppPage() {
  const [, params] = useRoute("/s/:token");
  const token = params?.token ?? "";
  const base = `/api/public/staff-app/${token}`;
  const [home, setHome] = useState<Home | null>(null);
  const [task, setTask] = useState<TaskView | null>(null);
  const [taskId, setTaskId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("task"));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<OutboxItem[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [ask, setAsk] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [push, setPush] = useState<"off" | "on" | "unsupported">("off");
  const photo = useRef<HTMLInputElement>(null);

  // Installable app: manifest and service worker scoped to this person's link.
  useEffect(() => {
    if (!token) return;
    const link = document.createElement("link");
    link.rel = "manifest";
    link.href = `${base}/manifest.webmanifest`;
    document.head.appendChild(link);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/staff-sw.js", { scope: `/s/${token}` })
        .then(async (reg) => setPush((await reg.pushManager?.getSubscription()) ? "on" : "off"))
        .catch(() => setPush("unsupported"));
    } else setPush("unsupported");
    return () => { link.remove(); };
  }, [token, base]);

  const loadHome = useCallback(() => getJson(base).then((h) => { setHome(h); setError(null); }, (e) => setError(e.message)), [base]);
  const loadTask = useCallback((id: string) => getJson(`${base}/tasks/${id}`).then(setTask, (e) => { setNotice(e.message); setTask(null); setTaskId(null); }), [base]);

  const refreshQueue = useCallback(async () => setWaiting(await pending().catch(() => [])), []);
  const send = useCallback(async () => {
    const r = await flush().catch(() => null);
    await refreshQueue();
    if (!r) return;
    if (r.failed.length) setNotice(`Not saved: ${r.failed.map((f) => `${f.label} (${f.error})`).join("; ")}`);
    if (r.sent) {
      if (r.last?.message) setNotice(r.last.message);
      await loadHome();
      if (taskId) await loadTask(taskId);
    }
  }, [refreshQueue, loadHome, loadTask, taskId]);

  useEffect(() => { loadHome(); refreshQueue().then(send); }, [loadHome, refreshQueue, send]);
  useEffect(() => { if (taskId) loadTask(taskId); else setTask(null); }, [taskId, loadTask]);
  useEffect(() => {
    const up = () => { setOnline(true); send(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const timer = setInterval(send, 15_000);
    const back = () => setTaskId(new URLSearchParams(window.location.search).get("task"));
    window.addEventListener("popstate", back);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); clearInterval(timer); window.removeEventListener("popstate", back); };
  }, [send]);

  const open = (id: string | null) => {
    history.pushState(null, "", id ? `?task=${id}` : window.location.pathname);
    setTaskId(id);
    setNotice(null);
  };

  /** Queue an action, show it straight away, send when possible. */
  const queue = async (item: Omit<OutboxItem, "id" | "createdAt">, optimistic?: (t: TaskView) => TaskView) => {
    await enqueue({ ...item, id: newClientId(), createdAt: Date.now() });
    if (optimistic && task) setTask(optimistic(task));
    await refreshQueue();
    send();
  };

  /** Photos still to send before Done counts — those waiting for signal count as sent. */
  const photosMissing = (t: TaskView) => Math.max(0, t.photosNeeded - waiting.filter((w) => w.kind === "photo" && w.url.includes(`/tasks/${t.id}/`)).length);

  const act = (action: string, why?: string) => {
    if (!task) return;
    if (action === "done" && photosMissing(task) > 0) {
      const n = photosMissing(task);
      setNotice(`Please add ${n} more photo${n === 1 ? "" : "s"} of the finished clean first, then tap Done.`);
      return;
    }
    if (action === "report") {
      queue({ url: `${base}/tasks/${task.id}/report`, kind: "json", body: { text: why ?? "" }, label: "Damage report" });
      setNotice("Thanks — your host will be told. A photo helps: add one below.");
      setAsk(null);
      setText("");
      return;
    }
    const status: Record<string, [string, string]> = { accept: ["accepted", "Accepted"], start: ["in_progress", "In progress"], done: ["completed", "Completed"], delayed: ["delayed", "Delayed"], blocked: ["blocked", "Blocked"] };
    queue({ url: `${base}/tasks/${task.id}/action`, kind: "json", body: { action, text: why ?? null }, label: LABEL[action] },
      (t) => (status[action] ? { ...t, status: status[action][0], statusLabel: status[action][1], statusReason: why ?? t.statusReason, actions: actionsFor(status[action][0]) } : t));
    setAsk(null);
    setText("");
  };

  const clock = async (type: "in" | "out") => {
    if (!task) return;
    const at = new Date().toISOString(); // the moment they tapped, even if it is sent later
    const where = await position();
    queue({ url: `${base}/tasks/${task.id}/clock`, kind: "json", body: { type, at, ...(where ?? {}) }, label: type === "in" ? "Clock in" : "Clock out" },
      (t) => ({
        ...t, clockedIn: type === "in",
        status: type === "in" && t.status !== "in_progress" ? "in_progress" : t.status,
        statusLabel: type === "in" && t.status !== "in_progress" ? "In progress" : t.statusLabel,
        actions: type === "in" && t.actions.length ? actionsFor("in_progress") : t.actions,
        timeEntries: type === "in" ? [...t.timeEntries, { id: `local-${at}`, clockInAt: at, clockOutAt: null, minutes: null }]
          : t.timeEntries.map((e) => (e.clockOutAt ? e : { ...e, clockOutAt: at, minutes: Math.round((Date.parse(at) - Date.parse(e.clockInAt)) / 60_000) })),
      }));
  };

  const turnOnPush = async () => {
    try {
      if ((await Notification.requestPermission()) !== "granted") return setNotice("Notifications are blocked for this site in the phone's settings.");
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await getJson(`${base}/push/key`);
      const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(publicKey.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const res = await fetch(`${base}/push`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON() }) });
      if (!res.ok) throw new Error("Not saved");
      setPush("on");
      setNotice("Notifications are on: you will hear about new tasks and reminders.");
    } catch {
      setNotice("Notifications could not be turned on on this phone.");
    }
  };

  if (error && !home) return <div className="mx-auto max-w-md p-6 text-center text-sm text-muted-foreground" data-testid="app-error">{error}</div>;
  if (!home) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 text-muted-foreground" /></div>;

  const banner = (
    <>
      {(!online || waiting.length > 0) && (
        <Card className="flex items-center gap-2 border-amber-500/40 bg-amber-500/10 p-3 text-sm" data-testid="app-outbox">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span className="flex-1">{waiting.length ? `${waiting.length} change${waiting.length > 1 ? "s" : ""} waiting to send — they go as soon as you have signal.` : "No signal: you can keep working."}</span>
          {waiting.length > 0 && <Button size="sm" variant="outline" onClick={send} aria-label="Send now"><RefreshCw className="h-4 w-4" /></Button>}
        </Card>
      )}
      {notice && <Card className="p-3 text-sm" data-testid="app-notice">{notice}</Card>}
    </>
  );

  // ── One task ──
  if (taskId && task) {
    const t = task;
    const done = t.checklist.filter((i) => i.done).length;
    return (
      <div className="mx-auto max-w-md space-y-4 p-4" data-testid="app-task">
        <button className="flex items-center gap-1 text-sm text-muted-foreground" onClick={() => open(null)} data-testid="app-back"><ChevronLeft className="h-4 w-4" />My tasks</button>
        {banner}
        <div>
          <h1 className="text-xl font-semibold" data-testid="app-task-title">#{t.number} {t.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={t.status === "blocked" || t.status === "delayed" ? "destructive" : "secondary"} data-testid="app-task-status">{t.statusLabel}</Badge>
            {t.dueAt && <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="h-3.5 w-3.5" />{time(t.dueAt, home.timeZone)}</span>}
          </div>
          {t.deadlineAt && <p className="mt-1 text-sm font-medium" data-testid="app-deadline">{t.deadlineLabel ?? "Deadline"} {time(t.deadlineAt, home.timeZone)}</p>}
        </div>
        {t.location && (
          <div className="flex items-start gap-2 text-sm">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0" /><span className="flex-1">{t.location}</span>
            {t.mapsUrl && <a href={t.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline" data-testid="app-directions"><Navigation className="h-4 w-4" />Directions</a>}
          </div>
        )}
        {t.description && <p className="whitespace-pre-wrap text-sm">{t.description}</p>}
        {t.statusReason && (t.status === "blocked" || t.status === "delayed") && (
          <Card className="flex gap-2 border-destructive/40 bg-destructive/5 p-3 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />{t.statusReason}</Card>
        )}

        {t.actions.length > 0 && (
          <Card className="space-y-3 p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Time on site</span>
              <Button size="lg" variant={t.clockedIn ? "outline" : "default"} onClick={() => clock(t.clockedIn ? "out" : "in")} data-testid={t.clockedIn ? "app-clock-out" : "app-clock-in"}>
                <Clock className="mr-2 h-4 w-4" />{t.clockedIn ? "Clock out" : "Clock in"}
              </Button>
            </div>
            {t.timeEntries.length > 0 && (
              <ul className="space-y-1 text-xs text-muted-foreground" data-testid="app-time-entries">
                {t.timeEntries.map((e) => <li key={e.id}>In {hhmm(e.clockInAt)}{e.clockOutAt ? ` · out ${hhmm(e.clockOutAt)} · ${e.minutes} min` : " · on site now"}</li>)}
              </ul>
            )}
          </Card>
        )}

        {t.actions.length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {t.actions.map((a) => (
              <Button key={a} size="lg" variant={a === "blocked" || a === "decline" || a === "delayed" ? "outline" : "default"}
                onClick={() => (a === "delayed" || a === "blocked" || a === "decline" ? setAsk(a) : act(a))} data-testid={`app-action-${a}`}>{LABEL[a]}</Button>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground" data-testid="app-task-closed">This task is {t.statusLabel.toLowerCase()}. Thank you!</p>}
        {t.actions.length > 0 && photosMissing(t) > 0 && (
          <p className="flex items-center gap-1 text-sm text-amber-600 dark:text-amber-400" data-testid="app-photos-needed">
            <Camera className="h-4 w-4" />Send {photosMissing(t)} more photo{photosMissing(t) === 1 ? "" : "s"} of the finished clean before Done.
          </p>
        )}
        {t.canReport && !ask && (
          <Button variant="ghost" className="w-full" onClick={() => setAsk("report")} data-testid="app-report">
            <AlertTriangle className="mr-2 h-4 w-4" />Report damage or a missing item
          </Button>
        )}
        {ask && (
          <Card className="space-y-2 p-3">
            <div className="text-sm font-medium">
              {ask === "delayed" ? "How late, and why?" : ask === "blocked" ? "What is the problem?" : ask === "report" ? "What is damaged or missing?" : "Why can't you do it? (optional)"}
            </div>
            <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} data-testid="app-reason" />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => { setAsk(null); setText(""); }}>Back</Button>
              <Button onClick={() => act(ask, text.trim())} disabled={ask !== "decline" && !text.trim()} data-testid="app-reason-send">Send</Button>
            </div>
          </Card>
        )}

        {t.checklist.length > 0 && (
          <Card className="space-y-2 p-3">
            <div className="flex items-center justify-between"><h2 className="font-semibold">Checklist</h2><span className="text-xs text-muted-foreground" data-testid="app-progress">{done}/{t.checklist.length}</span></div>
            {t.checklist.map((i) => (
              <label key={i.id} className="flex items-center gap-3 py-1 text-base">
                <Checkbox className="h-6 w-6" checked={i.done} disabled={!t.actions.length} data-testid={`app-check-${i.id}`}
                  onCheckedChange={(v) => queue({ url: `${base}/tasks/${t.id}/checklist/${i.id}`, kind: "json", body: { done: v === true }, label: `Checklist: ${i.text}` },
                    (x) => ({ ...x, checklist: x.checklist.map((c) => (c.id === i.id ? { ...c, done: v === true } : c)) }))} />
                <span className={i.done ? "text-muted-foreground line-through" : ""}>{i.text}</span>
              </label>
            ))}
          </Card>
        )}

        {t.actions.length > 0 && (
          <Card className="space-y-2 p-3">
            <h2 className="font-semibold">Photos and notes</h2>
            {(t.photos.length > 0 || waiting.some((w) => w.kind === "photo")) && (
              <ul className="text-sm text-muted-foreground" data-testid="app-photos">
                {t.photos.map((p) => <li key={p.id} className="flex items-center gap-1"><Check className="h-3.5 w-3.5" />{p.name}</li>)}
                {waiting.filter((w) => w.kind === "photo" && w.url.includes(t.id)).map((w) => <li key={w.id} className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{w.fileName} (waiting for signal)</li>)}
              </ul>
            )}
            <Button variant="outline" className="w-full" onClick={() => photo.current?.click()} data-testid="app-add-photo"><Camera className="mr-2 h-4 w-4" />Add a photo</Button>
            <input ref={photo} type="file" accept={Object.keys(FILE_TYPES).join(",")} capture="environment" className="hidden" data-testid="app-photo-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) queue({ url: `${base}/tasks/${t.id}/photos`, kind: "photo", file, fileName: file.name || "photo.jpg", label: `Photo ${file.name}` });
              }} />
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for your coordinator" data-testid="app-note" />
            <Button variant="outline" className="w-full" disabled={!note.trim()} data-testid="app-note-send"
              onClick={() => { queue({ url: `${base}/tasks/${t.id}/comment`, kind: "json", body: { text: note.trim() }, label: "Note" }); setNote(""); setNotice("Note saved"); }}>
              Send note
            </Button>
          </Card>
        )}
      </div>
    );
  }

  // ── My tasks ──
  const section = (title: string, items: Summary[], testId: string) => items.length > 0 && (
    <div className="space-y-2" data-testid={testId}>
      <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>
      {items.map((s) => (
        <button key={s.id} onClick={() => open(s.id)} className="w-full rounded-lg border p-3 text-left active:bg-muted" data-testid={`app-item-${s.number}`}>
          <div className="flex items-start justify-between gap-2">
            <span className="font-medium">#{s.number} {s.title}</span>
            <Badge variant={s.status === "completed" ? "outline" : s.status === "blocked" || s.status === "delayed" ? "destructive" : "secondary"}>{s.statusLabel}</Badge>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            {s.dueAt && <span>{time(s.dueAt, home.timeZone)}</span>}
            {s.propertyName && <span>{s.propertyName}</span>}
            {s.items > 0 && <span>{s.done}/{s.items} done</span>}
            {s.deadlineAt && s.status !== "completed" && <span className="font-medium text-foreground">{s.deadlineLabel ?? "Deadline"} {time(s.deadlineAt, home.timeZone)}</span>}
          </div>
        </button>
      ))}
    </div>
  );
  const nothing = !home.today.length && !home.upcoming.length && !home.later.length;
  return (
    <div className="mx-auto max-w-md space-y-4 p-4" data-testid="staff-app">
      <div className="flex items-center justify-between gap-2">
        <div><div className="text-sm text-muted-foreground">{home.business}</div><h1 className="text-xl font-semibold">Hi {home.staffName.split(" ")[0]}</h1></div>
        {push === "off" && <Button size="sm" variant="outline" onClick={turnOnPush} data-testid="app-push"><Bell className="mr-1 h-4 w-4" />Notify me</Button>}
      </div>
      {banner}
      {nothing && <p className="text-sm text-muted-foreground" data-testid="app-empty">No tasks for you right now.</p>}
      {section("Today", home.today, "app-today")}
      {section("Next 7 days", home.upcoming, "app-upcoming")}
      {section("Later", home.later, "app-later")}
      {section("Done today", home.done, "app-done")}
    </div>
  );
}
