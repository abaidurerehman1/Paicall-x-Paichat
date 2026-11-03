/** FIN-01: client types and helpers for the finance ledger (rules: shared/finance.ts). */
import { queryClient } from "@/lib/queryClient";
import { openPrivateFile, uploadPrivateFile, type StoredFile } from "@/lib/private-files";
import type { Direction, RecordType } from "@shared/finance";

export const FIN = "/api/finance";

export type FinanceAttachment = StoredFile;

export type FinanceRecord = {
  id: string; number: number; type: RecordType; direction: Direction; status: string; parentId: string | null;
  category: string; description: string; reference: string | null; amount: number; taxRate: number; taxAmount: number; total: number;
  currency: string; recordDate: string; dueDate: string | null; paymentMethod: string | null;
  propertyId: string | null; propertyName: string | null; ownerId: string | null; ownerName: string | null;
  reservationId: string | null; contactId: string | null; contactName: string | null; ticketId: string | null; ticketNumber: number | null;
  supplierId: string | null; supplierName: string | null; campaignId: string | null; taskId: string | null; department: string | null;
  approvalRequestId: string | null; approvedVia: string | null; attachments: FinanceAttachment[]; notes: string | null;
  createdByType: string; createdAt: string; updatedAt: string;
};

export type RecordTotal = { type: RecordType; direction: Direction; currency: string; count: number; total: number };
export type RecordList = { records: FinanceRecord[]; totals: RecordTotal[]; hasMore: boolean };

export type HistoryEntry = { id: string; actorType: string; action: string; outcome: string; data: Record<string, any>; createdAt: string };
export type RecordDetail = {
  record: FinanceRecord; linked: FinanceRecord[]; history: HistoryEntry[]; balance: number | null;
  nextStatuses: string[]; canAdd: RecordType[];
};

export type Lookups = {
  properties: Array<{ id: string; name: string }>;
  owners: Array<{ id: string; name: string }>;
  suppliers: Array<{ id: string; name: string; archived: boolean }>;
};

export const money = (amount: number, currency: string) =>
  `${currency} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const day = (v: string) => new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" });

export const isOverdue = (r: Pick<FinanceRecord, "type" | "status" | "dueDate">) =>
  r.type === "invoice" && (r.status === "unpaid" || r.status === "part_paid") && Boolean(r.dueDate) && r.dueDate! < new Date().toISOString().slice(0, 10);

export const uploadAttachment = (recordId: string, file: File) => uploadPrivateFile(`${FIN}/records/${recordId}/attachments`, file);
export const openAttachment = (recordId: string, fileId: string) => openPrivateFile(`${FIN}/records/${recordId}/attachments/${fileId}`);

/** Refreshes every finance query, and the maintenance ones that show finance records. */
export const refreshFinance = () =>
  queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(finance|holiday-homes)/.test(String(q.queryKey[0])) });

/** The parent → children tree of a set of records, flattened in display order with depth. */
export function asTree(records: FinanceRecord[]) {
  const ids = new Set(records.map((r) => r.id));
  const children = new Map<string | null, FinanceRecord[]>();
  for (const r of records) {
    const key = r.parentId && ids.has(r.parentId) ? r.parentId : null;
    children.set(key, [...(children.get(key) ?? []), r]);
  }
  const out: Array<{ record: FinanceRecord; depth: number }> = [];
  const walk = (key: string | null, depth: number) => {
    for (const r of (children.get(key) ?? []).sort((a, b) => a.number - b.number)) {
      out.push({ record: r, depth });
      walk(r.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
