/**
 * INB-10: Appointments → Calendar & reminders. The booking calendar (Google / Microsoft 365 via Integrations; a rep's
 * own calendar is set on their rep card), slot length and notice, confirmation + reminders (when, channels, texts,
 * WhatsApp template) and no-show detection. A preview shows the free times the AI will offer.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarCheck, ChevronDown, ChevronUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { REMINDER_CHANNELS, type ReminderChannel, type SchedulingSettings } from "@shared/scheduling";

type Settings = SchedulingSettings & { remindersSince: string | null; noShowSince: string | null };
type Calendar = { id: string; providerName: string; label: string; status: string };
const API = "/api/scheduling";
const NONE = "__none";
const CHANNEL_LABEL: Record<ReminderChannel, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "Email" };
const hours = (m: number) => (m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : m % 60 === 0 ? `${m / 60} h` : `${m} min`);

export function SchedulingSettingsCard() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const { data } = useQuery<{ data: Settings }>({ queryKey: [`${API}/settings`], enabled: open, staleTime: 0 });
  const { data: cals } = useQuery<{ data: Calendar[] }>({ queryKey: [`${API}/calendars`], enabled: open, staleTime: 0 });
  const { data: numbers } = useQuery<any>({ queryKey: ["/api/phone-numbers"], enabled: open });
  const [draft, setDraft] = useState<(Settings & { remindersEnabled?: boolean }) | null>(null);
  const [preview, setPreview] = useState<Array<{ date: string; slots: string[]; note: string | null }> | null>(null);
  const s = draft ?? (data?.data ? { ...data.data, remindersEnabled: data.data.remindersSince != null } : null);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${API}/settings`, s)).json(),
    onSuccess: () => { setDraft(null); queryClient.invalidateQueries({ queryKey: [`${API}/settings`] }); toast({ title: "Calendar & reminders saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const check = useMutation({
    mutationFn: async () => (await apiRequest("GET", `${API}/availability`)).json(),
    onSuccess: (r) => setPreview(r.data),
    onError: (e) => toast({ title: "Couldn't check", description: errText(e), variant: "destructive" }),
  });
  const numberList: Array<{ id: string; phoneNumber?: string; phone_number?: string }> = Array.isArray(numbers) ? numbers : numbers?.data ?? [];
  const set = (patch: Partial<Settings & { remindersEnabled?: boolean }>) => s && setDraft({ ...s, ...patch });
  const rem = s?.reminders;

  return (
    <Card className="p-4" data-testid="scheduling-settings">
      <button type="button" className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen(!open)} data-testid="button-toggle-scheduling">
        <span className="flex items-center gap-2 font-semibold"><CalendarCheck className="h-4 w-4" />Calendar & reminders</span>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">Google / Outlook calendar, confirmations, reminders, no-shows {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</span>
      </button>
      {open && s && rem && (
        <div className="mt-4 space-y-5">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1">
              <Label>Booking calendar</Label>
              <Select value={s.calendarConnectionId ?? NONE} onValueChange={(v) => set({ calendarConnectionId: v === NONE ? null : v })}>
                <SelectTrigger data-testid="select-booking-calendar"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No calendar (hours and bookings only)</SelectItem>
                  {cals?.data.map((c) => <SelectItem key={c.id} value={c.id}>{c.providerName}: {c.label}{c.status !== "connected" ? ` (${c.status})` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Connect Google or Outlook in <Link href="/app/integrations" className="underline">Integrations</Link>. A rep's own calendar (Lead intake → Routing) wins for their leads.</p>
            </div>
            <div className="space-y-1">
              <Label>Slots every</Label>
              <Select value={String(s.slotMinutes)} onValueChange={(v) => set({ slotMinutes: Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{[15, 20, 30, 45, 60, 90, 120].map((m) => <SelectItem key={m} value={String(m)}>{m} minutes</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>Book at least (minutes ahead)</Label><Input type="number" min={0} value={s.minNoticeMinutes} onChange={(e) => set({ minNoticeMinutes: Number(e.target.value) })} /></div>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <label className="flex items-center gap-2 font-medium"><Switch checked={Boolean(s.remindersEnabled)} onCheckedChange={(v) => set({ remindersEnabled: v })} data-testid="switch-reminders" />Send confirmations and reminders</label>
            <p className="text-xs text-muted-foreground">Only for appointments booked after you switch this on{s.remindersSince ? ` (on since ${new Date(s.remindersSince).toLocaleString()})` : ""}.</p>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm"><Switch checked={rem.confirmation} onCheckedChange={(v) => set({ reminders: { ...rem, confirmation: v } })} />Confirmation when booked</label>
              <div className="flex items-center gap-2 text-sm">
                Reminders before:
                <Input className="w-40" value={rem.beforeMinutes.join(", ")} onChange={(e) => set({ reminders: { ...rem, beforeMinutes: e.target.value.split(",").map((x) => Number(x.trim())).filter((n) => n > 0) } })} data-testid="input-reminder-minutes" />
                <span className="text-muted-foreground">minutes ({rem.beforeMinutes.map(hours).join(", ")})</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              Channels, in order:
              {REMINDER_CHANNELS.map((c) => (
                <Button key={c} type="button" size="sm" variant={rem.channels.includes(c) ? "default" : "outline"}
                  onClick={() => set({ reminders: { ...rem, channels: rem.channels.includes(c) ? rem.channels.filter((x) => x !== c) : [...rem.channels, c] } })}>
                  {rem.channels.includes(c) ? `${rem.channels.indexOf(c) + 1}. ` : ""}{CHANNEL_LABEL[c]}
                </Button>
              ))}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1"><Label>WhatsApp template ({"{{1}}"} name, {"{{2}}"} date, {"{{3}}"} time, {"{{4}}"} link)</Label><Input value={rem.whatsappTemplate ?? ""} onChange={(e) => set({ reminders: { ...rem, whatsappTemplate: e.target.value || null } })} data-testid="input-reminder-template" /></div>
              <div className="space-y-1">
                <Label>SMS number</Label>
                <Select value={rem.smsFromPhoneNumberId ?? NONE} onValueChange={(v) => set({ reminders: { ...rem, smsFromPhoneNumberId: v === NONE ? null : v } })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={NONE}>None</SelectItem>{numberList.map((n) => <SelectItem key={n.id} value={n.id}>{n.phoneNumber ?? n.phone_number}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>Confirmation text (SMS / email)</Label><Textarea rows={2} value={rem.confirmationText} onChange={(e) => set({ reminders: { ...rem, confirmationText: e.target.value } })} /></div>
              <div className="space-y-1"><Label>Reminder text (SMS / email)</Label><Textarea rows={2} value={rem.reminderText} onChange={(e) => set({ reminders: { ...rem, reminderText: e.target.value } })} /></div>
            </div>
            <p className="text-xs text-muted-foreground">Texts can use {"{{name}}"}, {"{{service}}"}, {"{{date}}"}, {"{{time}}"} and {"{{link}}"} (the guest's private reschedule / cancel page).</p>
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-lg border p-3">
            <label className="flex items-center gap-2 text-sm"><Switch checked={s.noShow.enabled} onCheckedChange={(v) => set({ noShow: { ...s.noShow, enabled: v } })} data-testid="switch-no-show" />Mark no-shows</label>
            <div className="flex items-center gap-2 text-sm">when not marked completed
              <Input type="number" min={5} className="w-24" value={s.noShow.graceMinutes} onChange={(e) => set({ noShow: { ...s.noShow, graceMinutes: Number(e.target.value) } })} />
              minutes after the end</div>
            <p className="w-full text-xs text-muted-foreground">A no-show starts automations with the trigger "Booking" and event "no_show" (e.g. a follow-up message).</p>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-2">
              <Button variant="outline" size="sm" onClick={() => check.mutate()} disabled={check.isPending} data-testid="button-preview-slots">Show the free times the AI offers</Button>
              {preview && (
                <div className="space-y-1 text-sm" data-testid="slots-preview">
                  {!preview.length && <p className="text-muted-foreground">No free times in the next weeks.</p>}
                  {preview.map((d) => <div key={d.date}><span className="font-medium">{d.date}:</span> {d.slots.length ? d.slots.slice(0, 12).map((t) => <Badge key={t} variant="outline" className="mr-1">{t}</Badge>) : <span className="text-muted-foreground">{d.note}</span>}</div>)}
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {draft && <Button variant="ghost" onClick={() => setDraft(null)}>Discard</Button>}
              <Button onClick={() => save.mutate()} disabled={!draft || save.isPending} data-testid="button-save-scheduling">Save</Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
