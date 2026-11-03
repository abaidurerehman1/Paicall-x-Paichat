/** HHO-07 / HHO-12: types and labels for maintenance tickets, suppliers and spend rules. */
import type { FinanceRecord } from "@/components/finance/api";
import type { SlaStage, SlaState } from "@shared/maintenance-sla";
export type Ticket = {
  id: string; number: number; propertyId: string; propertyName: string | null; reservationId: string | null; conversationId: string | null;
  guestName: string | null; category: string; urgency: "emergency" | "same_day" | "can_wait"; safetyFlags: string[]; title: string;
  description: string | null; appliance: { name: string; brand?: string | null; model?: string | null; notes?: string | null } | null;
  photos: Array<{ url: string; caption?: string | null }>; status: string; supplierId: string | null; supplierName: string | null;
  scheduledFor: string | null; etaNote: string | null; source: "ai" | "staff"; resolvedAt: string | null; createdAt: string; updatedAt: string;
};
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
/** finance: the ticket's quotes, approved expense, invoices and payments (FIN-01); history / cost / sla: HHO-08. */
export type TicketDetail = Ticket & { timeline: TicketEvent[]; finance: FinanceRecord[]; history: HistoryItem[]; cost: TicketCost[] | null; sla: TicketSla };
/** A row of the tickets list, with its response-time state. */
export type TicketRow = Ticket & { sla?: { state: SlaState; overdue: SlaStage[] } };
export type Supplier = {
  id: string; name: string; contactName: string | null; phone: string | null; whatsapp: string | null; email: string | null; categories: string[];
  serviceArea: string | null; calloutFee: number | null; currency: string | null; preferred: boolean; notes: string | null; archivedAt: string | null; openJobs: number;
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
