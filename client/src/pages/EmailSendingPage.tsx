/**
 * CMP-01: Email sending. Set up the workspace's own sending domain (SPF, DKIM, DMARC, tracking
 * domain) with live DNS checks, see the warm-up plan, send a test, and follow recent sends.
 * Marketing email goes out on this separate stream; system email (logins, invoices) doesn't.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, Loader2, Mail, RefreshCw, Send, Trash2, XCircle, Clock, AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmailSetupTabs } from "@/components/EmailSetupTabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { useConfirm } from "@/components/ui/confirm";

type DnsRecord = { purpose: string; type: string; name: string; value: string; priority?: number; required: boolean; status: "pending" | "ok" | "missing" | "mismatch"; found?: string[] };
type Domain = {
  id: string; domain: string; status: "pending" | "verified" | "failed"; records: DnsRecord[]; trackingSubdomain: string | null;
  /** Reused from the platform's email account (e.g. the system-email domain). */
  sharedWithPlatform: boolean;
  fromName: string | null; fromLocalPart: string; fromAddress: string; maxPerMinute: number; lastCheckedAt: string | null; verifiedAt: string | null;
  warmup: { day: number; dailyCap: number | null; finished: boolean }; sentToday: number;
};
type Overview = { providerConfigured: boolean; domains: Domain[] };
type Message = { id: string; from: string; to: string; subject: string; category: string; status: string; error: string | null; createdAt: string };

const KEY = "/api/email-sending";
const PURPOSE: Record<string, string> = { spf: "SPF", dkim: "DKIM", mx: "Return path (MX)", dmarc: "DMARC", tracking: "Tracking domain", other: "Other" };
const STATUS_BADGE: Record<string, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  ok: { label: "Found", variant: "secondary" }, pending: { label: "Not checked", variant: "outline" },
  missing: { label: "Missing", variant: "destructive" }, mismatch: { label: "Different value", variant: "destructive" },
};
const MSG_STATUS: Record<string, "secondary" | "outline" | "destructive"> = {
  sent: "outline", delivered: "secondary", bounced: "destructive", complained: "destructive", failed: "destructive", blocked: "outline", soft_bounced: "outline", delayed: "outline",
};

function CopyButton({ value }: { value: string }) {
  const { toast } = useToast();
  return (
    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Copy" onClick={() => { navigator.clipboard?.writeText(value); toast({ title: "Copied" }); }}>
      <Copy className="h-3.5 w-3.5" />
    </Button>
  );
}

function DomainCard({ d }: { d: Domain }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [testTo, setTestTo] = useState("");
  const [perMinute, setPerMinute] = useState(String(d.maxPerMinute));
  // Who campaign emails come from, e.g. "Atlas AI" <hello@domain>: any name works once the domain is verified.
  const [fromName, setFromName] = useState(d.fromName ?? "");
  const [fromLocalPart, setFromLocalPart] = useState(d.fromLocalPart);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(KEY) });
  const check = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${KEY}/domains/${d.id}/check`)).json(),
    onSuccess: (res) => { refresh(); toast({ title: res.data.status === "verified" ? "Domain verified" : "Checked: some records are not there yet" }); },
    onError: (e) => toast({ title: "Check failed", description: errText(e), variant: "destructive" }),
  });
  const test = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${KEY}/domains/${d.id}/test`, { to: testTo })).json(),
    onSuccess: () => { refresh(); toast({ title: `Test sent to ${testTo}` }); },
    onError: (e) => toast({ title: "Test not sent", description: errText(e), variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `${KEY}/domains/${d.id}`, {
      maxPerMinute: Number(perMinute), fromName: fromName.trim() || null, fromLocalPart: fromLocalPart.trim(),
    })).json(),
    onSuccess: () => { refresh(); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `${KEY}/domains/${d.id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Domain removed" }); },
  });

  const verified = d.status === "verified";
  return (
    <Card className="p-4 space-y-4" data-testid={`card-domain-${d.domain}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold text-lg">{d.domain}</h2>
            {verified
              ? <Badge variant="secondary" className="gap-1" data-testid="text-domain-status"><CheckCircle2 className="h-3 w-3" />Verified</Badge>
              : d.status === "failed"
                ? <Badge variant="destructive" className="gap-1" data-testid="text-domain-status"><XCircle className="h-3 w-3" />Failed</Badge>
                : <Badge variant="outline" className="gap-1" data-testid="text-domain-status"><Clock className="h-3 w-3" />Waiting for DNS</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">Sends as {d.fromName ? `${d.fromName} <${d.fromAddress}>` : d.fromAddress}{d.lastCheckedAt ? ` · checked ${new Date(d.lastCheckedAt).toLocaleString()}` : ""}</p>
          {d.sharedWithPlatform && (
            <p className="text-xs text-muted-foreground" data-testid="text-domain-shared">
              Shared with the platform's email account (already verified there); also used for system emails.
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => check.mutate()} disabled={check.isPending} data-testid="button-check-domain">
            {check.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}Check DNS
          </Button>
          <Button variant="ghost" size="icon" aria-label="Remove domain" onClick={async () => (await confirm({ title: `Remove ${d.domain}?`, description: d.sharedWithPlatform ? "Campaigns can no longer be sent from it. It stays in the platform's email account, so system emails keep working." : "Emails can no longer be sent from it.", confirmLabel: "Remove", destructive: true })) && remove.mutate()}><Trash2 className="h-4 w-4" /></Button>
        </div>
      </div>

      {!verified && (
        <Alert><AlertDescription>Add these records at your DNS host (where you bought the domain), then press <b>Check DNS</b>. Changes can take up to a few hours to show.</AlertDescription></Alert>
      )}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Purpose</TableHead><TableHead>Type</TableHead><TableHead>Name</TableHead><TableHead>Value</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {d.records.map((r, i) => (
              <TableRow key={i} data-testid={`row-dns-${r.purpose}`}>
                <TableCell className="text-sm whitespace-nowrap">{PURPOSE[r.purpose] ?? r.purpose}{!r.required && <span className="text-muted-foreground"> (optional)</span>}</TableCell>
                <TableCell className="text-sm">{r.type}{r.priority != null ? ` ${r.priority}` : ""}</TableCell>
                <TableCell className="font-mono text-xs"><div className="flex items-center gap-1 break-all">{r.name}<CopyButton value={r.name} /></div></TableCell>
                <TableCell className="font-mono text-xs max-w-[360px]"><div className="flex items-center gap-1 break-all">{r.value}<CopyButton value={r.value} /></div></TableCell>
                <TableCell>
                  <Badge variant={STATUS_BADGE[r.status]?.variant ?? "outline"}>{STATUS_BADGE[r.status]?.label ?? r.status}</Badge>
                  {r.status === "mismatch" && r.found?.length ? <div className="text-xs text-muted-foreground mt-1 break-all max-w-[200px]">Found: {r.found[0]}</div> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {verified && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-md border p-3 space-y-2 text-sm" data-testid="panel-warmup">
            <div className="font-medium">Warm-up</div>
            {d.warmup.finished ? (
              <p className="text-muted-foreground">Warm-up finished. Sent today: {d.sentToday.toLocaleString()}.</p>
            ) : (
              <p className="text-muted-foreground">Day {d.warmup.day} of 14: up to <b className="text-foreground">{d.warmup.dailyCap?.toLocaleString()}</b> emails today ({d.sentToday.toLocaleString()} sent). The cap rises every day so mailbox providers learn to trust the domain.</p>
            )}
            <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
              <li>Start with your most engaged contacts; avoid old or bought lists.</li>
              <li>Keep bounces under 2% and spam complaints under 0.1%.</li>
              <li>Send steadily rather than in large bursts.</li>
            </ul>
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="space-y-1"><Label htmlFor={`fn-${d.id}`}>Sender name</Label><Input id={`fn-${d.id}`} className="w-40" maxLength={100} placeholder="e.g. Atlas AI" value={fromName} onChange={(e) => setFromName(e.target.value)} data-testid="input-from-name" /></div>
              <div className="space-y-1"><Label htmlFor={`fa-${d.id}`}>Sender address</Label>
                <div className="flex items-center gap-1"><Input id={`fa-${d.id}`} className="w-28" placeholder="hello" value={fromLocalPart} onChange={(e) => setFromLocalPart(e.target.value)} data-testid="input-from-local-part" /><span className="text-sm text-muted-foreground">@{d.domain}</span></div>
              </div>
              <div className="space-y-1"><Label htmlFor={`pm-${d.id}`}>Most emails per minute</Label><Input id={`pm-${d.id}`} type="number" min={1} max={600} className="w-28" value={perMinute} onChange={(e) => setPerMinute(e.target.value)} data-testid="input-per-minute" /></div>
              <Button variant="outline" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>
            </div>
          </div>
          <div className="rounded-md border p-3 space-y-2 text-sm">
            <div className="font-medium">Send a test</div>
            <p className="text-muted-foreground">Includes the unsubscribe link and one-click unsubscribe headers every marketing email gets.</p>
            <div className="flex gap-2">
              <Input placeholder="you@company.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} data-testid="input-test-to" />
              <Button onClick={() => test.mutate()} disabled={!testTo.trim() || test.isPending} data-testid="button-send-test">
                {test.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}Send
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

function AddDomain() {
  const { toast } = useToast();
  const [domain, setDomain] = useState("");
  const [fromName, setFromName] = useState("");
  const [fromLocalPart, setFromLocalPart] = useState("hello");
  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${KEY}/domains`, { domain, fromName: fromName || null, fromLocalPart })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [KEY] }); setDomain(""); toast({ title: "Domain added", description: "Now add the DNS records shown." }); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="p-4 space-y-3">
      <div>
        <h2 className="font-semibold">Add a sending domain</h2>
        <p className="text-sm text-muted-foreground">Use a subdomain of your website such as <span className="font-mono">mail.yourcompany.com</span>, so marketing email can't affect your everyday mailbox.</p>
      </div>
      <form className="grid lg:grid-cols-[1fr,180px,160px,auto] gap-2 items-end" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="space-y-1"><Label htmlFor="sd-domain">Domain</Label><Input id="sd-domain" placeholder="mail.yourcompany.com" value={domain} onChange={(e) => setDomain(e.target.value)} data-testid="input-sending-domain" /></div>
        <div className="space-y-1"><Label htmlFor="sd-name">Sender name</Label><Input id="sd-name" placeholder="Your company" value={fromName} onChange={(e) => setFromName(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="sd-local">Sender address</Label><Input id="sd-local" value={fromLocalPart} onChange={(e) => setFromLocalPart(e.target.value)} /></div>
        <Button type="submit" disabled={!domain.trim() || add.isPending} data-testid="button-add-domain">{add.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Add</Button>
      </form>
    </Card>
  );
}

function RecentSends() {
  const { data } = useQuery<{ data: Message[] }>({ queryKey: [`${KEY}/messages`], staleTime: 0, refetchInterval: 30_000 });
  const rows = data?.data ?? [];
  if (!rows.length) return null;
  return (
    <Card className="p-4 space-y-3">
      <h2 className="font-semibold">Recent sends</h2>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>When</TableHead><TableHead>To</TableHead><TableHead>Subject</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.id} data-testid={`row-send-${m.id}`}>
                <TableCell className="text-sm whitespace-nowrap">{new Date(m.createdAt).toLocaleString()}</TableCell>
                <TableCell className="text-sm">{m.to}</TableCell>
                <TableCell className="text-sm">{m.subject}</TableCell>
                <TableCell><Badge variant={MSG_STATUS[m.status] ?? "outline"}>{m.status}</Badge>{m.error && <div className="text-xs text-muted-foreground mt-1 max-w-[260px]">{m.error}</div>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}

export default function EmailSendingPage() {
  const { data, isLoading } = useQuery<{ data: Overview }>({ queryKey: [KEY], staleTime: 0 });
  const o = data?.data;
  return (
    <div className="space-y-6">
      <EmailSetupTabs active="sending" />
      <PageHeader title="Email setup" description="Send marketing email from your own domain, kept apart from system email." icon={Mail} />
      {isLoading ? <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div> : (
        <>
          {o && !o.providerConfigured && (
            <Alert variant="destructive"><AlertTriangle className="h-4 w-4" /><AlertDescription>Bulk email isn't set up on this platform yet. Ask your platform admin to add the email provider key (BULK_EMAIL_API_KEY).</AlertDescription></Alert>
          )}
          {(o?.domains ?? []).map((d) => <DomainCard key={d.id} d={d} />)}
          {o && o.domains.length === 0 && <EmptyState icon={Mail} title="No sending domain yet" description="Add your domain below. Until then, automation emails go out from the platform's address." />}
          <AddDomain />
          <RecentSends />
        </>
      )}
    </div>
  );
}
