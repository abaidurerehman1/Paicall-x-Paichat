# HHO-08: Maintenance ticket lifecycle

A maintenance ticket follows one issue from the report to the fix.

**Statuses:**

    reported → triaged → quoting (getting quotes) → awaiting approval → scheduled → in progress → resolved → verified → closed
    (+ cancelled from any open status)

HHO-08 completes the ticket with three things:
- its full history, with who did what;
- every status change logged with who or what made it;
- response-time limits with escalation of overdue tickets.

Tickets come from guests' messages (HHO-07), cleaners' damage reports (HHO-15) or staff. Supplier booking with approvals is HHO-12; costs are in the FIN-01 ledger.

## Full history (ticket page → History)

One list, oldest first. Each line shows when, what, and **who or what** did it.

| What | Where it comes from | Shown as |
|---|---|---|
| Guest messages | The guest's conversation around the ticket | The guest's name |
| Replies | The guest's conversation | AI / Staff |
| Ticket opened | Ticket events | "AI" when from a guest message |
| Status changes, notes, updates sent to the guest, approvals, supplier booking, escalations | Ticket events | Who did each |
| Quotes, the approved expense, invoices, payments, and their changes (approved, rejected, paid…) | FIN-01 audit trail | Who did each; links to the ledger record |
| Linked tasks (made / completed) | OPS-01 | Links to the task |
| The technician visit | The ticket's booked time | Planned / happened |

- Updates the ticket sends to the guest appear once, not again as conversation messages.
- The **Costs** card adds the totals:

| Total | Meaning |
|---|---|
| Quotes | How many, and lowest – highest |
| Approved | The approved expense |
| Invoiced | The supplier's invoices |
| Paid | Payments received |
| **Final cost** | The invoiced amount, else the approved one |
| Status line | "still to pay", or "Paid in full" |

## Who changed the status

Every status change goes through one function, `changeStatus` in `server/holiday-homes/maintenance/tickets.ts`, whether it comes from:
- the app (owner or team member);
- a supplier booking;
- an approval: approved, rejected, or expired.

Each change is a "status" event with **from**, **to**, an optional note, the actor (type and id) and the actor's **name at the time** (new column `actor_label`). Examples:

| Change | Recorded as |
|---|---|
| Owner changes status | "Status: triaged → awaiting approval — approval requested for AED 350" · *Aisha Host* |
| Property owner approves on WhatsApp | "Status: awaiting approval → scheduled — Cool Fix booked" · *Owner: Omar Haddad (WhatsApp)* |
| Owner rejects | "Status: awaiting approval → triaged — booking rejected" · *Owner: Omar Haddad (WhatsApp)* |
| Nobody approves in time | *Approval expired* |
| Auto-approved under the spend limit | The person who booked |

- Changes are applied only if the ticket hasn't changed meanwhile, so two simultaneous changes can't overwrite each other silently.
- Reopening a resolved ticket clears its resolved time.

## Response times and escalation (Maintenance → Response times)

Limits per urgency, counted from when the ticket opened:

| Urgency | Fix arranged within | Resolved within |
|---|---|---|
| Emergency | 1 h | 6 h |
| Same day | 4 h | 24 h |
| Can wait | 2 days | 7 days |

A booked visit that hasn't started **2 h** after its time is also overdue. All values are editable; the time to resolve must be at least the time to arrange. Escalation can be switched off.

**Stages:**
- **Fix arranged:** a supplier is booked (scheduled or later).
- **Visit:** the visit happened (in progress or later).
- **Resolved:** resolved, verified or closed.

**When a stage is overdue** (a job runs every minute):
- The host or coordinator gets it on **WhatsApp** (the coordinator number, else the approvals number) and **in the app**, with the **next step**. The next step depends on where the ticket is stuck:
  - "Book a supplier — e.g. Cool Fix (preferred)";
  - "remind the approver";
  - "call Cool Fix (+…)";
  - "ask for an update".
- The escalation is on the ticket's history, by *Response-time watch*.
- **Once per stage.** If it's still overdue one more limit later, a second alert says **"Still overdue"**. A ticket first noticed that late gets one message, not two. This is recorded in `maintenance_ticket_escalations`, so two servers never double-send.
- The tickets list shows each ticket's state: On track / Due soon / **Overdue: <stage>** / Met / Resolved late. The ticket page shows each deadline and how late it is.

## API

| Endpoint | Returns / does |
|---|---|
| `GET /api/holiday-homes/tickets` | Each row includes `sla: { state, overdue[] }`. |
| `GET /api/holiday-homes/tickets/:id` | Also `history` (items with `actor`), `cost` (per currency) and `sla` (deadlines, open stages, overdue with level, state). |
| `PUT /api/holiday-homes/settings` | `{ maintenanceSla: { enabled, visitGraceMinutes, limits: { emergency \| same_day \| can_wait: { scheduleMinutes, resolveMinutes } } } }`. |

## Code and data

| File | Contents |
|---|---|
| `server/holiday-homes/maintenance/history.ts` | The merged history and `costOf`. |
| `server/holiday-homes/maintenance/sla.ts` | The escalation job and next steps. |
| `shared/maintenance-sla.ts` | Limits, stages, levels, state. Pure, unit-tested. |
| `client/src/components/holiday-homes/TicketHistory.tsx` | History list, cost summary, response-time badge and panel. |

Migration `0039`:
- `maintenance_ticket_events.actor_label`;
- `maintenance_ticket_escalations`.

Older events without a stored name show the actor type ("Owner", "AI", "Automatic").
