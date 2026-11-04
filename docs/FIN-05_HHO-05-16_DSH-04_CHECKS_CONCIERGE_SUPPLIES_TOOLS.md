# FIN-05, HHO-05, HHO-16, DSH-04: finance checks, guest concierge, supplies, AI tools

| Card | Where |
|---|---|
| FIN-05: finance checks | **Finance → Checks** (`/app/finance/checks`) |
| HHO-05: guest concierge | **Properties → Concierge** (settings + outbox) |
| HHO-16: supplies | **Properties → (property) → Supplies**; cleaners on their task page (`/t/<token>`) |
| DSH-04: AI tools | MCP / API keys (see `docs/MCP_SERVER.md` → "Tools for the business modules") |

## FIN-05: finance checks

Every hour (and on **Check now**), rules run over the ledger. Each problem becomes one flag with a link to look at. The rules are in `shared/finance-checks.ts` and are unit-tested.

| Rule | When it flags | Link |
|---|---|---|
| Job done, no invoice | Ticket resolved, or task done, **7 days** ago (setting) and its approved cost has no invoice | The approved cost |
| Possible duplicate | Two cost invoices from the same supplier with the same total within **3 days** (setting), or with the same invoice number. One flag per pair. | The newer invoice |
| Overdue | An invoice past its due date and not fully paid: a bill you owe, or money owed to you | The invoice |
| Invoice ≠ approved | The invoices on an approved cost don't add up to it (a deposit + final invoice that match are fine) | The latest invoice |
| Over budget | This month's costs above a monthly budget (whole account, a property and/or a category) | Reports |

**What happens to a flag**

| Situation | Result |
|---|---|
| New problem | **Open** flag |
| A person fixes it | **Resolve** (note optional) |
| Not a problem | **Dismiss** (note required) |
| Checks run again later | Resolved / dismissed flags are kept as they are |
| The problem goes away (e.g. the bill is paid) | The open flag resolves by itself ("No longer applies") |
| The same problem comes back | That flag opens again |

**Daily digest.** Once a day, if anything is open, you get a notification and an email with the count per rule and the list (can be switched off).

## HHO-05: guest concierge

Off by default. When on, it handles routine guest communication. Every message also appears in the inbox, in the guest's conversation.

**Scheduled messages**

Each message goes once per confirmed booking, at the property's local time, from editable templates filled with the property's details:

| Message | When (default) |
|---|---|
| Booking confirmation | When the booking comes in (only bookings made after the concierge was switched on) |
| Before arrival | 3 days before, 10:00 |
| Check-in instructions | Arrival day, 09:00 — with the door code (HHO-14) or the access details, Wi-Fi and check-in instructions; a last-minute booking still gets them |
| Mid-stay check | Stays of 3+ nights, in the middle, 11:00 |
| Check-out reminder | Evening before, 18:00 |
| Review request | Day after check-out, 12:00 |

- **Missing details:** a line whose details are missing is left out (no "Wi-Fi:  / ").
- **Missed times:** a message more than a day late is not sent.

**How messages reach the guest**

| In order | Channel |
|---|---|
| 1 | The booking's platform conversation (Airbnb / Booking.com via Hostaway). A platform booking waits up to 2 h for it. |
| 2 | The guest's WhatsApp thread |
| 3 | Email |

If the guest has written in another language, scheduled messages are translated into it.

**Replies, before the AI**

| Guest asks | What happens |
|---|---|
| "What's the Wi-Fi password?" | Answered from the property's own data, when access may be shared (from `shareAccessDays` before arrival). Before that, the guest is told the details come on arrival day. |
| Early check-in, late check-out, a discount, a refund, extra guests, pets, an event, changing dates | **Escalated, never promised.** The guest is told the host will reply. The host is alerted, and the conversation is handed to a person. |

- **The AI's own replies** are told the same rule and to reply in the guest's language.
- **When a person has taken over a conversation**, the concierge stays quiet.

**Approval mode** (on by default, for new hosts). Scheduled messages and the AI's replies wait in the **Outbox**. The host edits and sends them, or rejects them.

**Channels.** Booking platforms (PMS), WhatsApp and email. SMS is not used yet for guests.

## HHO-16: supplies

- **Per property:** each item (toilet paper, coffee pods, towels …) has a category, unit, **par level** (full stock), **reorder level**, stock on hand and unit cost.
- **Cleaners** see the property's supplies on their task page (turnover, cleaning and inspection tasks) and report **how many they used**. Stock never goes below zero. The host can also count stock.
- **Low stock** (at or below the reorder level) opens **one "Restock supplies" task per property**:
  - one checklist line per item: "Toilet paper: bring 9 rolls (3 left, par 12)";
  - items that run low later are added to the same task.
- **Record restock**, with quantities and the total cost (or the unit costs):
  - stock goes up;
  - the cost becomes an **expense on the property** (category "Consumables"), so it appears in Reports and owner statements;
  - the restock task is completed once nothing is low.
- **History:** every change is kept: who, what, how many, and the stock after.

## DSH-04: AI tools for the new modules

New MCP tools:

| Area | Tools |
|---|---|
| Properties and bookings | `list_properties`, `get_property`, `list_reservations`, `get_reservation`, `create_reservation`, `cancel_reservation` |
| Supplies | `list_supplies`, `report_supply_usage`, `record_restock` |
| Tickets and suppliers | `list_tickets`, `get_ticket`, `create_ticket`, `update_ticket_status`, `list_suppliers`, `book_supplier`, `choose_quote` |
| Finance | `list_finance_records`, `get_finance_record`, `finance_report`, `list_finance_flags`, `resolve_finance_flag`, `create_finance_record` |
| Conversations | `list_conversations`, `get_conversation`, `send_message` |
| Other | `update_contact`, `list_pending_approvals` |

Together with the earlier task, quote and supplier tools, that makes **81 tools**.

**Scopes.** New scopes, now also accepted when creating API keys:
- `properties:read` / `properties:write`
- `finance:read` / `finance:write`
- `conversations:read` / `conversations:write`
- `tasks:read` / `tasks:write` (were missing from the server's list)
- `maintenance:read` / `maintenance:write` (were missing from the server's list)

**Risk.**
- Reads are low risk.
- Changes are medium.
- Money, messages to customers and cancelling are **high**: they **need approval by default** when an AI calls them (PLT-07 catalogue). The owner can change this per tool.

**Not yet available:** prospecting, contact lists and sequences don't exist as modules yet (PRO / CAL-04 / CMP-04).

## API

**Under `/api/finance`:**
- `GET /checks?status=open|resolved|dismissed|all`
- `POST /checks/run`
- `POST /checks/:id/resolve` `{ note? }`, `/dismiss` `{ note }`, `/reopen`
- `GET PUT /checks/settings`
- `GET POST DELETE /checks/budgets(/:id)`

**Under `/api/holiday-homes`:**
- `GET /concierge/outbox`, `POST /concierge/outbox/:id/send` `{ body? }`, `/reject`
- `GET /concierge/preview?reservationId&kind`
- `GET POST /properties/:id/supplies`, `PUT DELETE /supplies/:id`, `POST /supplies/:id/count`
- `POST /properties/:id/supplies/usage`, `/restock`

**Public:**
- `POST /api/public/tasks/:token/supplies` `{ items: [{ supplyId, quantity }] }`

## Data

Migration `0044`:

| Table / column | Purpose |
|---|---|
| `finance_flags` | One per problem, kept with its status and note |
| `finance_budgets` | Monthly budgets |
| `property_supplies` | Supplies per property |
| `supply_movements` | Every stock change |
| `guest_message_outbox` | Scheduled messages (one of each kind per booking) and held AI replies |
| `properties.restock_task_id` | The property's open restock task |
| `workspaces.finance_check_settings` | Check settings |

## Code

| File | Contents |
|---|---|
| `shared/finance-checks.ts` | The check rules (unit-tested) |
| `shared/concierge.ts` | Message timing, templates, out-of-policy requests, Wi-Fi questions, language check (unit-tested) |
| `server/finance/checks.ts` | Checks, flags, budgets, digest |
| `server/holiday-homes/concierge.ts` | The concierge |
| `server/holiday-homes/supplies.ts` | Supplies |
| `server/mcp/tools/holiday-homes.ts`, `finance.ts`, `conversations.ts` | New AI tools; ticket and supplier tools added to `maintenance.ts`; `list_pending_approvals` in `approvals.ts`; `update_contact` in `contacts.ts` |
| `client/src/pages/FinanceChecksPage.tsx` | Checks page |
| `client/src/components/holiday-homes/ConciergeTab.tsx`, `SuppliesCard.tsx` | Concierge tab and Supplies card |
| `client/src/pages/TaskLinkPage.tsx` | Supplies section on the cleaner's page |

**Changed behaviour:** high-risk AI tools that already existed now also need approval by default when an AI calls them:
- `delete_agent`, `delete_campaign`, `delete_flow`, `delete_form`, `delete_webhook`;
- `buy_phone_number`, `test_call_campaign`.
