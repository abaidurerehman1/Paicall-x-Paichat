/**
 * INB-10: /a/:token — the guest's private page for their appointment (the link in the confirmation and reminders).
 * They see the booking and can move it to a free time (the business's hours and calendar) or cancel it.
 * No login; the link is the key.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { CalendarDays, Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm";

type Appointment = { business: string; service: string; name: string; date: string; time: string; duration: number; status: string; timezone: string; canChange: boolean };
type Day = { date: string; times: string[]; note: string | null };

const api = (token: string, path = "", init?: RequestInit) =>
  fetch(`/api/public/appointments/${encodeURIComponent(token)}${path}`, { ...init, headers: { "Content-Type": "application/json" } }).then(async (r) => ({ ok: r.ok, body: await r.json() }));

const pretty = (date: string, time?: string) => {
  const d = new Date(`${date}T${time ?? "12:00"}:00`);
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }) + (time ? ` at ${time}` : "");
};

export default function AppointmentManagePage() {
  const confirm = useConfirm();
  const [, params] = useRoute("/a/:token");
  const token = params?.token ?? "";
  const [appt, setAppt] = useState<Appointment | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [pickDate, setPickDate] = useState("");

  const load = async (date?: string) => {
    const r = await api(token, date ? `?date=${date}` : "");
    if (!r.ok) { setError(r.body.error ?? "This link is not valid"); return; }
    setAppt(r.body.data.appointment);
    setDays(r.body.data.free);
  };
  useEffect(() => { load(); }, [token]);

  const cancel = async () => {
    if (!(await confirm({ title: "Cancel this appointment?", confirmLabel: "Cancel appointment", cancelLabel: "Keep it", destructive: true }))) return;
    setBusy(true);
    const r = await api(token, "/cancel", { method: "POST" });
    setBusy(false);
    if (!r.ok) { setMessage(r.body.error); return; }
    setMessage("Your appointment is cancelled.");
    await load();
  };
  const move = async (date: string, time: string) => {
    setBusy(true);
    const r = await api(token, "/reschedule", { method: "POST", body: JSON.stringify({ date, time }) });
    setBusy(false);
    if (!r.ok) { setMessage(r.body.error); await load(date); return; }
    setMessage(`Moved to ${pretty(date, time)}.`);
    setMoving(false);
    await load();
  };

  if (error) return <div className="mx-auto max-w-md p-6"><Card className="p-6 text-center" data-testid="appointment-error">{error}</Card></div>;
  if (!appt) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin" /></div>;

  return (
    <div className="mx-auto max-w-lg space-y-4 p-4" data-testid="appointment-manage">
      <Card className="space-y-2 p-5">
        <p className="text-sm text-muted-foreground">{appt.business}</p>
        <h1 className="flex items-center gap-2 text-xl font-semibold"><CalendarDays className="h-5 w-5" />{appt.service}</h1>
        <p data-testid="appointment-when">{pretty(appt.date, appt.time)} <span className="text-muted-foreground">({appt.duration} min, {appt.timezone})</span></p>
        <p className="text-sm">For {appt.name}</p>
        {appt.status !== "scheduled" && <p className="font-medium text-destructive" data-testid="appointment-status">This appointment is {appt.status.replace("_", " ")}.</p>}
        {message && <p className="rounded bg-muted p-2 text-sm" data-testid="appointment-message">{message}</p>}
      </Card>
      {appt.canChange && !moving && (
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => setMoving(true)} disabled={busy} data-testid="button-reschedule">Change the time</Button>
          <Button variant="outline" onClick={cancel} disabled={busy} data-testid="button-cancel-appointment"><X className="h-4 w-4 mr-1" />Cancel</Button>
        </div>
      )}
      {appt.canChange && moving && (
        <Card className="space-y-3 p-4" data-testid="free-times">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium">Choose a new time</p>
            <Input type="date" className="w-44" value={pickDate} onChange={(e) => { setPickDate(e.target.value); if (e.target.value) load(e.target.value); }} />
          </div>
          {!days.length && <p className="text-sm text-muted-foreground">No free times found. Try another date.</p>}
          {days.map((d) => (
            <div key={d.date} className="space-y-1">
              <p className="text-sm font-medium">{pretty(d.date)}</p>
              {d.times.length ? (
                <div className="flex flex-wrap gap-2">
                  {d.times.map((t) => <Button key={t} size="sm" variant="outline" disabled={busy} onClick={() => move(d.date, t)} data-testid={`slot-${d.date}-${t}`}><Check className="h-3 w-3 mr-1" />{t}</Button>)}
                </div>
              ) : <p className="text-sm text-muted-foreground">{d.note}</p>}
            </div>
          ))}
          <Button variant="ghost" size="sm" onClick={() => setMoving(false)}>Keep the current time</Button>
        </Card>
      )}
    </div>
  );
}
