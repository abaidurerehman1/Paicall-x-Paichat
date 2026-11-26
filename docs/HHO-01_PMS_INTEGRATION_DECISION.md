# HHO-01 — Airbnb / PMS integration: research and access decision

**Status: proposal for approval by the business owner.** Research done on 2 November 2026 from each vendor's public developer documentation where it was reachable. Points marked *(to confirm)* come from secondary sources or could not be checked against the official docs.

## Decision (proposed)

1. **No direct Airbnb integration now.** Airbnb has no public API. Access is only through its software-partner programme (Preferred / Preferred+), which lists no application route and expects partners to meet technical and performance benchmarks and invest in Airbnb's programmes. Airbnb data reaches us through a PMS that is already an Airbnb partner. Update 26 Nov 2026: the optional Airbnb browser-session connection (PLT-08) now also reads guest messages and sends replies through the owner's Airbnb session, by the business owner's decision and at their risk under Airbnb's terms; Hostaway stays the recommended route.
2. **First integration (HHO-03): Hostaway.**
   - **Self-serve API:** the host creates an account ID and secret in their Hostaway dashboard. No partner contract is needed to start.
   - **Coverage:** one API for listings, reservations, calendars, guest conversations (Airbnb / Booking.com / Vrbo messages, sending included), guest charges, and webhooks for new bookings and new messages.
   - **Market fit:** widely used by professional short-let operators, including in the UAE *(to confirm with the host survey)*.
3. **Second integration: Guesty**, if the survey shows Guesty users:
   - **API:** the Open API has reservations, conversations (read and send), and webhooks for new reservations and messages.
   - **Limits:** 120 requests per minute.
   - **Access:** self-serve for property managers. Guesty asks Marketplace and channel partners to contact it rather than use the Open API, so a listing on the Guesty Marketplace needs a partner agreement.
4. **Fallback for any host (HHO-04): iCal sync plus email forwarding of guest messages.**
   - **iCal:** blocked dates only, no guest names, contact details or prices.
   - **Messages:** forwarded by email into the inbox.
   - **Use:** good enough for cleaning and turnover planning; not for guest messaging.
5. **Small hosts later:**
   - **Hospitable:** v2 API with personal access tokens or OAuth, reservation messages (read and send), webhooks.
   - **Smoobu:** API key, reservation messages (read and send).
   - **OwnerRez:** OAuth apps with webhooks for bookings, guests and messages.
   - **When:** add one of these once a customer needs it.

## Options compared

| | Access | Bookings | Guests | Messages | Payouts / money | Webhooks | Limits / notes |
|---|---|---|---|---|---|---|---|
| **Airbnb (direct)** | Partner programme only. No public application route; benchmark-based | — | — | — | — | — | Not available to us now |
| **Hostaway** | Self-serve: account ID + client secret → OAuth 2.0 client-credentials token (lives 24 months) | Yes: create / read / update; channel, dates, status, amounts | Yes, on the reservation | Yes: conversations; send `POST /v1/conversations/{id}/messages` (30 per minute) across channels | Guest charges; financial reporting and owner statements *(details to confirm)* | Reservation created / updated, new message received (unified webhooks); retried 3×; may arrive out of order | 200 requests / 10 s per account; marketplace listing = partner programme |
| **Guesty** | Self-serve Open API for property managers (OAuth 2.0; 5 tokens per client per 24 h). Marketplace / OTA partners: commercial agreement | Yes (`/v1/reservations`) | Yes | Yes: `GET …/conversations/{id}/posts`, `POST …/send-message` (via the OTA's channel) | Yes, in reservation money / financials *(to confirm)* | Yes (`/v1/webhooks`): `reservation.messageReceived`, `reservation.messageSent`, reservation events | 15 / s, 120 / min, 5,000 / h, shared by all tokens |
| **Hospitable** | Personal access token, or OAuth 2.0 for apps | Yes (`/v2/reservations`) | Yes | Yes: `GET/POST /reservations/{uuid}/messages` | Partly *(to confirm)* | v2: properties, reservations (`reservation.created / changed`), messages (`message.created`), reviews; no messages older than 12 h | Popular with small Airbnb hosts |
| **Lodgify** | API key (Settings → Public API; not on every plan) | Yes | Yes | Messaging API *(event names to confirm)* | Partly | Webhooks v1 (subscribe endpoint) | Core bookings / availability; not every dashboard feature |
| **Smoobu** | API key, full account access (Advanced → API Keys) | Yes | Yes | Yes: `GET /api/reservations/{id}/messages`, `POST …/send-message-to-guest` | Partly | Yes *(event list to confirm)* | Trial accounts may need support to enable the API |
| **OwnerRez** | OAuth apps (webhooks only for OAuth apps) | Yes | Yes | Yes | Yes *(to confirm)* | Booking, guest, property, message; small payloads (fetch the details) | Auto-disables webhooks of apps with many failures |
| **iCal (any channel)** | Calendar URL per listing | Dates only | No (Airbnb sends at most the last 4 digits of the phone) | No | No | No (Airbnb refreshes on its own schedule, sometimes 24 h+) | Fallback only |

### Data we need per HHO card, and who has it

| Need | Hostaway | Guesty | iCal |
|---|---|---|---|
| Arrivals / departures, turnovers (HHO-06, HHO-15) | ✅ | ✅ | ✅ dates only |
| Guest name and contact for check-in (HHO-05) | ✅ | ✅ | ❌ |
| Read and answer guest messages on every channel (HHO-05, HHO-07) | ✅ | ✅ | ❌ (email forwarding only) |
| Real-time triggers (new booking / message) | ✅ webhooks | ✅ webhooks | ❌ polling |
| Money for owner statements (HHO-17) | ✅ partly | ✅ partly | ❌ |

## Access steps

**Hostaway (first)**
1. **Test account:** ask Hostaway's partnerships team for a test / sandbox account, so we can build HHO-03 without a customer's live data. Ask also about the Marketplace listing and its terms.
2. **Per customer:** the host creates API credentials in Hostaway (dashboard → Hostaway API → create; account ID + secret). In our app they paste them into Integrations → Hostaway. They're stored encrypted (PLT-08), and the token is renewed before it expires.
3. **Webhooks:** we register our webhook URL on their account through the API (unified webhooks), and verify each delivery.

**Guesty (second)**
1. **Test account:** request one from Guesty, plus a Marketplace partner conversation, because a listed app must not use the Open API.
2. **Per customer:** until the partnership exists, the host creates Open API credentials (client ID + secret).

**Airbnb**
- **Not now:** don't apply. Revisit if the product reaches thousands of listings, which the partner programme expects.

## Costs and timeline

| | Estimate |
|---|---|
| API access | No separate API fee found for Hostaway or Guesty for their own customers *(to confirm in the partner talks)*. Marketplace listing terms are negotiated. |
| HHO-02 (property and reservation data model) | 3–4 days |
| HHO-03 (Hostaway integration: connect, initial import, webhooks, sending messages, reconnect) | 2–3 weeks, once a test account exists |
| HHO-04 (iCal fallback + message forwarding) | 1 week |
| Guesty integration | 2 weeks, reusing HHO-02 and HHO-03 |

## Host survey (5–10 hosts)

Ask before building; it confirms the choice of Hostaway vs Guesty.

1. How many properties do you manage, and in which cities?
2. Which property-management / channel-manager software do you use (Hostaway, Guesty, Hospitable, Lodgify, Smoobu, OwnerRez, other, none)?
3. Which channels do you list on (Airbnb, Booking.com, Vrbo, direct site)?
4. Where do guest messages arrive today, and who answers them?
5. Can you create API credentials in your software (or would you allow us to)?
6. What would you want automated first: guest messages, cleaning / turnovers, maintenance, owner statements?

| Host | Properties | Software | Channels | API possible? | First priority |
|---|---|---|---|---|---|
| | | | | | |

## Risks

- **Out of our control:** PMS APIs and terms change. Each integration sits behind one adapter (PLT-08), so a change stays contained.
- **Marketplace terms:** a Hostaway or Guesty Marketplace listing may require a revenue share or certification; to be clarified in the partner talks.
- **Messages:** Airbnb rules apply to messages sent through a PMS (no off-platform payments, contact-detail rules). The AI concierge (HHO-05) must follow them.

## Sources

- **Airbnb:**
  - [Software partners page](https://www.airbnb.com/software-partners)
  - [Calendar sync rate limits](https://www.airbnb.com.hk/help/article/1295/what-are-airbnbs-calendar-sync-rate-limits)
  - [Beds24: Airbnb iCal](https://wiki.beds24.com/index.php/Airbnb_iCal)
- **Hostaway:** [API documentation](https://api.hostaway.com/documentation)
- **Guesty:**
  - [Open API quick start](https://open-api-docs.guesty.com/docs/quick-start-guide)
  - [Rate limits](https://open-api-docs.guesty.com/docs/rate-limits)
  - [Send message](https://open-api-docs.guesty.com/reference/post_communication-conversations-conversationid-send-message)
  - [Message webhooks](https://open-api-docs.guesty.com/docs/webhooks-messages)
- **Hospitable:** [v2 webhooks](https://help.hospitable.com/en/articles/10008203-v2-webhooks-for-reservations-and-properties)
- **OwnerRez:** [API webhooks](https://ownerrez.com/support/articles/api-webhooks)
- **Lodgify:** [Developer docs](https://docs.lodgify.com/)
- **Smoobu:** [API keys](https://support.smoobu.com/hc/en-us/articles/360003170740)
