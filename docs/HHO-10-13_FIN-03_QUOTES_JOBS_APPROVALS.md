# HHO-10, HHO-11, HHO-13, FIN-03: quotes, the job, expense approvals

From "the guest reported a problem" to "fixed, paid and closed":

```
ticket ─▶ suppliers asked for quotes (HHO-10) ─▶ replies read, reminders, deadline
       ─▶ quotes compared, one recommended (HHO-11) ─▶ approval (PLT-07 / spend rules)
       ─▶ supplier booked: confirmation, visit time to the guest, access, reminders (HHO-13)
       ─▶ done with photos and final cost (invoice) ─▶ guest / host confirms ─▶ closed
```

FIN-03 shows every expense waiting for approval, and the approved ones until they are paid.

| Where | What |
|---|---|
| **Maintenance → (ticket) → Quotes** | Ask suppliers, see their quotes side by side, choose one |
| **Maintenance → (ticket) → The job** | Booked supplier: delivered, confirmed, reminded, done, final cost; "Is it fixed?" |
| **Maintenance → Response times → Quotes and jobs** | Settings |
| **Finance → Expense approvals** | Needs approval / Approved / Invoiced / Paid, bulk approve |
| **/q/&lt;token&gt;** | The supplier's private job page (no login) |

## HHO-10: asking suppliers for quotes

**Who is asked:**
- The best 1–3 matching suppliers that can be reached (WhatsApp or email). Matching is HHO-09: category and area, then preferred and track record.
- Staff can also pick the suppliers themselves.
- **Automatic:** with **Ask for quotes as soon as a ticket opens** on, every new ticket (from a guest, a cleaner or staff) starts a round. Off by default.

**What they get:**
- The problem, category, appliance, **area** (not the address), when it's needed, the number of photos and the reply-by time.
- A **private link** where they can quote, decline or see the photos.
- WhatsApp gets a **Can't take it** button.
- **Never sent:** the guest's name, phone or email. They are removed from the description.

**Reply time** depends on urgency: emergency 30 min, same day 2 h, can wait 24 h. All three can be changed.

**Their replies**, on WhatsApp or the link:

| They write | It becomes |
|---|---|
| "can come at 6pm, 350 AED" | AED 350, today 18:00 (rules) |
| "300, parts extra, tomorrow morning" | AED 300, tomorrow 09:00, parts extra |
| "Three hundred dirhams…" (no number) | Read by the **AI** (marked "read by the AI") |
| A voice note | Transcribed (CHT-01), then read the same way |
| A quote PDF | Kept on the ticket; its text is read by the AI |
| "Sorry, fully booked" / the button | Declined |
| A time but no price | They are asked for the price |
| A new price | Replaces the old quote; the old ledger quote is voided |

- Each quote is also a **FIN-01 quote record**.
- Staff can type in a quote given **by phone** (**Enter quote**).

**Chasing and closing:**
- Suppliers who haven't answered get **one reminder** half-way to the deadline.
- The round closes when **everyone has answered**, or **at the deadline**. Anyone silent becomes "No reply".
- A late reply is kept on the ticket, and the supplier is told the job is already arranged.
- **Stop asking** cancels the round.

**Every message is kept on the ticket**, in both directions (timeline "Supplier"): requests, reminders, replies, photos, the job confirmation and its replies. WhatsApp messages also stay in the inbox thread.

## HHO-11: comparing and choosing

When the round closes, the quotes are ranked by:
- **price** (the cheapest scores best);
- **how soon** they can come: the more urgent the ticket, the more this counts;
- **track record**: rating and completion rate (HHO-09), with preferred suppliers counting for more and expired documents counting against.

The best quote comes with a **one-sentence reason**, e.g. "Lock Pro is the cheapest (AED 300) and is the best rated (★ 4.6)." or "Rapid Fix costs AED 150 more than Cheap Co but can come soonest (today 14:30)."

**The decision:**
- The top 3 go to `requestBooking` (HHO-12), recommended first, with the reason.
- **Under the spend rule's limit** the recommended quote is booked at once.
- **Otherwise** an approval request (PLT-07) goes out: WhatsApp buttons (one per quote), an email link, the Approvals page and Expense approvals.
- **No quotes:** the ticket goes back to triaged and the host is told.

**The host can pick another quote** (**Choose** on the ticket): it approves the waiting request with that option, or asks again with that quote first. Choosing triggers the booking flow, and every other open quote on the ticket is rejected.

## HHO-13: the job

**When a supplier is booked:**
- **They get a confirmation:** job, address, visit time (the time they offered), agreed price and access. It comes with **Confirm / Can't make it** buttons and their job page.
- **Others are told:** suppliers who quoted are thanked; a supplier booked earlier is told the job is off.
- **The guest** (if the ticket came from a conversation) gets the visit time: "…a technician is booked — today 18:00. If that time doesn't suit you, just reply here."
- **Access:**
  - Guest staying: "the guest will let you in".
  - Nobody staying: the property's access details are sent **only** if **Give the booked supplier the access details** is on. Otherwise the host is alerted to arrange access.

**Reminders:** 2 h before the visit, to the supplier and the guest. Not sent if the visit was booked less than 2 h ahead.

**What the supplier says** (WhatsApp, or buttons on their page):

| They say | What happens |
|---|---|
| OK / Confirm | Marked confirmed |
| Can't make it | The host is alerted |
| On my way | The guest is told |
| I'm here / arrived | Ticket in progress (guest told) |
| Done (+ photos, "final 380") | Resolved; photos kept on the ticket; the final cost becomes their **invoice** on the approved expense |

A final cost above the approved amount is flagged.

**Closing:**
- **The guest is asked** "Is everything working now? Reply YES…":
  - **YES** closes the ticket, recorded as the guest's confirmation;
  - "still not working" reopens it to triaged and alerts the host.
- **No guest to ask:** the host confirms on the ticket (**Confirm fixed / Still broken**).
- **Timeout:** a resolved ticket closes by itself after **24 h** (setting) if nobody reports a problem.

## FIN-03: Expense approvals (Finance → Expense approvals)

| Column | What |
|---|---|
| Needs approval | Pending approval requests about money (supplier bookings, expense approvals…) and open quotes nobody was asked about |
| Approved | Approved expenses not invoiced yet |
| Invoiced | With an unpaid invoice |
| Paid | Paid in the last 30 days |

- **Approve:** one at a time, choosing the option where there are several (the recommended one is first).
- **Bulk approve:** tick several. Each is approved only if it is **within the bulk limit** set on the page (owner only; empty = no limit). Larger ones can't be ticked, and are skipped with the reason.
- **Team members** need the **Approvals** permission to approve here.
- Every approval is recorded with who made it.

## Settings (Maintenance → Response times → Quotes and jobs)

`holiday_homes.supplierQuotes`:

| Field | Meaning |
|---|---|
| `auto` | Ask for quotes as soon as a ticket opens. |
| `suppliers` | How many to ask, 1–3. |
| `replyMinutes` | Per urgency. |
| `remind` | Send the half-way reminder. |
| `shareAccess` | Send access details when nobody is staying. |
| `closeAfterHours` | When a resolved ticket closes by itself. |

FIN-03: `workspaces.bulk_approve_limit`.

## WhatsApp 24-hour rule

As in HHO-12: free-form WhatsApp reaches a supplier only within 24 h of their last message to the business. Otherwise:
- **Email** is used, with the link.
- If neither works, the request is "Not delivered" and the ticket says to call them. Staff can type in the quote they give by phone.
- Approved WhatsApp templates for suppliers are a follow-up.

## API

**Under `/api/holiday-homes`:**

| Endpoint | Purpose |
|---|---|
| `GET POST /tickets/:id/quotes` | Round, requests ranked, recommendation / ask `{ supplierIds?, count?, replyMinutes?, timeWindow? }` |
| `POST /tickets/:id/quotes/cancel` | Stop asking |
| `POST /tickets/:id/quotes/:reqId` | Phone quote `{ amount, earliestAt?, earliestText?, inclusions?, warranty?, validDays?, notes? }` or `{ decline: true }` |
| `POST /tickets/:id/quotes/:reqId/choose` | The host picks this quote |
| `POST /tickets/:id/fixed` | `{ fixed: true }` closes; `{ fixed: false, note }` reopens |
| `GET /tickets/:id/files/:fileId` | A file the supplier sent |
| `GET /tickets/:id` | Also `quotes` and `job` |

**The supplier's page, `/api/public/supplier-jobs/:token`** (no login, rate limited):

| Endpoint | Purpose |
|---|---|
| `GET` | The page |
| `GET /photos/:i` | The guest's photos |
| `POST /quote` | `{ amount, earliestLocal, … }` or `{ decline }` |
| `POST /job` | `{ action: confirm \| cant_make_it \| on_way \| started \| done, amount? }` |
| `POST /files` | Upload a file |

**Under `/api/finance`:**

| Endpoint | Purpose |
|---|---|
| `GET /approvals` | The four columns |
| `POST /approvals/approve` | `{ kind: request \| quote, id, optionId? }` |
| `POST /approvals/bulk` | `{ items }` |
| `PUT /approvals/settings` | `{ bulkApproveLimit }` |

**AI (MCP):**
- `get_ticket_quotes` (`maintenance:read`);
- `request_supplier_quotes` (`maintenance:write`, new scope). Both are in the approvals catalogue.

## Code and data

| File | Contents |
|---|---|
| `shared/maintenance-quotes.ts` | Reading replies (price, time, inclusions, warranty, validity, decline), job replies, ranking and the reason. Pure, unit-tested. |
| `server/holiday-homes/maintenance/quotes.ts` | Rounds, quotes, closing, choosing, reminders, automatic start. |
| `server/holiday-homes/maintenance/supplier-messages.ts` | Sending to suppliers (recorded on the ticket), links, ticket files. |
| `server/holiday-homes/maintenance/supplier-inbound.ts` | Supplier WhatsApp messages (rules, then the AI; PDFs). |
| `server/holiday-homes/maintenance/supplier-link.ts` | The supplier's page API. |
| `server/holiday-homes/maintenance/job.ts` | Booking confirmation, access, replies, final cost, "is it fixed?", reminders, auto-close. |
| `server/finance/approvals.ts` | FIN-03. |
| `client/src/components/holiday-homes/TicketQuotes.tsx` | Quotes card, Job card, supplier files. |
| `client/src/pages/SupplierJobPage.tsx` | `/q/:token`. |
| `client/src/pages/ExpenseApprovalsPage.tsx` | `/app/finance/approvals`. |

Migration `0042`:
- `maintenance_quote_rounds`;
- `maintenance_supplier_requests`;
- ticket `files` and `fix_check_at`;
- `workspaces.bulk_approve_limit`.

**Changed behaviour:**
- The booked supplier's message is now the fuller "Job confirmed — …" (was "New job from …").
- Resolved tickets close by themselves after 24 h with no complaint.
