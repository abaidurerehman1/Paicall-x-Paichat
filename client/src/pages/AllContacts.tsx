import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";
import { Search, Users, Trash2, Phone, PhoneIncoming, PhoneOutgoing, Upload, Download, X } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { useMemo, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Link, useSearch } from "wouter";
import { PeopleList } from "@/components/contacts/PeopleList";
import { useToast } from "@/hooks/use-toast";

interface DeduplicatedContact {
  id: string;
  // Every underlying `contacts` row sharing this phone number (one per campaign import).
  // Deleting must remove all of them, or the entry reappears backed by an older row.
  contactIds: string[];
  phone: string;
  email: string | null;
  names: Array<{ firstName: string; lastName: string | null }>;
  campaigns: Array<{ id: string; name: string }>;
  status: string;
  source: "campaign" | "call";
  callCount: number;
}

function contactToCSVRow(contact: DeduplicatedContact) {
  return [
    contact.phone,
    contact.names.map(n => `${n.firstName} ${n.lastName || ""}`).join("; "),
    contact.email || "",
    contact.source,
    contact.status,
    contact.campaigns.map(c => c.name).join("; "),
    String(contact.callCount || 0),
  ];
}

function downloadCSV(headers: string[], rows: string[][], filename: string) {
  const csvContent = [
    headers.join(","),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(","))
  ].join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function CampaignContacts() {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [deletingContact, setDeletingContact] = useState<DeduplicatedContact | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const { toast } = useToast();

  const { data: contacts = [], isLoading } = useQuery<DeduplicatedContact[]>({
    queryKey: ["/api/contacts/deduplicated"],
  });

  const deleteMutation = useMutation({
    mutationFn: async (contact: DeduplicatedContact) => {
      const ids = contact.contactIds.length > 0 ? contact.contactIds : [contact.id];
      const results = await Promise.allSettled(ids.map((id) => apiRequest("DELETE", `/api/contacts/${id}`)));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed > 0) {
        throw new Error(
          failed === ids.length
            ? "Failed to delete contact"
            : `Deleted ${ids.length - failed} of ${ids.length} underlying records — contact may reappear`
        );
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts/deduplicated"] });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      setDeletingContact(null);
      toast({ title: "Contact deleted successfully" });
    },
    onError: (error: any) => {
      // Even a partial failure may have deleted some underlying rows — refresh so the
      // list reflects reality instead of showing now-stale data alongside the error.
      queryClient.invalidateQueries({ queryKey: ["/api/contacts/deduplicated"] });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      toast({
        title: "Failed to delete contact",
        description: error.message || "Please try again",
        variant: "destructive",
      });
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (contactsToDelete: DeduplicatedContact[]) => {
      const ids = contactsToDelete.flatMap((c) => (c.contactIds.length > 0 ? c.contactIds : [c.id]));
      const results = await Promise.allSettled(ids.map((id) => apiRequest("DELETE", `/api/contacts/${id}`)));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed > 0) {
        throw new Error(`Deleted ${ids.length - failed} of ${ids.length} records — some contacts may still appear`);
      }
      return { count: contactsToDelete.length };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts/deduplicated"] });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      toast({ title: `${result.count} contact${result.count > 1 ? "s" : ""} deleted successfully` });
    },
    onError: (error: any) => {
      // Partial success is possible even on error — refresh and keep the dialog/selection
      // so the user can see what's left and retry rather than staring at stale rows.
      queryClient.invalidateQueries({ queryKey: ["/api/contacts/deduplicated"] });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      toast({
        title: "Failed to delete all contacts",
        description: error.message || "Please try again",
        variant: "destructive",
      });
    },
  });

  const exportContacts = (list: DeduplicatedContact[], filenamePrefix: string) => {
    if (list.length === 0) {
      toast({
        title: "No contacts to export",
        description: "Add some contacts before exporting",
        variant: "destructive",
      });
      return;
    }

    const headers = ["Phone", "Names", "Email", "Source", "Status", "Campaigns", "Call Count"];
    downloadCSV(headers, list.map(contactToCSVRow), `${filenamePrefix}_${new Date().toISOString().split("T")[0]}.csv`);
    toast({ title: `Exported ${list.length} contacts to CSV` });
  };

  const filteredContacts = useMemo(() => {
    const searchLower = searchQuery.toLowerCase();
    return contacts.filter((contact) => {
      const allNames = contact.names.map(n => `${n.firstName} ${n.lastName || ""}`).join(" ").toLowerCase();
      const matchesSearch =
        allNames.includes(searchLower) ||
        contact.phone.toLowerCase().includes(searchLower) ||
        (contact.email?.toLowerCase().includes(searchLower) ?? false);
      const matchesSource = sourceFilter === "all" || contact.source === sourceFilter;
      return matchesSearch && matchesSource;
    });
  }, [contacts, searchQuery, sourceFilter]);

  const {
    currentPage,
    totalPages,
    totalItems,
    itemsPerPage,
    paginatedItems,
    handlePageChange,
    handleItemsPerPageChange,
  } = usePagination(filteredContacts, 10);

  const campaignContactsCount = contacts.filter(c => c.source === "campaign").length;
  const callOnlyContactsCount = contacts.filter(c => c.source === "call").length;
  const campaignCount = new Set(contacts.flatMap(c => c.campaigns.map(camp => camp.id))).size;

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const allVisibleSelected = paginatedItems.length > 0 && paginatedItems.every(c => selectedIds.has(c.id));

  const toggleSelectAllVisible = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        paginatedItems.forEach(c => next.delete(c.id));
      } else {
        paginatedItems.forEach(c => next.add(c.id));
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const selectedContacts = useMemo(
    () => contacts.filter(c => selectedIds.has(c.id)),
    [contacts, selectedIds]
  );
  const deletableSelectedContacts = selectedContacts.filter(c => c.source === "campaign");

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("contacts.title", "Contacts")}
        description={t("contacts.description", "Manage leads, customers and calling contacts.")}
        icon={Users}
        actions={
          <Button
            onClick={() => exportContacts(filteredContacts, "contacts_export")}
            disabled={filteredContacts.length === 0}
            data-testid="button-export-contacts"
          >
            <Download className="h-4 w-4 mr-2" />
            {t("contacts.exportContacts")}
          </Button>
        }
      />
      <ContactsViewSwitch active="campaign" />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label={t("contacts.stats.uniqueContacts")} value={contacts.length} icon={Users} accent="indigo" valueTestId="text-total-contacts" />
        <StatCard label={t("contacts.stats.fromCampaigns")} value={campaignContactsCount} icon={Upload} accent="emerald" />
        <StatCard label={t("contacts.stats.fromCalls")} value={callOnlyContactsCount} icon={Phone} accent="violet" />
        <StatCard label={t("contacts.stats.campaigns")} value={campaignCount} accent="cyan" />
      </div>

      {/* Search + filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("contacts.searchPlaceholder")}
            className="pl-9"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            data-testid="input-search-contacts"
          />
        </div>

        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="w-44" data-testid="select-source-filter">
            <SelectValue placeholder={t("contacts.fields.source")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("contacts.filters.allSources", "All Sources")}</SelectItem>
            <SelectItem value="campaign">{t("contacts.source.campaign")}</SelectItem>
            <SelectItem value="call">{t("contacts.source.call")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 rounded-xl border border-card-border bg-primary/5" data-testid="bulk-action-bar">
          <span className="text-sm font-medium">
            {t("contacts.bulk.selectedCount", "{{count}} selected", { count: selectedIds.size })}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportContacts(selectedContacts, "contacts_export_selected")}
              data-testid="button-bulk-export"
            >
              <Download className="h-4 w-4 mr-2" />
              {t("contacts.bulk.export", "Export")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBulkDeleteOpen(true)}
              disabled={deletableSelectedContacts.length === 0}
              className="text-destructive hover:text-destructive"
              data-testid="button-bulk-delete"
            >
              <Trash2 className="h-4 w-4 mr-2" />
              {t("contacts.bulk.delete", "Delete")}
            </Button>
            <Button variant="ghost" size="sm" onClick={clearSelection} data-testid="button-clear-selection">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <Card>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[44px]">
                  <Checkbox
                    checked={allVisibleSelected}
                    onCheckedChange={toggleSelectAllVisible}
                    aria-label="Select all"
                    data-testid="checkbox-select-all"
                  />
                </TableHead>
                <TableHead>{t("contacts.fields.source")}</TableHead>
                <TableHead>{t("contacts.fields.names")}</TableHead>
                <TableHead>{t("contacts.fields.phone")}</TableHead>
                <TableHead className="hidden md:table-cell">{t("contacts.fields.email")}</TableHead>
                <TableHead className="hidden lg:table-cell">{t("contacts.fields.campaigns")}</TableHead>
                <TableHead>{t("contacts.fields.status")}</TableHead>
                <TableHead className="w-[80px]">{t("contacts.fields.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground">
                    {t("contacts.loading")}
                  </TableCell>
                </TableRow>
              ) : paginatedItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8}>
                    <EmptyState
                      icon={Users}
                      title={searchQuery || sourceFilter !== "all" ? t("contacts.noMatchingSearch") : t("contacts.noContacts")}
                      className="border-0 py-8"
                    />
                  </TableCell>
                </TableRow>
              ) : (
                paginatedItems.map((contact) => (
                  <TableRow key={contact.id} data-testid={`row-contact-${contact.id}`}>
                    <TableCell>
                      <Checkbox
                        checked={selectedIds.has(contact.id)}
                        onCheckedChange={() => toggleSelect(contact.id)}
                        aria-label={`Select ${contact.phone}`}
                        data-testid={`checkbox-select-${contact.id}`}
                      />
                    </TableCell>
                    <TableCell>
                      {contact.source === "campaign" ? (
                        <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20">
                          <Upload className="h-3 w-3 mr-1" />
                          {t("contacts.source.campaign")}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="bg-info/10 text-info border-info/20">
                          {contact.status === "incoming_call" ? (
                            <PhoneIncoming className="h-3 w-3 mr-1" />
                          ) : (
                            <PhoneOutgoing className="h-3 w-3 mr-1" />
                          )}
                          {t("contacts.source.call")}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="font-medium" data-testid={`cell-names-${contact.id}`}>
                      {contact.names.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {contact.names.map((name, idx) => (
                            <div key={idx} className="text-sm">
                              {name.firstName} {name.lastName || ""}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground italic">{t("contacts.unknown")}</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-sm">{contact.phone}</TableCell>
                    <TableCell className="text-muted-foreground hidden md:table-cell">
                      {contact.email || "-"}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell">
                      {contact.campaigns.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {contact.campaigns.map((campaign) => (
                            <Badge key={campaign.id} variant="secondary" className="text-xs">
                              {campaign.name}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-medium ${
                          contact.status === "completed"
                            ? "bg-success/10 text-success"
                            : contact.status === "pending"
                            ? "bg-warning/10 text-warning"
                            : contact.status === "incoming_call"
                            ? "bg-info/10 text-info"
                            : contact.status === "outgoing_call"
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {contact.status === "incoming_call" ? t("calls.filters.incoming") :
                         contact.status === "outgoing_call" ? t("calls.filters.outgoing") : contact.status}
                      </span>
                    </TableCell>
                    <TableCell>
                      {contact.source === "campaign" ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setDeletingContact(contact)}
                          aria-label={`Delete ${contact.phone}`}
                          data-testid={`button-delete-contact-${contact.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      <DataPagination
        currentPage={currentPage}
        totalPages={totalPages}
        totalItems={totalItems}
        itemsPerPage={itemsPerPage}
        onPageChange={handlePageChange}
        onItemsPerPageChange={handleItemsPerPageChange}
        showItemsPerPage={true}
      />

      <AlertDialog open={!!deletingContact} onOpenChange={() => setDeletingContact(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("contacts.deleteDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("contacts.deleteDialog.description", { name: deletingContact?.names.map(n => `${n.firstName} ${n.lastName || ""}`).join(", "), phone: deletingContact?.phone })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingContact && deleteMutation.mutate(deletingContact)}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? t("common.deleting") : t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("contacts.bulk.deleteTitle", "Delete {{count}} contacts?", { count: deletableSelectedContacts.length })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("contacts.bulk.deleteDescription", "This will permanently delete the selected campaign contacts. This action cannot be undone.")}
              {deletableSelectedContacts.length < selectedContacts.length && (
                <span className="block mt-2 text-xs">
                  {t("contacts.bulk.deleteSkipped", "{{count}} call-based contact(s) in your selection cannot be deleted and will be skipped.", { count: selectedContacts.length - deletableSelectedContacts.length })}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-bulk-delete">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => bulkDeleteMutation.mutate(deletableSelectedContacts)}
              disabled={bulkDeleteMutation.isPending || deletableSelectedContacts.length === 0}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-bulk-delete"
            >
              {bulkDeleteMutation.isPending ? t("common.deleting") : t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** PLT-05: People (one record per person) is the default view; the campaign list stays available. */
function ContactsViewSwitch({ active }: { active: "people" | "campaign" }) {
  const item = (view: "people" | "campaign", label: string) => (
    <Link
      href={view === "people" ? "/app/contacts" : "/app/contacts?view=campaign"}
      className={`rounded-md px-3 py-1.5 text-sm ${active === view ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
      data-testid={`tab-contacts-${view}`}
    >
      {label}
    </Link>
  );
  return (
    <div className="inline-flex gap-1 rounded-lg border border-border p-1">
      {item("people", "People")}
      {item("campaign", "Campaign contacts")}
    </div>
  );
}

function PeopleView() {
  const { t } = useTranslation();
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("contacts.title", "Contacts")}
        description="One record per person across campaigns, CRM, website chat, calls, appointments, forms and WhatsApp."
        icon={Users}
      />
      <ContactsViewSwitch active="people" />
      <PeopleList />
    </div>
  );
}

export default function AllContacts() {
  const search = useSearch();
  return new URLSearchParams(search).get("view") === "campaign" ? <CampaignContacts /> : <PeopleView />;
}
