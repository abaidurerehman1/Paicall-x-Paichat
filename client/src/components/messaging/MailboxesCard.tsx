/**
 * INB-12: Settings → Messaging → Mailboxes — connect Gmail, Microsoft 365 or any IMAP mailbox; per mailbox, how
 * email is answered (off / AI drafts for one-click send / AI replies), which chatbot writes, the signature, and
 * whether senders become leads.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { refreshAiTeams } from "./AiTeamCard";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { REPLY_MODES, REPLY_MODE_LABEL, type ReplyMode } from "@shared/mail";

type Mailbox = {
  id: string; address: string; provider: "gmail" | "microsoft_mail" | "imap_mail"; status: string; replyMode: ReplyMode; chatbotId: string | null;
  signature: string | null; createLeads: boolean; lastCheckedAt: string | null; connectionError: string | null;
};
const PROVIDER_LABEL: Record<Mailbox["provider"], string> = { gmail: "Gmail", microsoft_mail: "Outlook / Microsoft 365", imap_mail: "IMAP" };
const KEY = "/api/mailboxes";

function MailboxRow({ m, bots }: { m: Mailbox; bots: Array<{ id: string; name: string }> }) {
  const { toast } = useToast();
  const [d, setD] = useState(m);
  useEffect(() => setD(m), [m]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `${KEY}/${m.id}`, { replyMode: d.replyMode, chatbotId: d.chatbotId, signature: d.signature ?? "", createLeads: d.createLeads })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [KEY] }); refreshAiTeams(); toast({ title: "Mailbox saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="space-y-3 rounded-md border p-3 text-sm" data-testid={`mailbox-${m.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{m.address}</span>
        <Badge variant="outline">{PROVIDER_LABEL[m.provider]}</Badge>
        {m.status === "error" && <Badge variant="destructive">Reconnect in Integrations</Badge>}
        <span className="ml-auto text-xs text-muted-foreground">{m.lastCheckedAt ? `checked ${new Date(m.lastCheckedAt).toLocaleTimeString()}` : "first check within a minute"}</span>
      </div>
      {m.connectionError && <p className="text-xs text-destructive">{m.connectionError}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Select value={d.replyMode} onValueChange={(v) => setD({ ...d, replyMode: v as ReplyMode })}>
          <SelectTrigger data-testid="select-mailbox-mode"><SelectValue /></SelectTrigger>
          <SelectContent>{REPLY_MODES.map((r) => <SelectItem key={r} value={r}>{REPLY_MODE_LABEL[r]}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={d.chatbotId ?? undefined} onValueChange={(v) => setD({ ...d, chatbotId: v })}>
          <SelectTrigger data-testid="select-mailbox-bot"><SelectValue placeholder="Chatbot that writes the replies" /></SelectTrigger>
          <SelectContent>{bots.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <Textarea rows={2} placeholder={"Signature, e.g.\nSara · Palm Homes · +971 4 000 0000"} value={d.signature ?? ""} onChange={(e) => setD({ ...d, signature: e.target.value })} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2"><Switch checked={d.createLeads} onCheckedChange={(v) => setD({ ...d, createLeads: v })} />New senders become CRM leads</label>
        <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || (d.replyMode !== "off" && !d.chatbotId)} data-testid="button-mailbox-save">Save</Button>
      </div>
    </div>
  );
}

export function MailboxesCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Mailbox[] }>({ queryKey: [KEY], staleTime: 0 });
  const { data: botsRaw } = useQuery<any>({ queryKey: ["/api/chat-platform/chatbots"] });
  const bots: Array<{ id: string; name: string }> = (Array.isArray(botsRaw) ? botsRaw : botsRaw?.data ?? []).map((b: any) => ({ id: String(b.id), name: String(b.name) }));
  const connect = useMutation({
    mutationFn: async (provider: string) => (await apiRequest("POST", `/api/integrations/${provider}/connect`)).json(),
    onSuccess: (r: { data: { authorizeUrl: string } }) => { window.location.href = r.data.authorizeUrl; },
    onError: (e) => toast({ title: "Cannot connect", description: errText(e), variant: "destructive" }),
  });
  return (
    <DataCard icon={Mail} title="Mailboxes" description="Emails to a connected mailbox become conversations (with attachments) and leads within a minute; the AI answers in the same thread, or drafts the answer for one-click sending.">
      <div className="space-y-3" data-testid="mailboxes">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => connect.mutate("gmail")} disabled={connect.isPending} data-testid="button-connect-gmail">Connect Gmail</Button>
          <Button size="sm" variant="outline" onClick={() => connect.mutate("microsoft_mail")} disabled={connect.isPending} data-testid="button-connect-outlook">Connect Outlook</Button>
          <Button size="sm" variant="outline" asChild><Link href="/app/integrations">Other mailbox (IMAP)…</Link></Button>
        </div>
        {data?.data.map((m) => <MailboxRow key={m.id} m={m} bots={bots} />)}
        {data && !data.data.length && <p className="text-sm text-muted-foreground">No mailbox connected yet. After connecting, the mailbox appears here within a minute.</p>}
      </div>
    </DataCard>
  );
}
