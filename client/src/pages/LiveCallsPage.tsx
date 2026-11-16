/**
 * CAL-10: /app/live-calls — every call on the line now. A supervisor can read the live transcript, listen in the
 * browser, whisper guidance to the AI, take the call over with their microphone, transfer it warm to a team
 * member, or end it. Also the warm-transfer settings and the latest transfers.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Broadcast, Ear, Loader2, Mic, MicOff, PhoneForwarded, PhoneOff, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/layout/PageHeader";
import { CallsTabs } from "@/components/calling/CallsTabs";
import { DataCard } from "@/components/layout/DataCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CallPlayer, MicStream } from "@/lib/live-audio";
import type { LiveCallSettings } from "@shared/live-calls";
import { useConfirm } from "@/components/ui/confirm";

type LiveCall = {
  table: string; id: string; engine: "twilio-openai" | "plivo" | "elevenlabs"; status: string; direction: string; prospect: string; ourNumber: string;
  contactName: string | null; campaignId: string | null; campaignName: string | null; agentName: string | null; startedAt: string;
  listenable: boolean; takenOver: boolean; transfer: { id: string; status: string } | null;
};
type Transfer = {
  id: string; status: string; prospectName: string | null; prospectPhone: string | null; summary: string; requestedBy: string; acceptedBy: string | null;
  rung: Array<{ name: string; state: string }>; callbackBooked: boolean; detail: string | null; createdAt: string;
};
type Target = { id: string; name: string; phone: string | null; available: boolean };
type Line = { role: string; text: string };

const KEY = "/api/live-calls";
const ENGINE_LABEL = { "twilio-openai": "Twilio + OpenAI", plivo: "Plivo", elevenlabs: "ElevenLabs" };
const TRANSFER_LABEL: Record<string, string> = { ringing: "Ringing the team", connected: "Transferred", no_answer: "Nobody free: callback booked", failed: "Failed" };

function useClock() {
  const [, setT] = useState(0);
  useEffect(() => { const i = setInterval(() => setT((x) => x + 1), 1000); return () => clearInterval(i); }, []);
}
const since = (iso: string) => {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export default function LiveCallsPage() {
  useClock();
  const { data, isLoading } = useQuery<{ data: { calls: LiveCall[]; transfers: Transfer[] } }>({ queryKey: [KEY], refetchInterval: 3000, staleTime: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const calls = data?.data.calls ?? [];
  const current = calls.find((c) => c.id === selected) ?? null;

  return (
    <div className="space-y-6" data-testid="live-calls-page">
      <CallsTabs active="live" />
      <PageHeader title="Live calls" description="Calls on the line now: listen, coach the AI, take over or transfer to your team." icon={Broadcast} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <DataCard title={`On the line (${calls.length})`} noPadding>
          {isLoading ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div> : !calls.length ? (
            <EmptyState icon={Broadcast} title="No calls right now" description="Calls appear here while they are ringing or connected." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="live-calls-table">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-3">Caller</th><th className="p-3">Campaign / agent</th><th className="p-3">Time</th><th className="p-3">State</th></tr></thead>
                <tbody className="divide-y">
                  {calls.map((c) => (
                    <tr key={c.id} onClick={() => setSelected(c.id)} className={`cursor-pointer hover:bg-muted/50 ${c.id === selected ? "bg-muted" : ""}`} data-testid={`live-call-${c.id}`}>
                      <td className="p-3"><div className="font-medium">{c.contactName || c.prospect}</div><div className="text-xs text-muted-foreground">{c.prospect} · {c.direction === "inbound" ? "inbound" : "outbound"}</div></td>
                      <td className="p-3"><div>{c.campaignName ?? "—"}</div><div className="text-xs text-muted-foreground">{c.agentName ?? "—"} · {ENGINE_LABEL[c.engine]}</div></td>
                      <td className="p-3 font-mono">{since(c.startedAt)}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant="outline">{c.status}</Badge>
                          {c.takenOver && <Badge>Taken over</Badge>}
                          {c.transfer && <Badge variant="secondary">{TRANSFER_LABEL[c.transfer.status] ?? c.transfer.status}</Badge>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
        {current ? <CallPanel key={current.id} call={current} /> : (
          <DataCard title="Call"><p className="text-sm text-muted-foreground">Choose a call to see its transcript, listen, coach the AI or transfer it.</p></DataCard>
        )}
      </div>
      <TransfersCard transfers={data?.data.transfers ?? []} />
      <SettingsCard />
    </div>
  );
}

function CallPanel({ call }: { call: LiveCall }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const base = `${KEY}/${call.table}/${call.id}`;
  const { data: tr } = useQuery<{ data: { live: boolean; parts: Line[] } }>({ queryKey: [`${base}/transcript`], refetchInterval: 4000, staleTime: 0 });
  const { data: targets } = useQuery<{ data: Target[] }>({ queryKey: [`${KEY}/targets`] });
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => { if (tr?.data) setLines(tr.data.parts); }, [tr?.data]);
  const [listening, setListening] = useState(false);
  const [takenBy, setTakenBy] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  const [whisperText, setWhisperText] = useState("");
  const [repId, setRepId] = useState("any");
  const ws = useRef<WebSocket | null>(null);
  const player = useRef<CallPlayer | null>(null);
  const mic = useRef<MicStream | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "nearest" }); }, [lines.length]);

  const stopAll = () => {
    mic.current?.stop(); mic.current = null;
    ws.current?.close(); ws.current = null;
    player.current?.close(); player.current = null;
    setListening(false); setMine(false); setTakenBy(null);
  };
  useEffect(() => stopAll, []);

  const listen = async () => {
    const token = AuthStorage.getToken();
    if (!token) return;
    const p = new CallPlayer();
    await p.resume();
    player.current = p;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const sock = new WebSocket(`${proto}://${window.location.host}/ws/live-calls?token=${encodeURIComponent(token)}`);
    ws.current = sock;
    sock.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "ready") sock.send(JSON.stringify({ type: "listen", table: call.table, id: call.id }));
      else if (m.type === "audio") player.current?.play(m.who, m.b64);
      else if (m.type === "clear") player.current?.clearAgent();
      else if (m.type === "transcript") setLines((l) => [...l, { role: m.role, text: m.text }]);
      else if (m.type === "takeover") setTakenBy(m.by);
      else if (m.type === "ended") { toast({ title: "The call has ended" }); stopAll(); }
      else if (m.type === "error") toast({ title: m.error, variant: "destructive" });
    };
    sock.onclose = () => { if (ws.current === sock) stopAll(); };
    setListening(true);
  };

  const takeover = async () => {
    if (!ws.current) return;
    try {
      const m = new MicStream();
      await m.start((b64) => ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify({ type: "mic", b64 })));
      mic.current = m;
      ws.current.send(JSON.stringify({ type: "takeover" }));
      setMine(true);
    } catch (e) {
      toast({ title: "Microphone not available", description: errText(e), variant: "destructive" });
    }
  };
  const release = () => {
    ws.current?.send(JSON.stringify({ type: "release" }));
    mic.current?.stop(); mic.current = null;
    setMine(false);
  };

  const act = useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: unknown }) => (await apiRequest("POST", `${base}/${path}`, body)).json(),
    onSuccess: (_r, v) => {
      queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: v.path === "whisper" ? "Sent to the AI" : v.path === "transfer" ? "Ringing the team…" : "Call ended" });
      if (v.path === "whisper") setWhisperText("");
    },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });

  const ours = call.engine !== "elevenlabs";
  return (
    <DataCard title={call.contactName || call.prospect} description={`${call.campaignName ?? "No campaign"} · ${call.agentName ?? ""}`}>
      <div className="space-y-3 text-sm" data-testid="call-panel">
        {!ours && <p className="rounded-md bg-muted p-2 text-xs">This call runs on ElevenLabs: it can be followed here, but listening, coaching and transfer happen in the agent itself.</p>}
        {ours && !call.listenable && <p className="rounded-md bg-muted p-2 text-xs">Connecting… listening is possible once the call's audio stream has started.</p>}
        <div className="flex flex-wrap gap-2">
          {!listening ? (
            <Button size="sm" onClick={listen} disabled={!call.listenable} data-testid="button-listen"><Ear className="mr-1 h-4 w-4" />Listen</Button>
          ) : (
            <Button size="sm" variant="outline" onClick={stopAll} data-testid="button-stop-listening">Stop listening</Button>
          )}
          {listening && !mine && <Button size="sm" variant="secondary" onClick={takeover} disabled={!!takenBy} data-testid="button-takeover"><Mic className="mr-1 h-4 w-4" />Take over</Button>}
          {mine && <Button size="sm" variant="secondary" onClick={release} data-testid="button-release"><MicOff className="mr-1 h-4 w-4" />Hand back to AI</Button>}
          <Button size="sm" variant="destructive" disabled={!ours || act.isPending} onClick={async () => { if (await confirm({ title: "End this call now?", description: "The caller is disconnected.", confirmLabel: "End call", destructive: true })) act.mutate({ path: "hangup" }); }} data-testid="button-hangup"><PhoneOff className="mr-1 h-4 w-4" />End</Button>
        </div>
        {takenBy && <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-xs" data-testid="takeover-banner">{mine ? "You have the call: the caller hears you, the AI is silent." : `${takenBy} has taken over this call.`}</div>}

        <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2" data-testid="live-transcript">
          {!lines.length ? <p className="text-xs text-muted-foreground">No words yet.</p> : lines.map((l, i) => (
            <p key={i}><span className={`font-medium ${l.role === "user" ? "text-sky-600 dark:text-sky-400" : "text-violet-600 dark:text-violet-400"}`}>{l.role === "user" ? "Caller" : "AI"}:</span> {l.text}</p>
          ))}
          <div ref={bottom} />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Whisper to the AI (the caller doesn't hear it)</Label>
          <div className="flex gap-2">
            <Input value={whisperText} onChange={(e) => setWhisperText(e.target.value)} maxLength={500} placeholder="Offer the 2-bed, it fits their budget" disabled={!ours} data-testid="input-whisper"
              onKeyDown={(e) => { if (e.key === "Enter" && whisperText.trim()) act.mutate({ path: "whisper", body: { text: whisperText } }); }} />
            <Button size="sm" variant="outline" disabled={!ours || !whisperText.trim() || act.isPending} onClick={() => act.mutate({ path: "whisper", body: { text: whisperText } })} data-testid="button-whisper" aria-label="Send"><Send className="h-4 w-4" /></Button>
          </div>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Warm transfer: they hear a summary and press 1</Label>
          <div className="flex gap-2">
            <Select value={repId} onValueChange={setRepId}>
              <SelectTrigger data-testid="select-transfer-target"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Whoever is available</SelectItem>
                {(targets?.data ?? []).filter((t) => t.phone).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}{t.available ? "" : " (off shift)"}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" disabled={!ours || act.isPending || call.transfer?.status === "ringing"} onClick={() => act.mutate({ path: "transfer", body: { repId: repId === "any" ? null : repId } })} data-testid="button-transfer">
              <PhoneForwarded className="mr-1 h-4 w-4" />Transfer
            </Button>
          </div>
        </div>
      </div>
    </DataCard>
  );
}

function TransfersCard({ transfers }: { transfers: Transfer[] }) {
  if (!transfers.length) return null;
  return (
    <DataCard icon={PhoneForwarded} title="Latest transfers" noPadding>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="transfers-table">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-3">When</th><th className="p-3">Caller</th><th className="p-3">Summary</th><th className="p-3">Team</th><th className="p-3">Result</th></tr></thead>
          <tbody className="divide-y">
            {transfers.map((t) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap p-3">{new Date(t.createdAt).toLocaleString()}</td>
                <td className="p-3">{t.prospectName || t.prospectPhone}</td>
                <td className="max-w-md p-3 text-xs">{t.summary}</td>
                <td className="p-3 text-xs">{t.rung.map((r) => `${r.name} (${r.state.replace("_", " ")})`).join(", ") || "—"}</td>
                <td className="p-3"><Badge variant={t.status === "connected" ? "default" : "outline"}>{t.status === "connected" ? `Taken by ${t.acceptedBy}` : TRANSFER_LABEL[t.status] ?? t.status}</Badge>{t.detail && <div className="mt-1 text-xs text-muted-foreground">{t.detail}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </DataCard>
  );
}

function SettingsCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: LiveCallSettings }>({ queryKey: [`${KEY}/settings`] });
  const [s, setS] = useState<LiveCallSettings | null>(null);
  useEffect(() => { if (data?.data && !s) setS(data.data); }, [data?.data, s]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${KEY}/settings`, s)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${KEY}/settings`] }); toast({ title: "Warm transfer settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!s) return null;
  const w = s.warmTransfer;
  const set = (patch: Partial<typeof w>) => setS({ warmTransfer: { ...w, ...patch } });
  return (
    <DataCard icon={PhoneForwarded} title="Warm transfer" description="When the AI transfers a call, ring the team instead of one fixed number. Team members (Lead intake → Lead routing) need a phone number in their alert settings.">
      <div className="space-y-3 text-sm" data-testid="warm-transfer-settings">
        <label className="flex items-center gap-2"><Switch checked={w.enabled} onCheckedChange={(v) => set({ enabled: v })} data-testid="switch-warm-transfer" />Transfers go to an available team member, who hears a summary first</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1"><Label>Ring for (seconds)</Label><Input type="number" min={10} max={60} value={w.ringSeconds} onChange={(e) => set({ ringSeconds: Number(e.target.value) })} data-testid="input-ring-seconds" /></div>
          <div className="space-y-1"><Label>Team members rung at once</Label><Input type="number" min={1} max={5} value={w.maxReps} onChange={(e) => set({ maxReps: Number(e.target.value) })} /></div>
          <div className="space-y-1"><Label>If nobody answers, call back after (minutes)</Label><Input type="number" min={10} value={w.callbackAfterMinutes} onChange={(e) => set({ callbackAfterMinutes: Number(e.target.value) })} /></div>
        </div>
        <p className="text-xs text-muted-foreground">The agent needs Transfer switched on (any number; it is used when warm transfer is off). If nobody presses 1 in time, the AI tells the caller and a callback is booked. Works with Plivo and Twilio + OpenAI agents.</p>
        <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-warm-transfer">Save</Button>
      </div>
    </DataCard>
  );
}
