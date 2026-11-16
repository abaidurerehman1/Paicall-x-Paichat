# Team roles: Finance, Holiday homes and Prospecting

Team roles (Settings → Team) now have three more sections. Before, these modules had no section, and the
rule "a path without a section may be read" let **every team member read them, whatever their role**: the ledger,
invoices, reports, properties, owners, reservations, maintenance tickets, suppliers and prospects.

| Section | Subsection | Covers (API) |
|---|---|---|
| Finance | Ledger, invoices, reports, checks & accounting sync | `/api/finance/*` (records, documents, reports, checks, lookups), `/api/finance-sync/*` |
| Holiday homes | Properties, owners, reservations, guests & supplies | `/api/holiday-homes/*` (properties, owners, reservations, operations calendar, concierge, supplies, locks, iCal, settings) |
| Holiday homes | Maintenance tickets, suppliers & spend rules | `/api/holiday-homes/tickets`, `/suppliers`, `/spend-rules` |
| Prospecting | Prospect searches, research & outreach | `/api/prospecting/*` |

Unchanged: approving expenses (`/api/finance/approvals`) stays under **Approvals**, and its settings under **Settings**.

## What follows the role

- **Pages and API**: refused (403) without the section; see / create / edit / delete as ticked.
- **Team member's menu**: Ledger, Invoices, Reports, Checks (Finance); Operations calendar, Properties, Reservations
  (Properties); Maintenance (Maintenance); Prospecting; Expense approvals (Approvals).
- **Search, Needs attention, dashboard widgets**: properties and reservations need Properties; tickets, suppliers and
  guest emergencies need Maintenance; invoices and finance checks need Finance.
- **Assistant**: its finance, property and maintenance tools are only offered when the role has the section.

## Existing roles (migration `0066`)

| Built-in role | New sections |
|---|---|
| Team Admin | everything |
| Manager | see, create, edit |
| Viewer | see |
| Agent | nothing |

**Custom roles get nothing**: the owner ticks the sections on each role that needs them. Team members on custom
roles lose access to these pages until then, which is the point of the change.

## Deploy

`npm run db:migrate:dist` (applies `0066_team_sections_finance_homes_prospecting`), then restart the app.

## Tests

- Unit: `server/tests/team-sections.test.ts` (catalog, path → section, Finance vs Approvals, properties vs
  maintenance, built-in role levels).
- End to end (local): `tests/e2e/team-sections-e2e.mjs`.
