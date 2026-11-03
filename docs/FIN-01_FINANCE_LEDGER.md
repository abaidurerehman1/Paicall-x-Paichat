# FIN-01 — Operational finance ledger

Page: **Finance → Ledger** (`/app/finance`, one record at `/app/finance/:id`). Module "finance" (Settings → Business → modules).
Tax: Settings → Business → **Tax name** and **Tax rate %**.

## The model

One table, `finance_records`. Each row is one of:

| Type | Meaning | Statuses |
|---|---|---|
| Estimate | rough price | open → approved / rejected / expired, void |
| Quote | supplier's price | open → (waiting for approval) → approved / rejected / expired, void |
| Approved expense | a cost that was approved | approved → invoiced → paid, cancelled |
| Invoice | a bill to pay (or to a customer: income) | unpaid → part paid → paid, void |
| Payment | money paid / received | pending → confirmed, void |
| Refund | money given back on a payment | pending → confirmed, void |
| Revenue | income (e.g. a booking) | recorded, void |

`parent_id` links a record to the one it came from:

```
estimate ─▶ quote ─▶ approved expense ─▶ invoice ─▶ payment ─▶ refund
                                    └──────────▶ payment (paid without an invoice)
```

A child record carries on its parent's links (property, owner, reservation, customer, ticket, supplier, campaign, task, department), category, direction and currency. The ledger shows the whole chain from any record in it.

Each record also has: number (per account, `#12`), direction (cost / income), category, description, reference (invoice number, payment reference), amount before tax, tax rate, tax amount, total, currency, date, due date, payment method, attachments and notes.

The rules are in `shared/finance.ts`. The server enforces them, and the client only offers what is allowed.

- **What a person can do:** approve or reject an open quote, void, cancel an approved expense, confirm a pending payment.
- **What follows automatically:** "invoiced" and "paid" come from the payments.
  - An invoice is paid when its confirmed payments, minus refunds, cover its total. If they cover only part, it is "part paid".
  - An expense is paid when every live invoice is paid, or, with no invoice, when its payments cover it.
- **Approving a quote** creates its approved expense.
- **Voiding:** a record that still has live records after it cannot be voided. Void the last one first.
- **Limits:** a payment cannot be more than what is left to pay, and a refund cannot be more than the payment.
- **Nothing is deleted:** records are voided. Amounts never change after a record is made; void it and record it again. Description, reference, notes, due date, category and department can be corrected.
- **Audit:** every change (created, each status, wording, files) goes to the append-only `audit_log` (`entity_type = 'finance_record'`) and shows as the record's History.
- **Tax:** new invoices and revenue get the workspace tax rate unless another is given. Quotes and expenses get none unless one is given. Payments and refunds carry no tax: it is on the invoice.

## Maintenance (HHO-12) on the ledger

Booking a supplier on a ticket records each option as a **quote**:

- **Under the spend rule's limit:** the first quote is approved "by the spend rule" and its approved expense is added.
- **Otherwise:** the quotes wait for the approval request. On approval, the chosen one is approved "by the approver" and the others are rejected. Rejected or expired requests mark the quotes so.

Staff then add the supplier's **invoice** and the **payment** from the ticket's **Costs** card or from the record page. The ticket shows quote → approved expense → invoice → payment as linked records.

Migration `0029` moved the HHO-12 `expenses` rows into the ledger and dropped that table.

- Waiting, rejected or expired bookings became quotes, keeping the same id, so open approval requests still find them.
- Approved or cancelled bookings became expenses.
- An approval request made before this change still books correctly, including when the approver picked another option.

## Files

Supplier quotes, invoices and receipts: PDF, JPEG, PNG or WebP, up to 10 MB, 10 per record.

- **Where they're stored:** `FINANCE_FILES_DIR` (default `data/finance/<account>/`, outside the web root and not in git). The server names each file.
- **Who can open them:** only the record's account. Files are served with a pinned Content-Type and `nosniff`.

## API (`/api/finance`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/records?type=a,b&status&direction&propertyId&supplierId&ownerId&ticketId&contactId&category&from&to&q&limit&offset` | List records. Returns `{ records, totals, hasMore }`; totals are per type, direction and currency, leaving out void / rejected / expired / cancelled records. |
| POST | `/records` | Create a record. With `parentId` it follows that record. Without `amount`, a payment pays what is left. |
| GET | `/records/:id` | The record, its linked chain, history, what is left to pay, the statuses a person can choose and what can follow it. |
| PATCH | `/records/:id` | Correct the wording only. |
| POST | `/records/:id/status` | `{ status, note? }` |
| POST | `/records/:id/attachments` | Upload a file (multipart field `file`). |
| GET, DELETE | `/records/:id/attachments/:fileId` | Download or remove a file. |
| GET | `/lookups` | Properties, owners and suppliers, for the filters and forms. |

## Not in this card

- Owner statements and payouts.
- Invoices sent to customers (PDF and email).
- Reports and charts.
- Multi-currency conversion: records in different currencies are totalled separately.
- The task link becomes a foreign key in OPS-01.

## Tests

- **Unit** (`server/tests/finance.test.ts`): money and tax rounding, allowed transitions, which record can follow which, and invoice / expense settlement with refunds and void records.
- **End to end:** 66 checks.
  - The ticket chain: quote → approved expense → invoice with VAT → part payment → final payment → paid.
  - Overpayment and over-refund refused; refunds and voiding change the status back; settlement statuses can't be set by hand; amounts can't be edited.
  - Audit history; quote approval by hand; a bill and revenue.
  - Filters by property, supplier, category, date, type and search, plus totals.
  - Files: type and size limits, pinned type, sign-in, other accounts.
  - Isolation between accounts; module switch; overdue; an approval request from before the migration.
- **Browser:** 18 checks.
  - Tax in Settings.
  - The ledger from the sidebar.
  - Adding the invoice and the payment from the ticket, with amounts pre-filled.
  - Quote approval on its page; an overdue bill.
  - Every filter; attaching a PDF; history.
  - No sideways scroll on a phone.
- **Regression:** HHO-07/12 60/60 and browser 11/11, PLT-04 38/38, PLT-07 54/54, HHO-02–04 85/85, unit 219/219, UI smoke 58.
