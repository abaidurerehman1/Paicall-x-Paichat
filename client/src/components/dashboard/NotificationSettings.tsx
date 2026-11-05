/**
 * DSH-05: Settings → Notifications — per notification type, how it reaches you (in-app, email instantly or in
 * the daily digest, WhatsApp, SMS, push), which types are critical (they ignore quiet hours), quiet hours,
 * the digest time, where alerts go, push in this browser, test sends and the recent send log.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BellRing, Loader2, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import type { EmailMode, NotificationSettings as Settings, NotificationType, TypePreference } from "@shared/notifications";

const API = "/api/notification-settings";

type TypeRow = NotificationType & { preference: TypePreference };
type Data = { settings: Settings; types: TypeRow[]; timezone: string; fallback: { email: string | null; phone: string | null }; pushDevices: number };
type Delivery = { id: string; typeLabel: string; title: string; channel: string; digest: boolean; critical: boolean; status: string; error: string | null; sendAfter: string; sentAt: string | null; createdAt: string };

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = { sent: "default", pending: "secondary", failed: "destructive", skipped: "outline" };

function base64ToUint8(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** Registers the dashboard service worker and sends this browser's push subscription to the server. */
async function enablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser does not support push notifications");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications are blocked for this site in the browser settings");
  const reg = await navigator.serviceWorker.register("/app-sw.js", { scope: "/app" });
  await navigator.serviceWorker.ready;
  const { data } = await (await apiRequest("GET", `${API}/push/key`)).json();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToUint8(data.publicKey) }));
  await apiRequest("POST", `${API}/push`, sub.toJSON());
}

export function NotificationSettings() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Data }>({ queryKey: [API] });
  const { data: log } = useQuery<{ data: Delivery[] }>({ queryKey: [`${API}/deliveries`], refetchInterval: 30_000 });
  const [draft, setDraft] = useState<Settings | null>(null);
  const settings = draft ?? data?.data.settings ?? null;

  const groups = useMemo(() => {
    const out = new Map<string, TypeRow[]>();
    for (const t of data?.data.types ?? []) out.set(t.group, [...(out.get(t.group) ?? []), t]);
    return [...out.entries()];
  }, [data]);

  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", API, settings)).json(),
    onSuccess: () => { setDraft(null); queryClient.invalidateQueries({ queryKey: [API] }); toast({ title: "Notification settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const test = useMutation({
    mutationFn: async (channel: string) => (await apiRequest("POST", `${API}/test`, { channel })).json(),
    onSuccess: (r) => { toast({ title: "Test queued", description: r.data?.message }); setTimeout(() => queryClient.invalidateQueries({ queryKey: [`${API}/deliveries`] }), 3000); },
    onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }),
  });
  const push = useMutation({
    mutationFn: enablePush,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [API] }); toast({ title: "Push notifications are on in this browser" }); },
    onError: (e) => toast({ title: "Push not turned on", description: errText(e), variant: "destructive" }),
  });

  if (isLoading || !settings || !data) return <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  const prefOf = (key: string) => settings.types[key] ?? data.data.types.find((t) => t.key === key)!.preference;
  const setPref = (key: string, patch: Partial<TypePreference>) =>
    setDraft({ ...settings, types: { ...settings.types, [key]: { ...prefOf(key), ...patch } } });
  const set = (patch: Partial<Settings>) => setDraft({ ...settings, ...patch });

  return (
    <div className="space-y-4" data-testid="notification-settings">
      <Card className="p-4 space-y-4">
        <div>
          <h2 className="font-semibold">Where alerts go</h2>
          <p className="text-sm text-muted-foreground">Times are in your workspace time zone ({data.data.timezone}).</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>Email for alerts</Label>
            <Input type="email" placeholder={data.data.fallback.email ?? "you@example.com"} value={settings.alertEmail ?? ""} onChange={(e) => set({ alertEmail: e.target.value || null })} data-testid="input-alert-email" />
          </div>
          <div className="space-y-1">
            <Label>Phone for WhatsApp / SMS alerts</Label>
            <Input placeholder={data.data.fallback.phone ?? "+971501234567"} value={settings.alertPhone ?? ""} onChange={(e) => set({ alertPhone: e.target.value || null })} data-testid="input-alert-phone" />
            <p className="text-xs text-muted-foreground">Empty: the approvals WhatsApp number. SMS uses the SMS number in Staff → Dispatch.</p>
          </div>
          <div className="space-y-1">
            <Label>WhatsApp alert template</Label>
            <div className="flex gap-2">
              <Input placeholder="alert_notice" value={settings.alertTemplate?.name ?? ""} onChange={(e) => set({ alertTemplate: { ...settings.alertTemplate, name: e.target.value || null } })} data-testid="input-alert-template" />
              <Input className="w-24" value={settings.alertTemplate?.language ?? "en_US"} onChange={(e) => set({ alertTemplate: { ...settings.alertTemplate, language: e.target.value } })} />
            </div>
            <p className="text-xs text-muted-foreground">An approved utility template ({"{{1}}"} title, {"{{2}}"} details, {"{{3}}"} link), used when the person hasn't written to your WhatsApp number in 24 hours.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={settings.quietHours.enabled} onCheckedChange={(v) => set({ quietHours: { ...settings.quietHours, enabled: v } })} data-testid="switch-quiet-hours" />
            Quiet hours
          </label>
          <div className="space-y-1"><Label>From</Label><Input type="time" className="w-32" value={settings.quietHours.start} onChange={(e) => set({ quietHours: { ...settings.quietHours, start: e.target.value } })} data-testid="input-quiet-start" /></div>
          <div className="space-y-1"><Label>Until</Label><Input type="time" className="w-32" value={settings.quietHours.end} onChange={(e) => set({ quietHours: { ...settings.quietHours, end: e.target.value } })} data-testid="input-quiet-end" /></div>
          <div className="space-y-1"><Label>Daily digest at</Label><Input type="time" className="w-32" value={settings.digestTime} onChange={(e) => set({ digestTime: e.target.value })} data-testid="input-digest-time" /></div>
        </div>
        <p className="text-xs text-muted-foreground">During quiet hours, email, WhatsApp, SMS and push wait until they end. Critical alerts always go out at once.</p>
      </Card>

      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">What reaches you, and how</h2>
            <p className="text-sm text-muted-foreground">The bell shows everything you keep in-app. Critical alerts always appear in the bell.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => push.mutate()} disabled={push.isPending} data-testid="button-enable-push">
            <BellRing className="h-4 w-4 mr-2" />{data.data.pushDevices ? `Push on (${data.data.pushDevices} browser${data.data.pushDevices === 1 ? "" : "s"}) — add this one` : "Turn on push in this browser"}
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-2 pr-3 font-medium">Notification</th><th className="px-2 font-medium">In-app</th><th className="px-2 font-medium">Email</th><th className="px-2 font-medium">WhatsApp</th><th className="px-2 font-medium">SMS</th><th className="px-2 font-medium">Push</th><th className="px-2 font-medium">Critical</th></tr>
            </thead>
            {groups.map(([group, rows]) => (
              <tbody key={group}>
                <tr><td colSpan={7} className="pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</td></tr>
                {rows.map((t) => {
                  const p = prefOf(t.key);
                  return (
                    <tr key={t.key} className="border-t" data-testid={`row-type-${t.key}`}>
                      <td className="py-2 pr-3"><div className="font-medium">{t.label}</div><div className="text-xs text-muted-foreground">{t.description}</div></td>
                      <td className="px-2"><Switch checked={p.inApp} onCheckedChange={(v) => setPref(t.key, { inApp: v })} aria-label={`${t.label} in-app`} /></td>
                      <td className="px-2">
                        <Select value={p.email} onValueChange={(v) => setPref(t.key, { email: v as EmailMode })}>
                          <SelectTrigger className="h-8 w-28" data-testid={`select-email-${t.key}`}><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="off">Off</SelectItem><SelectItem value="instant">Instantly</SelectItem><SelectItem value="digest">Daily digest</SelectItem></SelectContent>
                        </Select>
                      </td>
                      <td className="px-2"><Switch checked={p.whatsapp} onCheckedChange={(v) => setPref(t.key, { whatsapp: v })} aria-label={`${t.label} WhatsApp`} data-testid={`switch-whatsapp-${t.key}`} /></td>
                      <td className="px-2"><Switch checked={p.sms} onCheckedChange={(v) => setPref(t.key, { sms: v })} aria-label={`${t.label} SMS`} /></td>
                      <td className="px-2"><Switch checked={p.push} onCheckedChange={(v) => setPref(t.key, { push: v })} aria-label={`${t.label} push`} data-testid={`switch-push-${t.key}`} /></td>
                      <td className="px-2"><Switch checked={p.critical} onCheckedChange={(v) => setPref(t.key, { critical: v })} aria-label={`${t.label} critical`} data-testid={`switch-critical-${t.key}`} /></td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
        <div className="flex justify-end gap-2">
          {draft && <Button variant="ghost" onClick={() => setDraft(null)}>Discard changes</Button>}
          <Button onClick={() => save.mutate()} disabled={!draft || save.isPending} data-testid="button-save-notification-settings">Save</Button>
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Recent sends</h2>
          <div className="flex flex-wrap gap-2">
            {["email", "whatsapp", "sms", "push"].map((c) => (
              <Button key={c} variant="outline" size="sm" onClick={() => test.mutate(c)} disabled={test.isPending} data-testid={`button-test-${c}`}>
                <Send className="h-3.5 w-3.5 mr-1.5" />Test {c === "sms" ? "SMS" : c === "whatsapp" ? "WhatsApp" : c}
              </Button>
            ))}
          </div>
        </div>
        {!log?.data.length ? <p className="text-sm text-muted-foreground">Nothing sent outside the app yet.</p> : (
          <ul className="divide-y text-sm" data-testid="delivery-log">
            {log.data.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                <Badge variant={STATUS_VARIANT[d.status] ?? "outline"}>{d.status}</Badge>
                <span className="font-medium">{d.channel}{d.digest ? " (digest)" : ""}</span>
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                <span className="text-xs text-muted-foreground">{new Date(d.sentAt ?? d.sendAfter).toLocaleString()}</span>
                {d.error && <span className="w-full text-xs text-destructive">{d.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
