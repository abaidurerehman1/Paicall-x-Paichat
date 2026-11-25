# HHO-07 / HHO-12 — Guest issue triage, maintenance tickets, host approvals

Page: **Maintenance** (`/app/maintenance`, ticket page `/app/maintenance/:id`), in the Holiday homes module.
Settings: Properties → Guest messages → "Problems guests report".

These cards needed parts of later cards. Their **core** is built here so the later cards extend it instead of replacing it:

| Later card | Built here | Left for that card |
|---|---|---|
| HHO-08 tickets | `maintenance_tickets` (all statuses, links to property / reservation / conversation / supplier), timeline `maintenance_ticket_events`, staff tickets, status changes | SLA per urgency and overdue alerts, quotes, tasks, invoices |
| HHO-09 suppliers | `suppliers` (contact, WhatsApp, email, trades, area, call-out fee, preferred), linked to unified contacts | ratings, stats, documents, CSV import |
| FIN-01 ledger | Done in FIN-01: bookings are quotes and approved expenses in `finance_records` (docs/FIN-01_FINANCE_LEDGER.md) | owner statements |

## HHO-07 — Guest issue detection and triage

Flow for each new guest message (PMS / Airbnb via Hostaway, and WhatsApp when the number matches a current stay), **before the AI answers** — `server/holiday-homes/issues/triage.ts`:

1. **Classify** (`issues/classify.ts`, rule based, unit-tested): category (AC, Wi-Fi, plumbing, electrical, appliance, door/access, cleaning, pest), urgency (emergency / same day / can wait), safety flags (water leak, gas, fire, sparks, carbon monoxide, injury, locked out at night). A question ("how do I use the dishwasher?") is not a problem and goes to the AI.
2. **Wi-Fi and AC**: troubleshooting steps first, using the property's own Wi-Fi name/password and appliance notes (`issues/troubleshoot.ts`). "Works now" closes it; "still not working" opens the ticket.
3. **Everything else**: a ticket at once, with the guest's recent messages, photos, the property's matching appliance (brand, model, notes) and links to property, reservation and conversation. The guest is told it is reported (ticket number).
4. **Emergencies**: dashboard alert (banner), email and WhatsApp to the host at once, logged on the ticket with timing; the guest gets safety advice (turn off the water, leave if gas, …).
5. **Same problem again**: added to the open ticket, no duplicate (an emergency upgrades it).
6. **Status updates**: when the ticket is scheduled (with timing), in progress, resolved or cancelled, the guest is told in the same conversation. Staff can also message the guest from the ticket.

Tickets and alerts are created even when the AI is off or staff handle the conversation; the guest is answered automatically only when "Answer the guest" is on and staff haven't taken over.

## HHO-12 — Host approval of expenses and decisions

`server/holiday-homes/maintenance/booking.ts` and `spend-rules.ts`, on top of the PLT-07 approvals engine:

- **Book supplier** on a ticket: 1–3 suppliers with prices, the first recommended. Each option is recorded at once as a quote in the finance ledger (FIN-01).
- **Spend rules** (Maintenance → Spend rules): per account, owner or property, optionally per category. The most specific rule wins. Under the rule's limit the booking **goes ahead without asking** and is recorded as "approved by rule" (audit log `auto_approved`).
- Otherwise an **approval request** (action `maintenance.book_supplier`): WhatsApp reply buttons (one per option + Reject, labels ≤ 20 characters), email link and the Approvals page, with the issue, options, recommended choice, cost and deadline.
- **Approvers in order**: the account owner, a team member, or the **property's owner** (new approver type: approves by WhatsApp from the phone on their owner record, or by email link). No answer before the timeout → the **backup approver** (the engine's escalation); after that, expired.
- **On approval** the engine runs the booking exactly once: chosen supplier booked, the job sent to them (WhatsApp, else email; if neither works the ticket says "call them" and you are notified), ticket scheduled, guest told. The chosen quote is approved and the ledger adds the approved expense; the other quotes are rejected. Rejected / expired → the quotes are marked so, ticket back to triaged.

PLT-07 changes (backward compatible): property-owner approvers, per-request approvers / timeout, `registerOutcomeListener` for rejected / expired requests, the new catalogue action.

## WhatsApp 24-hour rule (important)

Meta only delivers free-form WhatsApp messages to someone who wrote to the business number in the last 24 hours. Host alerts, owner approval buttons and supplier jobs therefore reach WhatsApp only inside that window; outside it the existing service refuses the send and the other channels carry it (dashboard + email for alerts and approvals, email for supplier jobs, plus a "call them" note). Removing this limit needs **approved WhatsApp message templates** (e.g. `maintenance_alert`, `approval_request` with quick-reply buttons, `supplier_job`) — a follow-up once the templates are approved in Meta.

## Data

Migrations `0026_hho_issues_approvals.sql` (6 tables), `0027_hho_suppliers_contacts.sql` (suppliers ↔ unified contacts trigger).

## Tests

- Unit `server/tests/guest-issues.test.ts`: classifier (faults, Wi-Fi/AC, emergencies incl. night lockout, questions not issues), follow-up detection, troubleshooting text, spend-rule choice.
- End to end (fake Hostaway, fake WhatsApp Graph API, fake OpenAI): 60 checks — every acceptance item of both cards, host alert ≈ 0.1 s, one-tap approval by the property owner from WhatsApp, forged taps ignored, escalation to the backup approver, rejection, quotes and approved expenses in the ledger, isolation between accounts.
- Browser: 11 checks (suppliers, spend rules, tickets, auto-approved and approval bookings, the ledger, settings, phone width).
- Regression: PLT-07 54/54, unit 209/209, UI 58. The older HHO-02–04 85/85 claim referred to a fake Hostaway suite that is not present in this snapshot; don't rely on it.
