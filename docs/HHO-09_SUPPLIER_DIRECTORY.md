# HHO-09: Supplier directory

Plumbers, AC technicians, locksmiths, cleaners and everyone else who fixes things at your properties.

| Where | What |
|---|---|
| **Maintenance → Suppliers** | The list |
| **Maintenance → Suppliers → (name)** | One supplier's page |
| **Import CSV** | Add many at once |

## What a supplier has

| Field | Notes |
|---|---|
| Company, contact person | |
| WhatsApp / phone / email | At least one, so jobs can be sent. Numbers are stored in international format. |
| **Categories** | AC / heating, Wi-Fi, plumbing, electrical, appliance, door / access, cleaning, pest, other. |
| **Service areas** | Cities or areas, e.g. "Dubai Marina, JBR". Empty = **all areas**. |
| Working hours | Days and from–to. Empty = any time. |
| Call-out fee, typical rates, payment terms | Free text for rates and terms (e.g. "AED 150 / hour", "on completion"). |
| Preferred | Suggested first. |
| Documents | Trade licence, insurance, certificate, contract, other. A PDF or photo, with an optional **expiry date**. Stored privately (`data/suppliers`, `SUPPLIER_FILES_DIR`). |

Documents expired, or expiring within 30 days, are flagged on the list, on the supplier page and in suggestions.

## Who is suggested for a job

A supplier fits a ticket only if:
- they do the ticket's **category**, and
- they **serve the property's area**: one of their areas is the property's city or appears in its address. This is the same rule as field staff (OPS-02).

Archived suppliers never fit.

**Ranking:**
1. No expired documents.
2. Preferred.
3. Rating.
4. Completion rate.
5. Quicker arrival.
6. Name.

Each match comes with its **reasons**, e.g. "Does AC / heating · Serves Dubai Marina · Preferred · ★ 4.5 from 2 rated jobs · arrives in ~1 h". Each also comes with **warnings**, e.g. "Insurance expired 2026-10-31", "Closed now (Open 08:00–18:00)", "Phone only: call them to book".

Suppliers that don't fit are listed separately, each with why, e.g. "Doesn't serve Dubai Marina (serves Abu Dhabi)".

**Used by:**
- **Book supplier** on a ticket: matches first, best first, with reasons. Others stay selectable, labelled with why they don't fit, because the host may know better.
- **The AI**: MCP tool `suggest_suppliers` (scope `maintenance:read`). It returns only fitting suppliers, plus the unsuitable ones with why. It's in the approvals catalogue (PLT-07) like every AI tool. HHO-10 (quote requests) builds on it.
- **Overdue escalations** (HHO-08): "Book a supplier — e.g. …" names the best match, or says no supplier serves that property.

## Performance stats (updated from completed jobs)

Stats are computed from the account's tickets, ledger and ratings every time they're read, so they're always up to date.

| Stat | How it's counted |
|---|---|
| Jobs / completed / cancelled | Tickets booked with them (resolved, verified or closed = completed). |
| Completion rate | completed ÷ (completed + cancelled). |
| Time to arrive | Booked → work started, average. |
| Time to fix | Booked → resolved, average. |
| Quote acceptance | Their quotes approved ÷ quotes decided. |
| Average cost | Per completed job: invoiced, else approved (FIN-01). |
| Rating | The host rates each resolved job 1–5 on the ticket page ("How did … do?"); the average. |

## CSV import

1. Choose a CSV with a header row. Common column names are understood:
   - Company, Contact, WhatsApp, Phone, Email;
   - Categories (names like "Plumbing", "AC", "Locksmith", separated by `;`);
   - Areas (`;` or `,`);
   - Callout fee ("AED 120" works), Currency, Preferred (yes / no), Typical rates, Payment terms, Notes.
2. **Check first.** The page shows each row as new / update / problem, with the reason: unknown category, no contact, same company twice, a fee that isn't a number.
3. **Import.** A supplier already in your list (same name, WhatsApp, phone or email) is **updated, not duplicated**:
   - blank cells keep what's saved;
   - categories and areas are added to the existing ones.

At most 1,000 rows per import.

## API

`/api/holiday-homes`:

| Endpoint | Purpose |
|---|---|
| `GET /suppliers` | List, each with `stats` and `documentAlerts`. |
| `GET /suppliers/:id` | Detail, plus recent `jobs`. |
| `POST /suppliers`, `PUT /suppliers/:id` | Body includes `serviceAreas`, `workingHours`, `typicalRates`, `paymentTerms`. |
| `GET /suppliers/match?ticketId=` (or `?category=&propertyId=`) | `{ property, matches[], others[] }`. |
| `POST /suppliers/import { rows, dryRun }` | Check or import CSV rows. |
| `GET POST /suppliers/:id/documents`, `GET DELETE /suppliers/:id/documents/:docId` | Multipart `file` + `kind`, `expiresOn`. |
| `POST /tickets/:id/rate { rating 1–5, note? }` | Once the ticket is resolved and has a supplier. |

## Code and data

| File | Contents |
|---|---|
| `shared/suppliers.ts` | Fit, ranking, reasons, opening hours, document state, CSV row parsing. Pure, unit-tested. |
| `server/holiday-homes/maintenance/suppliers.ts` | Directory and import. |
| `supplier-stats.ts` | Performance. |
| `supplier-match.ts` | Matching. |
| `supplier-documents.ts` | Documents. |
| `server/mcp/tools/maintenance.ts` | The AI tool. |
| `client/src/pages/SupplierDetailPage.tsx` | The supplier page. |
| Suppliers tab | In `client/src/pages/MaintenancePage.tsx`. |

Migrations:
- `0040`: `service_areas`, `working_hours`, `typical_rates`, `payment_terms`; `supplier_documents`; ticket `supplier_rating`. The old free-text `service_area` is copied into `service_areas`.
- `0041`: drops `service_area`.
