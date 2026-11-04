# FIN-02, FIN-04, HHO-14, HHO-17: invoices, reports, smart locks, owner portal

| Card | Where |
|---|---|
| FIN-02: invoices read by the AI | **Finance → Invoices** (`/app/finance/invoices`) |
| FIN-04: reports and exports | **Finance → Reports** (`/app/finance/reports`) |
| HHO-14: smart-lock door codes | **Properties → (property) → Smart lock** |
| HHO-17: owner portal and monthly statements | **Properties → Owners → Statement / Portal**; the owner's page is `/o/<token>` |

## FIN-02: invoices and receipts read by the AI

**Where invoices come from**
- **WhatsApp:** a photo or PDF from a supplier who is booked on a job.
- **Email:** sent to the account's forwarding address.
- **Upload:** on the Invoices page.

**How they are read**
- **Photos:** OpenAI vision.
- **PDFs:** by their text. Scanned PDFs are read with OCR (the existing `chat-ocr.ts`).
- **Fields read:** supplier, invoice number, dates, currency, subtotal, tax, total, line items, a printed job number ("#12") and how sure the AI is.

**How an invoice is matched**

| What | How |
|---|---|
| Supplier | The WhatsApp sender or email sender, else the name on the invoice |
| Ticket | The job it came from, the printed "#12", else the supplier's latest job |
| Approved expense | The approved expense for that supplier and ticket |

**What happens next**

| Case | Result |
|---|---|
| The AI is sure and the invoice matches a job | Recorded as an **invoice record** following the approved expense (FIN-01). The file is attached, the invoice number is the reference, and the job shows its final cost. |
| Total differs from the approved amount | Recorded, and **flagged**: a ticket alert ("Supplier invoice: AED 30.00 more than the approved AED 350.00"), a notification, and the reason kept on the document. |
| AI unsure (below 70%), sums don't add up, supplier or approved cost not found, or a different total already recorded for the job | Goes to the **"Needs a look"** queue. A person picks the job, corrects the figures, and records or discards it. |
| Not an invoice (e.g. a photo of finished work) | Kept as "Not an invoice"; nothing is recorded. |

If an invoice with the same total is already recorded (for example the supplier typed "final 380" earlier), the file is attached to it rather than recorded twice.

**Tax.** The ledger keeps the amount before tax plus a tax rate. The printed tax is used when it reproduces the total exactly. Otherwise the total is recorded with no tax.

**Forwarding address.** Each account has a token (Finance → Invoices shows it).
- With `FINANCE_INBOX_DOMAIN` set, the address is `invoices-<token>@<domain>`.
- Point the mail provider's inbound route to `POST /api/webhooks/finance-inbox/<token>`.
- The webhook accepts JSON (`{ from, attachments: [{ filename, contentType, content (base64) }] }`, as from Postmark or Resend) or multipart (as from Mailgun or SendGrid).
- `FINANCE_INBOX_SECRET`, if set, must be sent in the `x-inbox-secret` header.
- PDF, JPEG, PNG and WebP only; up to 10 files per email.

## FIN-04: reports

**What counts.** The rules are in `shared/finance-reports.ts`; records are counted by their date.

| Kind | What counts |
|---|---|
| Revenue | Booking revenue, income invoices, minus confirmed refunds |
| Costs | Approved expenses at their invoiced amount once invoiced, otherwise at the approved amount; plus bills (cost invoices that don't follow an expense) |
| Not counted | Quotes, estimates and payments |

- Totals include tax and are kept per currency (no conversion).

**Bookings are revenue.** Every confirmed booking with an amount gets one "Booking income" revenue record:
- **amount:** the payout, else the total;
- **date:** check-in day;
- **links:** property, owner and reservation.

When the booking changes, the record changes too. The ledger never edits records, so a new amount or date voids the old one and records it again, and a cancelled booking voids it. This runs after each booking change and in a 5-minute sweep.

**The report**
- Any date range.
- Group by up to 3 of: property, month, owner, supplier, category, department, campaign, customer. "Property then month" gives **profit per property per month**.
- Click a row to see the records behind it; they add up to the row.

**Exports**

| Format | Details |
|---|---|
| CSV | UTF-8 with BOM, CRLF line ends, text quoted, plain numbers. Formula-like text is neutralised. |
| Excel (.xlsx) | Two sheets: Report and Records. Real numbers, bold header, frozen header row. |

Both open in Excel and Google Sheets.

**Monthly email.** On the Reports page, set the recipients. On the 1st, last month's report is sent as Excel (once per month; caught up if the server was down). **Send now** sends it on request.

## HHO-17: owner statements and portal

**Statement** (`server/holiday-homes/owner-statements.ts`). It uses the same entries as the reports, so it **reconciles** with them. For the owner's properties and the month:

| Line | What it is |
|---|---|
| Bookings | With what the guest paid |
| Management fee | The owner's terms: % of net payout or gross, per booking, or per month |
| Expenses | With their invoices |
| Net payout | Revenue − fee − expenses |

- Available as JSON or PDF.
- **"Email them their statement every month"** on the owner sends the PDF on the 1st.

**Portal** (`/o/<token>`)
- **Link:** a private link, no account needed. Only its hash is stored. It lasts 180 days and can be replaced or revoked. **Make and send** sends it by email or WhatsApp.
- **The owner sees only their properties:**
  - recent and upcoming bookings;
  - repairs with their cost;
  - monthly statements, with the PDF and the invoices behind each expense;
  - their **approval settings** (the spend rules that ask them);
  - repairs **waiting for their approval**, which they can approve or reject there (PLT-07; recorded as "Owner: …").
- **Access check:** every query filters by `properties.owner_id`. Files are served only from their own properties' cost records.

## HHO-14: smart locks

**Provider.** One interface (`server/holiday-homes/locks/providers.ts`): a provider puts a time-limited code on a lock and removes it.
- The **test lock** simulates a keypad lock in the app: codes are checked against their windows; events are simulated.
- Real brands (Nuki, TTLock, igloohome …) each add their API calls and a webhook here.

**Codes** (6 digits, not easy to guess, unique on the lock, stored encrypted)

| Code | Valid | Lifecycle |
|---|---|---|
| Reservation | From check-in to check-out (the guest's own times, else the property's, else 15:00 / 11:00) | New dates → a new code; cancelled → revoked |
| Supplier (HHO-13) | From 30 min before the visit to 4 h after | Sent in the job confirmation; revoked when they report it done or the job is given to someone else |
| One-off | Any window the host sets | Revoked or expires like the others |

- Codes past their window are removed every minute.
- **The guest's AI** knows their own code when access may be shared (the existing "share access" days).
- **Lost key:** a locked-out guest gets their own code at once (no ticket, no visit). If it doesn't work, their reply opens a ticket, as with the other troubleshooting.

**Events**

| Event | What happens |
|---|---|
| Battery at 20% or less | A high-priority **maintenance task** "Replace the batteries" (only one while it is open) |
| 3 or more wrong codes | The host is alerted |
| Lock goes offline | The host is alerted |

## API

**Under `/api/finance`:**

| Endpoint | Purpose |
|---|---|
| `GET /reports?from&to&groupBy&propertyId&ownerId&supplierId&category` | The report |
| `GET /reports/entries` | Same filters plus `key_<dimension>` and `currency`: the records behind a row |
| `GET /reports/export?…&format=csv\|xlsx` | Export |
| `GET PUT /reports/schedule` | `{ enabled, recipients[], groupBy[] }` |
| `POST /reports/send` | `{ month }` |
| `GET POST /documents` | Upload; `GET /documents/inbox`, `POST /documents/inbox/rotate` |
| `GET /documents/:id` | Also `/file`; `POST /documents/:id/record` `{ expenseId, total, subtotal?, tax?, invoiceNumber?, invoiceDate? }`; `/discard`; `/retry` |

**Under `/api/holiday-homes`:**

| Endpoint | Purpose |
|---|---|
| `POST DELETE /owners/:id/portal-link` | Make (`{ send }`) or revoke the portal link |
| `GET /owners/:id/statements/:month(/pdf)` | The monthly statement |
| `GET POST /properties/:id/locks` | The property's lock / add one |
| `GET DELETE /locks/:id` | `POST /locks/:id/codes`, `/try`, `/simulate` |
| `GET /lock-codes/:id` | The code; `POST /lock-codes/:id/revoke` |

**Public:**

| Endpoint | Purpose |
|---|---|
| `/api/public/owner-portal/:token` | `/statements/:month(/pdf)`, `/files/:recordId/:fileId`, `POST /approvals/:id` |
| `POST /api/webhooks/finance-inbox/:token` | Forwarded invoice emails |

**Team permissions:** `/api/finance/*` follows the Finance module's permissions; approvals follow PLT-07.

## Data

Migration `0043`:

| Table / column | Purpose |
|---|---|
| `finance_documents` | Invoices received and what they became |
| `finance_scheduled_sends` | Each monthly send goes once |
| `smart_locks`, `lock_access_codes`, `lock_events` | Locks, codes and events |
| `property_owners.portal_*`, `property_owners.statement_email` | Portal link and monthly statement email |
| `workspaces.finance_inbox_token`, `workspaces.finance_report_schedule` | Forwarding address and report email |
| One live booking-revenue record per reservation (index) | Booking revenue is never recorded twice |

## Code

| File | Contents |
|---|---|
| `shared/finance-reports.ts` | What counts, grouping, months, the management fee (unit-tested) |
| `shared/finance-documents.ts` | Normalising readings, tax maths, issues (unit-tested) |
| `shared/locks.ts` | Windows, codes, validity (unit-tested) |
| `server/finance/reports.ts`, `export.ts`, `report-jobs.ts`, `booking-revenue.ts` | Reports, exports, monthly emails, booking revenue |
| `server/finance/documents.ts`, `document-routes.ts` | Invoice capture and its API |
| `server/holiday-homes/owner-statements.ts`, `owner-portal.ts` | Statements and the portal |
| `server/holiday-homes/locks/` | Smart locks |
| `client/src/pages/FinanceReportsPage.tsx`, `FinanceInvoicesPage.tsx`, `OwnerPortalPage.tsx` | Pages |
| `client/src/components/holiday-homes/OwnerTools.tsx`, `SmartLockCard.tsx` | Owner and lock components |
