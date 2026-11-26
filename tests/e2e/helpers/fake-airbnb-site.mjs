// A fake Airbnb host website for tests/e2e/airbnb-sync-e2e.mjs (the app points at it with AIRBNB_BASE_URL). Shaped like
// airbnb.com where the app relies on it: /login (one big "Sign in" button sets the session cookie), /account-settings
// (signed-in marker, else redirect to /login), /hosting/messages and /hosting/messages/<thread> (pages that load their
// data from /api/v3/… JSON, the way Airbnb's pages do; the thread page has a message box and a Send button that posts
// to /api/v3/CreateMessage), /hosting/reservations/<upcoming | currently-hosting | canceled> (reservation lists from
// /api/v3/ReservationsList; a thread's data also shows its booking), /hosting/listings (2 listings at a time, more when
// scrolled to the end). Test controls: POST /_test/thread, /_test/guest {threadId, text} (a guest writes), /_test/host,
// /_test/reservation (add or change a booking), /_test/listing (add or change a listing), GET /_test/sent (what the
// host sent), GET /_test/requests (data requests so far), POST /_test/signout (every session is signed out).
import http from "http";

const gid = (s) => Buffer.from(s).toString("base64");
const HOST_ID = "9001";

export function startFakeAirbnb(port) {
  let sessionVersion = 1;
  let seq = 0;
  const threads = new Map();
  const reservations = new Map();
  const sent = [];
  const requests = [];
  const today = () => new Date().toISOString().slice(0, 10);
  const reservationNode = (r) => ({
    __typename: "Reservation", confirmationCode: r.code, startDate: r.checkIn, endDate: r.checkOut, statusString: r.status,
    guest: { __typename: "ReservationGuest", fullName: r.guestName }, guestDetails: { numberOfAdults: r.adults, numberOfChildren: r.children ?? 0 },
    listing: { __typename: "Listing", id: gid(`Listing:${r.listingId}`), nickname: r.listingName },
    hostPayout: r.payoutMicros ? { amountMicros: String(r.payoutMicros), currency: r.currency } : null,
  });
  // The Listings page, shaped like Airbnb's real UnifiedListOfListingsQuery (server/tests/fixtures/airbnb-listings-page.json),
  // LISTINGS_PAGE at a time: the page asks for the next part when scrolled to the end.
  const listings = new Map();
  const LISTINGS_PAGE = 2;
  const listingNode = (l) => ({
    __typename: "StaySupplyListing", id: gid(`StaySupplyListing:${l.id}`),
    descriptions: { __typename: "StaySupplyListingDescriptions", nickname: l.nickname ?? null }, nameOrPlaceholderName: l.name,
    location: { __typename: "StaySupplyListingLocation", smartLocation: l.place },
    statuses: { __typename: "StaySupplyListingStatuses", listingDisplayStatus: l.status, availabilityStatus: l.status },
    media: { __typename: "StaySupplyListingMedia", mediaCollection: { __typename: "MediaCollectionV2",
      media: (l.photos ?? []).map((uri, i) => ({ __typename: "ImageEntity", id: gid(`ImageEntity:${l.id}${i}`), uri, caption: null })) } },
  });
  const tabs = {
    upcoming: (r) => r.status !== "cancelled_by_guest" && r.checkIn > today(),
    "currently-hosting": (r) => r.status !== "cancelled_by_guest" && r.checkIn <= today() && r.checkOut > today(),
    canceled: (r) => r.status === "cancelled_by_guest",
  };
  const addMessage = (threadId, senderId, body, at = Date.now()) => {
    const m = { id: `msg-${++seq}`, senderId, body, at };
    threads.get(threadId).messages.push(m);
    return m;
  };
  const node = (m) => ({
    __typename: "Message", id: gid(`Message:${m.id}`), uuid: m.id, createdAtMs: String(m.at),
    account: { __typename: "MessageThreadParticipant", accountId: m.senderId, accountType: "user" },
    hydratedContent: { __typename: "MessageContent", content: { body: m.body } },
  });
  const threadNode = (t, all) => ({
    __typename: "MessageThread", id: gid(`MessageThread:${t.id}`),
    participants: { edges: [
      { node: { __typename: "MessageThreadParticipant", accountId: HOST_ID, displayName: "Host Hana" } },
      { node: { __typename: "MessageThreadParticipant", accountId: t.guest.id, displayName: t.guest.name } }] },
    messages: { edges: (all ? t.messages : t.messages.slice(-1)).map((m) => ({ node: node(m) })) },
  });

  const signedIn = (req) => (req.headers.cookie ?? "").includes(`fake_abnb=v${sessionVersion}`);
  const html = (res, body) => { res.writeHead(200, { "content-type": "text/html" }); res.end(`<!doctype html><html><body>${body}</body></html>`); };
  const json = (res, data, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
  const toLogin = (res, from) => { res.writeHead(302, { location: `/login?redirect_url=${encodeURIComponent(from)}` }); res.end(); };
  const readBody = async (req) => { let b = ""; for await (const c of req) b += c; try { return JSON.parse(b || "{}"); } catch { return {}; } };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://localhost:${port}`);
    const p = u.pathname;
    // ── test controls ──
    if (p === "/_test/thread" && req.method === "POST") {
      const b = await readBody(req);
      threads.set(String(b.threadId), { id: String(b.threadId), guest: { id: String(b.guestId), name: b.guestName }, messages: [] });
      return json(res, { ok: true });
    }
    if (p === "/_test/guest" && req.method === "POST") {
      const b = await readBody(req);
      const t = threads.get(String(b.threadId));
      return json(res, addMessage(t.id, t.guest.id, b.text, b.at ?? Date.now()));
    }
    if (p === "/_test/host" && req.method === "POST") {
      const b = await readBody(req);
      return json(res, addMessage(String(b.threadId), HOST_ID, b.text, b.at ?? Date.now()));
    }
    if (p === "/_test/reservation" && req.method === "POST") {
      const b = await readBody(req);
      reservations.set(b.code, { ...(reservations.get(b.code) ?? {}), ...b });
      return json(res, reservations.get(b.code));
    }
    if (p === "/_test/listing" && req.method === "POST") {
      const b = await readBody(req);
      listings.set(String(b.id), { ...(listings.get(String(b.id)) ?? {}), ...b, id: String(b.id) });
      return json(res, listings.get(String(b.id)));
    }
    if (p === "/_test/sent") return json(res, sent);
    if (p === "/_test/requests") return json(res, requests);
    if (p === "/_test/signout" && req.method === "POST") { sessionVersion++; return json(res, { ok: true }); }

    // ── the "Airbnb" site ──
    if (p === "/login" && req.method === "GET") {
      return html(res, `<form method="post" action="/login"><button type="submit" style="position:fixed;inset:0;font-size:40px">Sign in</button></form>`);
    }
    if (p === "/login" && req.method === "POST") {
      res.writeHead(302, { "set-cookie": `fake_abnb=v${sessionVersion}; Path=/; HttpOnly`, location: "/" });
      return res.end();
    }
    if (p === "/") return html(res, `<h1>Fake Airbnb home</h1>`);
    if (p === "/account-settings") {
      if (!signedIn(req)) return toLogin(res, p);
      return html(res, `<div data-testid="account-settings-container"><h1>Account settings</h1></div>`);
    }
    if (p === "/hosting/messages") {
      if (!signedIn(req)) return toLogin(res, p);
      // Like Airbnb's inbox, the open page keeps itself current (here: it fetches its data again every 2 seconds).
      return html(res, `<h1>Messages</h1><script>const load=()=>fetch("/api/v3/ViaductInboxData?operationName=ViaductInboxData").then(r=>r.json());load();setInterval(load,2000)</script>`);
    }
    if (p === "/hosting/listings") {
      if (!signedIn(req)) return toLogin(res, p);
      return html(res, `<h1>Your listings</h1><div style="height:3000px"></div><script>
        let after = 0, more = true, busy = false;
        const next = async () => { if (!more || busy) return; busy = true;
          const d = await (await fetch("/api/v3/UnifiedListOfListingsQuery?after=" + after)).json();
          const c = d.data.viewer.user.listingsOfAllTypes; after += c.edges.length; more = c.pageInfo.hasNextPage; busy = false; };
        next();
        addEventListener("scroll", () => { if (innerHeight + scrollY >= document.body.scrollHeight - 50) next(); });
      </script>`);
    }
    const listPage = /^\/hosting\/reservations\/([a-z-]+)$/.exec(p);
    if (listPage && tabs[listPage[1]]) {
      if (!signedIn(req)) return toLogin(res, p);
      return html(res, `<h1>Reservations</h1><script>fetch("/api/v3/ReservationsList?tab=${listPage[1]}").then(r=>r.json())</script>`);
    }
    const threadPage = /^\/hosting\/messages\/([^/]+)$/.exec(p);
    if (threadPage) {
      if (!signedIn(req)) return toLogin(res, p);
      const id = decodeURIComponent(threadPage[1]);
      return html(res, `<h1>Thread</h1><div id=msgs></div>
        <textarea placeholder="Write a message"></textarea><button aria-label="Send" type="button">Send</button>
        <script>
          const id=${JSON.stringify(id)};
          fetch("/api/v3/ViaductGetThreadAndDataQuery?id="+encodeURIComponent(id)).then(r=>r.json()).then(d=>{msgs.textContent=d.data.threadData.messageData.messages.length+" messages"});
          document.querySelector("button").onclick=async()=>{const t=document.querySelector("textarea");const body=t.value;if(!body.trim())return;
            await fetch("/api/v3/CreateMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({threadId:id,body})});t.value="";};
        </script>`);
    }
    // ── data API ──
    if (p.startsWith("/api/")) {
      if (!signedIn(req)) return json(res, { errors: [{ message: "unauthenticated" }] }, 401);
      requests.push(`${p}${u.search}`);
      if (p === "/api/v3/UnifiedListOfListingsQuery") {
        const after = Number(u.searchParams.get("after")) || 0;
        const all = [...listings.values()];
        const part = all.slice(after, after + LISTINGS_PAGE);
        return json(res, { data: { viewer: { __typename: "Viewer", user: { __typename: "User", id: gid(`User:${HOST_ID}`), listingsOfAllTypes: {
          __typename: "UserToSupplyListingConnection", edges: part.map((l) => ({ __typename: "UserToSupplyListingEdge", node: listingNode(l) })),
          pageInfo: { __typename: "SupplyListingPageInfo", hasNextPage: after + part.length < all.length, totalCount: all.length } } } } } });
      }
      if (p === "/api/v3/ReservationsList") {
        const keep = tabs[u.searchParams.get("tab")] ?? (() => false);
        return json(res, { data: { presentation: { reservations: { edges: [...reservations.values()].filter(keep).map((r) => ({ node: reservationNode(r) })) } } } });
      }
      if (p === "/api/v3/ViaductInboxData") {
        return json(res, { data: { node: { __typename: "Viewer", id: gid(`Viewer:${HOST_ID}`), messagingInbox: { __typename: "MessagingInbox",
          inboxItems: { edges: [...threads.values()].filter((t) => t.messages.length).map((t) => ({ node: threadNode(t, false) })) } } } } });
      }
      if (p === "/api/v3/ViaductGetThreadAndDataQuery") {
        const t = threads.get(u.searchParams.get("id"));
        if (!t) return json(res, { data: { threadData: null } });
        const booking = [...reservations.values()].find((r) => r.threadId === t.id);
        return json(res, { data: { threadData: { ...threadNode(t, false), messageData: { messages: t.messages.map(node) },
          ...(booking ? { reservation: reservationNode(booking) } : {}) } } });
      }
      if (p === "/api/v3/CreateMessage" && req.method === "POST") {
        const b = await readBody(req);
        const m = addMessage(String(b.threadId), HOST_ID, String(b.body));
        sent.push({ threadId: String(b.threadId), ...m });
        return json(res, { data: { createMessage: { message: node(m) } } });
      }
      return json(res, { data: null });
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => server.listen(port, () => resolve({
    close: () => new Promise((r) => server.close(r)),
    url: `http://localhost:${port}`,
  })));
}
