/**
 * CHT-05: right pane — who this is: contact, CRM lead, bookings, open tasks, other conversations,
 * and the full cross-channel history (PLT-05 timeline: calls, chats, WhatsApp, email, CRM, forms…).
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CalendarCheck, CheckSquare, ExternalLink, Loader2, Mail, Phone, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CHANNELS, STATUS_LABEL, timeAgo } from "./shared";

type Panel = {
  contact: { id: string; name: string; company: string | null; phone: string | null; email: string | null; tags: string[] } | null;
  lead: { id: string; stage: string | null; source: string | null; score: number | null; summary: string | null; nextAction: string | null } | null;
  bookings: Array<{ id: string; date: string; time: string; service: string | null; status: string | null }>;
  tasks: Array<{ id: string; number: number; title: string; status: string; dueAt: string | null }>;
  conversations: Array<{ id: string; channel: string; status: string; lastMessageAt: string; preview: string | null }>;
};
type TimelineEvent = { id: string; at: string; channel: string; title: string; detail?: string | null; status?: string | null };

/** "2026-08-31" → "31 Aug 2026" in the viewer's language; the day as booked, never shifted by time zones. */
export function bookingDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h4>{children}</div>;
}

export function ContactPanel({ conversationId, onOpen, onClose }: { conversationId: string; onOpen: (id: string) => void; onClose?: () => void }) {
  const { data, isLoading } = useQuery<{ data: Panel }>({ queryKey: [`/api/conversations/${conversationId}/panel`] });
  const p = data?.data;
  const contactId = p?.contact?.id;
  const { data: tl } = useQuery<{ data: TimelineEvent[] }>({ queryKey: [`/api/global-contacts/${contactId}/timeline?limit=50`], enabled: Boolean(contactId) });

  if (isLoading) return <Loader2 className="m-4 h-5 w-5 animate-spin text-muted-foreground" />;
  return (
    <div className="h-full space-y-5 overflow-y-auto p-4" data-testid="contact-panel">
      {onClose && <div className="flex justify-end xl:hidden"><Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button></div>}
      {!p?.contact ? (
        <p className="text-sm text-muted-foreground">This conversation is not linked to a contact yet (for example a website visitor who has not left details).</p>
      ) : (
        <>
          <div>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-lg font-semibold">{p.contact.name}</h3>
              <Link href={`/app/contacts/${p.contact.id}`} className="text-muted-foreground hover:text-foreground" aria-label="Open contact"><ExternalLink className="h-4 w-4" /></Link>
            </div>
            {p.contact.company && <p className="text-sm text-muted-foreground">{p.contact.company}</p>}
            <div className="mt-2 space-y-1 text-sm">
              {p.contact.phone && <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-muted-foreground" />{p.contact.phone}</div>}
              {p.contact.email && <div className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 text-muted-foreground" />{p.contact.email}</div>}
            </div>
            {p.contact.tags.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{p.contact.tags.map((t) => <Badge key={t} variant="outline">{t}</Badge>)}</div>}
          </div>

          {p.lead && (
            <Section title="CRM lead">
              <div className="flex flex-wrap gap-2 text-sm"><Badge>{p.lead.stage ?? "new"}</Badge>{p.lead.source && <span className="text-muted-foreground">from {p.lead.source}</span>}{p.lead.score != null && <span className="text-muted-foreground">score {p.lead.score}</span>}</div>
              {p.lead.summary && <p className="text-sm text-muted-foreground">{p.lead.summary}</p>}
              {p.lead.nextAction && <p className="text-sm"><span className="text-muted-foreground">Next: </span>{p.lead.nextAction}</p>}
            </Section>
          )}

          <Section title="Bookings">
            {p.bookings.length ? p.bookings.map((b) => (
              <div key={b.id} className="flex items-center gap-2 text-sm"><CalendarCheck className="h-3.5 w-3.5 text-muted-foreground" />{bookingDay(b.date)}, {b.time}{b.service ? ` · ${b.service}` : ""}{b.status && <Badge variant="outline" className="ml-auto">{b.status}</Badge>}</div>
            )) : <p className="text-sm text-muted-foreground">None</p>}
          </Section>

          <Section title="Open tasks">
            {p.tasks.length ? p.tasks.map((t) => (
              <Link key={t.id} href={`/app/tasks/${t.id}`} className="flex items-center gap-2 rounded px-1 text-sm hover:bg-muted"><CheckSquare className="h-3.5 w-3.5 text-muted-foreground" /><span className="flex-1">#{t.number} {t.title}</span>{t.dueAt && <span className="text-xs text-muted-foreground">due {new Date(t.dueAt).toLocaleDateString()}</span>}</Link>
            )) : <p className="text-sm text-muted-foreground">None</p>}
          </Section>

          <Section title="Conversations">
            {p.conversations.map((c) => {
              const Icon = CHANNELS[c.channel]?.icon;
              return (
                <button key={c.id} onClick={() => onOpen(c.id)} className={`flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm hover:bg-muted ${c.id === conversationId ? "bg-muted" : ""}`}>
                  {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 truncate">{c.preview ?? CHANNELS[c.channel]?.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{STATUS_LABEL[c.status] ?? c.status} · {timeAgo(c.lastMessageAt)}</span>
                </button>
              );
            })}
          </Section>

          <Section title="History (all channels)">
            <ol className="space-y-2 border-l border-border pl-3" data-testid="contact-history">
              {(tl?.data ?? []).map((e) => (
                <li key={e.id} className="text-sm">
                  <div className="flex justify-between gap-2"><span className="font-medium">{e.title}</span><span className="shrink-0 text-xs text-muted-foreground">{timeAgo(e.at)}</span></div>
                  {e.detail && <p className="line-clamp-2 text-xs text-muted-foreground">{e.detail}</p>}
                </li>
              ))}
              {tl && !tl.data.length && <li className="text-sm text-muted-foreground">No activity yet</li>}
            </ol>
          </Section>
        </>
      )}
    </div>
  );
}
