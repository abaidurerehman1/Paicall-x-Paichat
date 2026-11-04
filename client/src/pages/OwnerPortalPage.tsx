/**
 * HHO-17: /o/:token — the property owner's own portal (no login; the private link is the key).
 * Read-only: their properties, bookings, repairs with costs, monthly statements (with the PDF and
 * the invoices behind each expense) — plus repairs waiting for their approval, which they can
 * approve or reject here, and the approval settings that ask them.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { Download, FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatementSummary, lastMonth, type Statement } from "@/components/holiday-homes/OwnerTools";

type Overview = {
  business: string; owner: { name: string };
  properties: Array<{ id: string; name: string; city: string | null; status: string }>;
  bookings: Array<{ id: string; property_id: string; guest: string; channel: string; status: string; check_in: string; check_out: string; amount: number | null; currency: string | null }>;
  tickets: Array<{ id: string; number: number; property_id: string; title: string; status: string; urgency: string; supplier_name: string | null; cost: number | null; currency: string | null; created_at: string }>;
  approvalRules: Array<{ property: string; category: string | null; autoApproveBelow: number | null }>;
  approvals: Array<{ id: string; title: string; reason: string | null; amount: number | null; currency: string | null; options: Array<{ id: string; label: string }>; expiresAt: string }>;
};

async function call(path: string, init?: RequestInit) {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Something went wrong");
  return body.data;
}
const money = (n: number | null, c: string | null) => (n == null ? "—" : `${c ?? ""} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const TICKET: Record<string, string> = { reported: "Reported", triaged: "Being handled", quoting: "Getting quotes", awaiting_approval: "Awaiting approval", scheduled: "Scheduled", in_progress: "In progress", resolved: "Fixed", verified: "Fixed", closed: "Closed", cancelled: "Cancelled" };

export default function OwnerPortalPage() {
  const [, params] = useRoute("/o/:token");
  const base = `/api/public/owner-portal/${params?.token ?? ""}`;
  const [view, setView] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(lastMonth());
  const [statement, setStatement] = useState<Statement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});

  useEffect(() => { call(base).then(setView, (e) => setError(e.message)); }, [base]);
  useEffect(() => {
    if (!view || !/^\d{4}-\d{2}$/.test(month)) return;
    setStatement(null);
    call(`${base}/statements/${month}`).then(setStatement, (e) => setNotice(e.message));
  }, [base, month, Boolean(view)]);

  const decide = async (id: string, decision: "approve" | "reject", options: Array<{ id: string }>) => {
    setNotice(null);
    try {
      setView(await call(`${base}/approvals/${id}`, { method: "POST", body: JSON.stringify({ decision, optionId: decision === "approve" && options.length ? choice[id] ?? options[0].id : null }) }));
      setNotice(decision === "approve" ? "Approved — thank you. The repair is being booked." : "Rejected. Your property manager has been told.");
    } catch (e: any) {
      setNotice(e.message);
    }
  };

  if (error) return <div className="mx-auto max-w-md p-6 text-center text-sm text-muted-foreground" data-testid="portal-error">{error}</div>;
  if (!view) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const propName = (id: string) => view.properties.find((p) => p.id === id)?.name ?? "";

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4" data-testid="owner-portal">
      <div>
        <div className="text-sm text-muted-foreground">{view.business}</div>
        <h1 className="text-2xl font-semibold">Hello {view.owner.name.split(" ")[0]}</h1>
        <p className="text-sm text-muted-foreground">Your properties: {view.properties.map((p) => p.name).join(", ") || "none"}</p>
      </div>
      {notice && <div className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="portal-notice">{notice}</div>}

      {view.approvals.length > 0 && (
        <Card className="p-4 space-y-3 border-primary/40" data-testid="portal-approvals">
          <h2 className="font-semibold">Waiting for your approval</h2>
          {view.approvals.map((a) => (
            <div key={a.id} className="rounded-md border p-3 space-y-2">
              <div className="flex justify-between gap-2"><span className="font-medium">{a.title}</span><span className="whitespace-nowrap">{money(a.amount, a.currency)}</span></div>
              {a.reason && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{a.reason}</p>}
              <div className="flex flex-wrap gap-2">
                {a.options.length > 1 && (
                  <Select value={choice[a.id] ?? a.options[0].id} onValueChange={(v) => setChoice({ ...choice, [a.id]: v })}>
                    <SelectTrigger className="h-9 w-[220px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{a.options.map((o, i) => <SelectItem key={o.id} value={o.id}>{o.label}{i === 0 ? " (recommended)" : ""}</SelectItem>)}</SelectContent>
                  </Select>
                )}
                <Button size="sm" onClick={() => decide(a.id, "approve", a.options)} data-testid={`button-portal-approve-${a.id}`}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => decide(a.id, "reject", a.options)}>Reject</Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <Card className="p-4 space-y-3" data-testid="portal-statement">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="font-semibold">Monthly statement</h2>
          <div className="flex items-end gap-2">
            <div className="space-y-1"><Label htmlFor="m">Month</Label><Input id="m" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-40" data-testid="input-portal-month" /></div>
            <Button variant="outline" asChild><a href={`${base}/statements/${month}/pdf`} target="_blank" rel="noreferrer" data-testid="link-portal-pdf"><Download className="h-4 w-4 mr-2" />PDF</a></Button>
          </div>
        </div>
        {!statement ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : (
          <>
            <StatementSummary s={statement} />
            {statement.sections.flatMap((s) => s.expenses.map((x) => ({ ...x, currency: s.currency }))).length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Expenses</p>
                <ul className="text-sm space-y-1" data-testid="portal-expenses">
                  {statement.sections.flatMap((s) => s.expenses.map((x) => (
                    <li key={x.recordId} className="flex flex-wrap justify-between gap-2">
                      <span>{x.date} · {x.propertyName} — {x.description}{x.supplierName ? ` (${x.supplierName})` : ""}
                        {x.files.map((f) => <a key={f.id} href={`${base}/files/${f.recordId}/${f.id}`} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center text-xs underline"><FileText className="h-3 w-3 mr-0.5" />{f.name}</a>)}
                      </span>
                      <span className="whitespace-nowrap">{money(x.amount, s.currency)}</span>
                    </li>
                  )))}
                </ul>
              </div>
            )}
          </>
        )}
      </Card>

      <Card className="p-4 space-y-2">
        <h2 className="font-semibold">Bookings</h2>
        {!view.bookings.length ? <p className="text-sm text-muted-foreground">No recent or upcoming bookings.</p> : (
          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full min-w-[480px] text-sm" data-testid="portal-bookings">
              <tbody>
                {view.bookings.map((b) => (
                  <tr key={b.id} className="border-b last:border-0">
                    <td className="py-1.5 pr-2">{propName(b.property_id)}</td><td className="py-1.5 pr-2">{b.guest}</td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{b.check_in} → {b.check_out}</td>
                    <td className="py-1.5 pr-2">{b.status === "cancelled" ? <Badge variant="outline">Cancelled</Badge> : b.channel}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">{money(b.amount, b.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-4 space-y-2">
        <h2 className="font-semibold">Repairs</h2>
        {!view.tickets.length ? <p className="text-sm text-muted-foreground">No repairs in the last 90 days.</p> : (
          <ul className="text-sm divide-y" data-testid="portal-tickets">
            {view.tickets.map((t) => (
              <li key={t.id} className="py-1.5 flex flex-wrap justify-between gap-2">
                <span>#{t.number} {t.title} <span className="text-muted-foreground">· {propName(t.property_id)}{t.supplier_name ? ` · ${t.supplier_name}` : ""}</span></span>
                <span className="flex items-center gap-2"><Badge variant="secondary">{TICKET[t.status] ?? t.status}</Badge>{t.cost != null && <span>{money(t.cost, t.currency)}</span>}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {view.approvalRules.length > 0 && (
        <Card className="p-4 space-y-1" data-testid="portal-rules">
          <h2 className="font-semibold">Your approval settings</h2>
          {view.approvalRules.map((r, i) => (
            <p key={i} className="text-sm">{r.property}{r.category ? ` · ${r.category}` : ""}: {r.autoApproveBelow != null ? `repairs under ${r.autoApproveBelow} go ahead without asking; above that you are asked` : "you are asked before every repair"}.</p>
          ))}
          <p className="text-xs text-muted-foreground">To change them, ask your property manager.</p>
        </Card>
      )}
    </div>
  );
}
