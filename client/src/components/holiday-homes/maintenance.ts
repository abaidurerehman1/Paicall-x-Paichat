/** HHO-07 / HHO-12: types and labels for maintenance tickets, suppliers, expenses and spend rules. */
export type Ticket = {
  id: string; number: number; propertyId: string; propertyName: string | null; reservationId: string | null; conversationId: string | null;
  guestName: string | null; category: string; urgency: "emergency" | "same_day" | "can_wait"; safetyFlags: string[]; title: string;
  description: string | null; appliance: { name: string; brand?: string | null; model?: string | null; notes?: string | null } | null;
  photos: Array<{ url: string; caption?: string | null }>; status: string; supplierId: string | null; supplierName: string | null;
  scheduledFor: string | null; etaNote: string | null; source: "ai" | "staff"; resolvedAt: string | null; createdAt: string; updatedAt: string;
};
export type TicketEvent = { id: string; type: string; message: string; data: Record<string, any>; actorType: string; createdAt: string };
export type Expense = {
  id: string; propertyName: string | null; ticketId: string | null; ticketNumber: number | null; supplierName: string | null; category: string;
  description: string; amount: number; currency: string; status: string; approvedVia: string | null; approvalRequestId: string | null; createdAt: string;
};
export type TicketDetail = Ticket & { timeline: TicketEvent[]; expenses: Expense[] };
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

export const EXPENSE_STATUS: Record<string, string> = {
  pending_approval: "Waiting for approval", approved: "Approved", rejected: "Rejected", expired: "Expired", cancelled: "Cancelled",
};

export const SAFETY: Record<string, string> = {
  gas: "Gas smell", fire: "Fire / smoke", electrical_hazard: "Sparks / shock", water_leak: "Water leak", carbon_monoxide: "Carbon monoxide",
  injury: "Someone hurt", lockout_night: "Locked out at night",
};

export const fmtMoney = (amount: number, currency: string) =>
  `${currency} ${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
