/** HHO-07 / HHO-12: types and labels for maintenance tickets, suppliers and spend rules. */
import type { FinanceRecord } from "@/components/finance/api";
import type { SlaStage, SlaState } from "@shared/maintenance-sla";
import type { DocumentState, SupplierStats } from "@shared/suppliers";
export type Ticket = {
  id: string; number: number; propertyId: string; propertyName: string | null; reservationId: string | null; conversationId: string | null;
  guestName: string | null; category: string; urgency: "emergency" | "same_day" | "can_wait"; safetyFlags: string[]; title: string;
  description: string | null; appliance: { name: string; brand?: string | null; model?: string | null; notes?: string | null } | null;
  photos: Array<{ url: string; caption?: string | null }>; status: string; supplierId: string | null; supplierName: string | null;
  scheduledFor: string | null; etaNote: string | null; source: "ai" | "staff"; resolvedAt: string | null; createdAt: string; updatedAt: string;
  /** HHO-09: the host's 1–5 rating of the supplier's work. */
  supplierRating: number | null; supplierRatingNote: string | null;
  /** HHO-13: photos / documents the supplier sent; when the guest was asked whether it is fixed. */
  files: TicketFile[]; fixCheckAt: string | null;
};
export type TicketFile = { id: string; name: string; mime: string; size: number; uploadedAt: string; source: string; kind: string };
export type TicketEvent = { id: string; type: string; message: string; data: Record<string, any>; actorType: string; actorLabel: string; createdAt: string };
/** HHO-08: one line of a ticket's full history, with who (or what) did it. */
export type HistoryItem = { id: string; at: string; kind: string; title: string; detail?: string | null; actor: { type: string; label: string }; link?: string | null };
export type TicketCost = {
  currency: string; quotes: number; lowestQuote: number | null; highestQuote: number | null;
  approved: number; invoiced: number; paid: number; finalCost: number; outstanding: number; settled: boolean;
};
export type TicketSla = {
  scheduleBy: string; resolveBy: string; visitBy: string | null; state: SlaState;
  open: Array<{ stage: SlaStage; deadline: string }>; overdue: Array<{ stage: SlaStage; deadline: string; minutesLate: number; level: 1 | 2 }>;
};
/** HHO-10 / HHO-11: one supplier asked to quote, with their answer and track record. */
export type QuoteRequest = {
  id: string; supplierId: string; supplierName: string; status: string; statusLabel: string; channel: string | null; error: string | null;
  sentAt: string | null; remindedAt: string | null; repliedAt: string | null; readBy: string | null;
  quote: {
    amount: number; currency: string; earliestAt: string | null; earliestText: string | null; inclusions: string | null; warranty: string | null;
    validUntil: string | null; expired: boolean; notes: string | null; quoteId: string | null; quoteStatus: string | null;
  } | null;
  supplier: { preferred: boolean; rating: number | null; ratings: number; jobs: number; completionRate: number | null; avgArriveMinutes: number | null; documentAlerts: DocumentAlert[] };
  score: number | null; recommended: boolean;
};
export type TicketQuotes = {
  round: {
    id: string; status: "open" | "closed" | "cancelled"; deadlineAt: string; deadlineText: string; timeWindow: string | null; closedAt: string | null;
    closeReason: string | null; createdAt: string; approval: { id: string; status: string } | null;
  } | null;
  requests: QuoteRequest[]; recommendation: { requestId: string; reason: string | null } | null; canStart: boolean;
};
/** HHO-13: the booked job. */
export type TicketJob = {
  requestId: string; supplierId: string; supplierName: string; channel: string | null; error: string | null; bookedAt: string; confirmedAt: string | null;
  visitRemindedAt: string | null; completedAt: string | null; amount: number | null; currency: string | null; finalAmount: number | null; invoiceId: string | null;
} | null;
/** finance: the ticket's quotes, approved expense, invoices and payments (FIN-01); history / cost / sla: HHO-08; quotes / job: HHO-10–13. */
export type TicketDetail = Ticket & {
  timeline: TicketEvent[]; finance: FinanceRecord[]; history: HistoryItem[]; cost: TicketCost[] | null; sla: TicketSla; quotes: TicketQuotes; job: TicketJob;
};
/** A row of the tickets list, with its response-time state. */
export type TicketRow = Ticket & { sla?: { state: SlaState; overdue: SlaStage[] } };
export type WorkingHours = { days: number[]; start: string; end: string };
export type DocumentAlert = { kind: string; expiresOn: string; state: "expired" | "expiring" };
export type Supplier = {
  id: string; name: string; contactName: string | null; phone: string | null; whatsapp: string | null; email: string | null; categories: string[];
  serviceAreas: string[]; workingHours: WorkingHours | null; calloutFee: number | null; typicalRates: string | null; paymentTerms: string | null;
  currency: string | null; preferred: boolean; notes: string | null; archivedAt: string | null; openJobs: number;
  /** HHO-09: performance from their jobs, and documents expired / expiring within 30 days. */
  stats: SupplierStats; documentAlerts: DocumentAlert[];
};
export type SupplierDocument = { id: string; kind: string; file: { id: string; name: string; mime: string; size: number }; expiresOn: string | null; state: DocumentState; createdAt: string };
export type SupplierDetail = Supplier & {
  jobs: Array<{ id: string; number: number; title: string; status: string; urgency: string; rating: number | null; propertyName: string; createdAt: string; resolvedAt: string | null }>;
};
export type SupplierMatch = {
  supplier: Pick<Supplier, "id" | "name" | "contactName" | "whatsapp" | "phone" | "email" | "preferred" | "calloutFee" | "currency" | "typicalRates" | "serviceAreas" | "stats">;
  reasons: string[]; warnings: string[]; openNow: boolean;
};
export type SupplierMatches = {
  category: string; property: { id: string; name: string; city: string | null };
  matches: SupplierMatch[]; others: Array<{ supplier: { id: string; name: string }; why: string }>;
};
export type SpendApprover = { type: "user" } | { type: "team_member"; id: string } | { type: "property_owner" };
export type SpendRule = {
  id: string; propertyId: string | null; ownerId: string | null; category: string | null; autoApproveBelow: number | null;
  approvers: SpendApprover[]; escalateAfterMinutes: number; propertyName: string | null; ownerName: string | null;
};

export const CATEGORY: Record<string, string> = {
  ac: "AC / heating", wifi: "Wi-Fi", plumbing: "Plumbing", electrical: "Electrical", appliance: "Appliance", lock_access: "Door / access",
  cleaning: "Cleaning", pest: "Pest", other: "Other", supplies: "Supplies", cleaning_service: "Cleaning service",
};
export const ISSUE_CATEGORY_KEYS = ["ac", "wifi", "plumbing", "electrical", "appliance", "lock_access", "cleaning", "pest", "other"];

export const URGENCY: Record<string, { label: string; tone: "destructive" | "default" | "secondary" }> = {
  emergency: { label: "Emergency", tone: "destructive" }, same_day: { label: "Same day", tone: "default" }, can_wait: { label: "Can wait", tone: "secondary" },
};

export const TICKET_STATUS: Record<string, string> = {
  reported: "Reported", triaged: "Triaged", quoting: "Getting quotes", awaiting_approval: "Awaiting approval", scheduled: "Scheduled",
  in_progress: "In progress", resolved: "Resolved", verified: "Verified", closed: "Closed", cancelled: "Cancelled",
};

export const SAFETY: Record<string, string> = {
  gas: "Gas smell", fire: "Fire / smoke", electrical_hazard: "Sparks / shock", water_leak: "Water leak", carbon_monoxide: "Carbon monoxide",
  injury: "Someone hurt", lockout_night: "Locked out at night",
};

export const fmtMoney = (amount: number, currency: string) =>
  `${currency} ${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** "★ 4.5 · 6 jobs · 90% done · arrives ~2 h" */
export function performanceText(s: Supplier["stats"]) {
  if (!s.jobs) return "No jobs yet";
  return [s.rating != null ? `★ ${s.rating}` : null, `${s.jobs} job${s.jobs === 1 ? "" : "s"}`, s.completionRate != null ? `${s.completionRate}% done` : null,
    s.avgArriveMinutes != null ? `arrives ~${s.avgArriveMinutes < 60 ? `${s.avgArriveMinutes} min` : `${Math.round(s.avgArriveMinutes / 60)} h`}` : null].filter(Boolean).join(" · ");
}

/** The CSV import's check / result, row by row. */
export type SupplierImport = {
  dryRun: boolean; created: number; updated: number; skipped: number;
  results: Array<{ row: number; name: string | null; action: "create" | "update" | "skip"; error?: string }>;
};
