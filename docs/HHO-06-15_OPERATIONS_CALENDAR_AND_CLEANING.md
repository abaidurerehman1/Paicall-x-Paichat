# HHO-06 / HHO-15: Operations calendar and cleaning automation

The clean between two stays, from checkout to "ready", with as little manual work as possible.

**Settings:** **Properties → Turnovers**.

| Setting | Default |
|---|---|
| Fixed cleaner, or the best available cleaner automatically | Auto-assign on |
| Checklist | — |
| Photos required before Done | 2 |
| Inspection after each clean, with an optional fixed inspector | On |
| Alert this many hours before check-in | 3 |

Accounts that saved turnover settings before keep their saved values; fields they never had get the defaults.

## HHO-06: Operations calendar (`/app/operations`)

Open it with **Operations → Operations calendar**. It refreshes every 15 seconds, so it follows cleaners as they work.

| View | Shows |
|---|---|
| **Today** | Each property with something happening today: departures and arrivals (guest, own time, number of guests), and the turnover clean (cleaner, state, checklist x/y, photos, ready-by time, inspection with inspector). Flags: **same-day turnover**, **late checkout**, **early check-in**. Counts at the top. |
| **Week** | Properties × 7 days, with previous / next week. Check-outs and check-ins with times, the clean (coloured by state, cleaner's name), same-day cells highlighted, occupied nights shaded, free nights and **short gaps** (≤ 2 nights). |
| **Status board** | Every property's live status and how long it's been in it, its current clean, and the next arrival. Late or at-risk cleans come first, with a warning. |

**Guest times:**
- A booking can carry the guest's own **arrival time** (early check-in) and **departure time** (late checkout). Both are optional fields on the booking form, and an incoming value from a PMS / iCal is kept.
- A late checkout moves the clean's due time.
- An early check-in brings its ready-by deadline forward and sets when the property counts as occupied.

**Property status:**

    occupied → needs cleaning → cleaning → inspecting → ready → occupied
               (checkout)       (clean     (clean done)  (inspection
                                 started)                  passed)

- **Ready only when cleaned and inspected.**
  - When the clean is completed, an **inspection task** is made. It goes to the inspector in settings, else the best available inspector (inspection skill, area, hours), else the owner. It has its own checklist and the same ready-by time.
  - The property turns **ready** only when that inspection is completed.
  - Setting a property to "ready" by hand is refused while its clean (once due) or inspection is open.
- **Inspection finds a problem** (Problem on WhatsApp / the app):
  - The clean is reopened for the cleaner, and the cleaner is told what to fix on WhatsApp. The property goes back to "cleaning".
  - When the cleaner finishes again, the same inspection is asked again and the inspector is told.
- **Inspection switched off:** a completed clean makes the property ready.
- **Guests arriving while it's still being cleaned:** the property becomes "occupied".
- Occupied / blocked / maintenance are never overridden by cleaning.

## HHO-15: Cleaning and turnover automation

**Every checkout gets a clean, assigned automatically.**
- A turnover task is made for each checkout (OPS-01). It goes to the best available cleaner: cleaning skill, covers the area, working and not on leave at that time.
- Turnovers without a cleaner are tried again on every booking change and every 5 minutes.
- If none is found within a day of checkout, the host is told once on WhatsApp and in the app, with up to two people to pick by **one tap**.

**Done on WhatsApp, with photos.**
- The cleaner accepts / starts / finishes with the WhatsApp buttons (OPS-03), the task link or the staff app (OPS-05).
- **Done needs the photos** (default 2): "Almost there! Please send 2 more photos…". Photos sent on WhatsApp are kept on the task.
- The staff app shows "Send N more photos before Done" and counts photos still waiting for signal.
- The office can still complete a clean by hand.

**Damage / missing items → maintenance ticket.**
- On WhatsApp, a message starting with "Broken …", "Damage …", "Missing …" or "Stolen …" during a clean or inspection opens a ticket (HHO-08) for the property and stay. For example, "Broken lamp in the bedroom" becomes ticket "Damage: lamp in the bedroom".
- In the staff app it's the **Report damage or a missing item** button. A retry doesn't open a second ticket.
- The cleaner gets a confirmation; the host gets an app notification; the task history shows it.

**Not done 3 hours before check-in.**
- The host is alerted on WhatsApp and in the app. The alert includes the **suggested backup cleaner**: the best available cleaner who isn't already on it, with the reason (skill, area, hours).
- WhatsApp buttons **"Give to <name>"** hand the clean over in one tap. Only taps from the coordinator's number count.
- The backup gets the task on WhatsApp, the previous cleaner is told, and the host gets a confirmation.
- Other tasks keep OPS-04's general deadline alert.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/holiday-homes/operations?from=YYYY-MM-DD&days=1..14` | `{ timeZone, today, from, to, properties, stays, turnovers, alertMinutes, inspectionRequired, photosRequired }`. Read with `shared/operations.ts`. |
| `POST /api/holiday-homes/reservations` (and `PATCH`) | Now take `arrivalTime` / `departureTime` (HH:MM, optional). |
| `POST /api/public/staff-app/:token/tasks/:id/report` | `{ text, clientId }`: damage / missing report from the staff app. |
| WhatsApp button `tbk:<taskId>:<staffId>` | The host's "Give to <name>". |

## Code and data

| File | Contents |
|---|---|
| `server/holiday-homes/cleaning.ts` | Status following the clean, inspection, send-back, damage reports, no-cleaner and at-risk alerts, the backup button. |
| `server/holiday-homes/cleaning-rules.ts` | Photos required before Done. |
| `server/holiday-homes/operations.ts`, `shared/operations.ts`, `client/src/pages/OperationsPage.tsx` | The calendar. |
| `server/holiday-homes/turnovers.ts` | Guest times; retries cleaner assignment. |
| `server/tasks/followups.ts` | The turnover alert time. |
| `server/staff/coordinator.ts` | Alerts can carry WhatsApp buttons. |
| `server/tasks/once.ts` | Once-only follow-ups (shared). |

Migration `0038`:
- `reservations.arrival_time` / `departure_time`;
- property status `inspecting`;
- at most one live inspection per stay (`uq_tasks_inspection_reservation`).
