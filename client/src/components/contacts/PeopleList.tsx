/**
 * Contacts → People (PLT-05): one row per person across every campaign and channel.
 * Rows open the contact page (/app/contacts/:id) with the full timeline.
 */
import { Checkbox } from "@/components/ui/checkbox";
import { BulkActions, ListsToolbar } from "@/components/contacts/ContactLists";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Loader2, Mail, Phone, Search, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/layout/EmptyState";

export type PersonListItem = {
  id: string;
  displayName: string;
  company: string | null;
  tags: string[];
  lastActivityAt: string | null;
  campaignCount: number;
  identities: { id: string; type: string; value: string; isPrimary: boolean }[];
};

const PAGE = 50;

export function formatWhen(v: string | null | undefined) {
  if (!v) return "—";
  const d = new Date(v);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString();
}

export function PeopleList() {
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  // CAL-04: which list / segment is shown, and the people selected for a bulk action.
  const [listId, setListId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const q = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (search.trim()) q.set("search", search.trim());
  if (listId) q.set("listId", listId);
  const { data, isLoading } = useQuery<{ data: PersonListItem[]; total: number }>({
    queryKey: [`/api/global-contacts?${q.toString()}`],
  });
  const people = data?.data ?? [];
  const total = data?.total ?? 0;

  return (
    <Card className="space-y-3 p-4" data-testid="people-list">
      <ListsToolbar listId={listId} onList={(id) => { setListId(id); setPage(0); setSelected([]); }} />
      <BulkActions ids={selected} onDone={() => setSelected([])} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search name, company, phone or email"
            className="pl-9"
            data-testid="input-people-search"
          />
        </div>
        <span className="text-sm text-muted-foreground" data-testid="text-people-total">
          {total} {total === 1 ? "person" : "people"}
        </span>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : people.length === 0 ? (
        <EmptyState
          icon={Users}
          title={search ? "No matching people" : "No people yet"}
          description="People appear here automatically from campaign uploads, CRM leads, website chats, calls, appointments, forms and WhatsApp."
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <Checkbox aria-label="Select all on this page" data-testid="check-all-people"
                      checked={people.length > 0 && people.every((p) => selected.includes(p.id))}
                      onCheckedChange={(v) => setSelected(v ? [...new Set([...selected, ...people.map((p) => p.id)])] : selected.filter((id) => !people.some((p) => p.id === id)))} />
                  </TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead className="hidden md:table-cell">Campaigns</TableHead>
                  <TableHead className="hidden md:table-cell">Tags</TableHead>
                  <TableHead>Last activity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.map((p) => {
                  const phones = p.identities.filter((i) => i.type === "phone");
                  const emails = p.identities.filter((i) => i.type === "email");
                  return (
                    <TableRow
                      key={p.id}
                      className="cursor-pointer"
                      onClick={() => setLocation(`/app/contacts/${p.id}`)}
                      data-testid={`row-person-${p.id}`}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox aria-label={`Select ${p.displayName}`} checked={selected.includes(p.id)} data-testid={`check-person-${p.id}`}
                          onCheckedChange={(v) => setSelected(v ? [...selected, p.id] : selected.filter((x) => x !== p.id))} />
                      </TableCell>
                      <TableCell>
                        <Link href={`/app/contacts/${p.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                          {p.displayName}
                        </Link>
                        {p.company && <div className="text-xs text-muted-foreground">{p.company}</div>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {phones[0] ? (
                          <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5 text-muted-foreground" />{phones[0].value}</span>
                        ) : "—"}
                        {phones.length > 1 && <span className="ml-1 text-xs text-muted-foreground">+{phones.length - 1}</span>}
                      </TableCell>
                      <TableCell className="text-sm">
                        {emails[0] ? (
                          <span className="inline-flex items-center gap-1"><Mail className="h-3.5 w-3.5 text-muted-foreground" />{emails[0].value}</span>
                        ) : "—"}
                        {emails.length > 1 && <span className="ml-1 text-xs text-muted-foreground">+{emails.length - 1}</span>}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{p.campaignCount || "—"}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {p.tags.slice(0, 3).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
                          {p.tags.length > 3 && <span className="text-xs text-muted-foreground">+{p.tags.length - 3}</span>}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{formatWhen(p.lastActivityAt)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {total > PAGE && (
            <div className="mt-4 flex items-center justify-end gap-2 text-sm">
              <button className="rounded border px-3 py-1 disabled:opacity-50" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="text-muted-foreground">Page {page + 1} of {Math.ceil(total / PAGE)}</span>
              <button className="rounded border px-3 py-1 disabled:opacity-50" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
