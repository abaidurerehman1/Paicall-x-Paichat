// One lead per person from every channel, and the CRM's channel filter:
//   a website chat sign-up becomes a lead; a campaign call, a second campaign and an incoming call to the same phone (any
//   format) update it (first source kept, campaign linked, each call on its history); a new phone is a new lead; leads the
//   AI captures on WhatsApp / SMS / Instagram are labelled by that channel; GET /api/crm/leads and the counts filter by
//   channel (calls match the campaign linked to the lead).
// Server env: DEV_FALLBACK_PLAN=pro
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, runHelper, until } from "./lib.mjs";

const EMAIL = "e2e-chan@local.test", PW = "Chan12345";
const A = makeUser(EMAIL, PW);
const BOT = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${A}', 'Front desk', 'Answer', true) RETURNING id`);
const C1 = one(`INSERT INTO campaigns (user_id, name, type) VALUES ('${A}', 'Spring offer', 'outbound') RETURNING id`);
const C2 = one(`INSERT INTO campaigns (user_id, name, type) VALUES ('${A}', 'Reactivation', 'outbound') RETURNING id`);
const ids = (d) => (Array.isArray(d) ? d : d?.data ?? []).map((l) => l.id).sort().join(",");
// Call leads have no source label (only a source type), so a missing label reads as "".
const label = (id) => one(`SELECT source_type || '|' || coalesce(source_label, '') FROM leads WHERE id = '${id}'`);

try {
  const TA = await login(EMAIL, PW);
  let r;

  // A website chat sign-up becomes the person's lead
  r = await call("POST", "/api/leads", null, { chatbot_id: BOT, name: "Sara Khan", email: "sara@example.com", phone: "+971501112233" });
  ok(r.s === 200, "chat sign-up saved", r.d);
  const LEAD = await until(() => one(`SELECT id FROM leads WHERE user_id = '${A}' AND email = 'sara@example.com'`));
  ok(LEAD && label(LEAD) === "chat|Website chat", "it is a CRM lead from Website chat");

  // Calls to the same person update that lead
  let c = runHelper("call-lead", [A, "00971 50 111 2233", "outgoing", C1, "call-c1"]);
  ok(c.leadId === LEAD, "a campaign call to the same phone (another format) updates the chat lead", c);
  ok(one(`SELECT source_type || '|' || campaign_id || '|' || ai_category FROM leads WHERE id = '${LEAD}'`) === `chat|${C1}|need_follow_up`,
    "the lead keeps Website chat as where it came from, links the campaign and takes the call's outcome");
  c = runHelper("call-lead", [A, "+971501112233", "outgoing", C2, "call-c2"]);
  ok(c.leadId === LEAD && one(`SELECT campaign_id FROM leads WHERE id = '${LEAD}'`) === C1, "a second campaign updates the same lead (the first campaign stays linked)", c);
  c = runHelper("call-lead", [A, "+971 50 111 2233", "incoming", "-", "call-in"]);
  ok(c.leadId === LEAD, "an incoming call from the person updates the same lead", c);
  ok(one(`SELECT count(*) FROM leads WHERE user_id = '${A}'`) === "1", "still one lead for the person");
  ok(one(`SELECT string_agg(source_label, ',' ORDER BY created_at) FROM lead_touches WHERE lead_id = '${LEAD}' AND NOT is_new`) === "Call campaign,Call campaign,Incoming call",
    "each call is on the lead's history");
  c = runHelper("call-lead", [A, "+971509998877", "outgoing", C1, "call-new"]);
  const NEW = c.leadId;
  ok(NEW && NEW !== LEAD && label(NEW).startsWith("campaign|"), "a new phone is a new lead from the campaign", c);

  // Channel filter
  r = await call("GET", "/api/crm/leads?sourceType=chat", TA);
  ok(ids(r.d) === LEAD, "Website chat: the chat lead", r.d);
  r = await call("GET", "/api/crm/leads?sourceType=campaign", TA);
  ok(ids(r.d) === [LEAD, NEW].sort().join(","), "Call campaigns: the campaign's own lead and the chat lead it called", r.d);
  r = await call("GET", `/api/crm/leads?sourceType=campaign&sourceId=${C2}`, TA);
  ok(ids(r.d) === "", "the second campaign's call is on the history; the lead stays under the first campaign", r.d);
  r = await call("GET", "/api/crm/leads?sourceType=nonsense", TA);
  ok(ids(r.d) === [LEAD, NEW].sort().join(","), "an unknown channel is no filter", r.d);
  r = await call("GET", "/api/crm/leads/category-counts?sourceType=chat", TA);
  ok(r.d.total === 1 && r.d.counts.need_follow_up === 1, "counts follow the channel", r.d);

  // Leads the AI captures are labelled by the channel the person wrote on
  const wa = runHelper("capture-lead", [A, BOT, "whatsapp", "+971502220001", "Omar WhatsApp"]);
  ok(wa.ok && wa.data?.created && label(wa.data.leadId) === "whatsapp|WhatsApp", "a lead captured on WhatsApp is a WhatsApp lead", wa);
  const sms = runHelper("capture-lead", [A, BOT, "sms", "+971502220002", "Lina SMS"]);
  ok(sms.ok && label(sms.data.leadId) === "sms|SMS", "a lead captured by SMS is an SMS lead", sms);
  const ig = runHelper("capture-lead", [A, BOT, "instagram", "+971502220003", "Maya Instagram"]);
  ok(ig.ok && label(ig.data.leadId) === "messenger|Messenger & Instagram", "a lead captured on Instagram is a Messenger & Instagram lead", ig);
  const web = runHelper("capture-lead", [A, BOT, "web_chat", "+971502220004", "Noor Web"]);
  ok(web.ok && label(web.data.leadId) === "chat|Website chat", "a lead captured in website chat stays Website chat", web);
  const again = runHelper("capture-lead", [A, BOT, "whatsapp", "+971 50 111 2233", "Sara Khan"]);
  ok(again.ok && again.data.leadId === LEAD && label(LEAD) === "chat|Website chat", "Sara writing on WhatsApp updates her lead, which keeps where she first came from", again);
  r = await call("GET", "/api/crm/leads?sourceType=whatsapp", TA);
  ok(ids(r.d) === wa.data.leadId, "the WhatsApp channel filter shows the WhatsApp lead", r.d);
  r = await call("GET", "/api/inbound/sources", TA);
  ok(["WhatsApp", "SMS", "Messenger & Instagram"].every((n) => r.d.data?.some((s) => s.name === n)), "Lead intake → Sources lists the three channels", r.d.data?.map((s) => s.name));

  // The board's New column: leads no call or qualification has categorised yet
  const FRESH = one(`INSERT INTO leads (user_id, source_type, source_label, first_name, email, phone, stage) VALUES ('${A}', 'email_inbox', 'Email inbox', 'Nadia', 'nadia@example.com', '', 'new') RETURNING id`);
  const onBoard = async () => (await call("GET", "/api/crm/leads/ai-kanban", TA)).d;
  let board = await onBoard();
  ok(board.categories?.[0]?.id === "new" && board.columns?.new?.leads?.some((l) => l.id === FRESH), "an uncategorised lead is in the New column, the board's first", board.categories?.map((c) => c.id));
  r = await call("GET", "/api/crm/leads/category-counts", TA);
  ok(r.d.counts?.new >= 1 && r.d.categories?.[0]?.id === "new", "the counts include New", r.d.counts);
  r = await call("GET", "/api/crm/leads/categorized?aiCategory=new", TA);
  ok(r.d.leads?.some((l) => l.id === FRESH) && r.d.leads.every((l) => l.aiCategory === null), "filtering by New lists only uncategorised leads", r.d.leads?.length);
  r = await call("PATCH", `/api/crm/leads/${FRESH}/ai-category`, TA, { aiCategory: "hot" });
  board = await onBoard();
  ok(r.s === 200 && board.columns.hot.leads.some((l) => l.id === FRESH) && !board.columns.new.leads.some((l) => l.id === FRESH), "dragged to Hot, it leaves New", r.d);
  r = await call("PATCH", `/api/crm/leads/${FRESH}/ai-category`, TA, { aiCategory: "new" });
  ok(r.s === 200 && one(`SELECT coalesce(ai_category, 'none') FROM leads WHERE id = '${FRESH}'`) === "none", "dragged back to New, it has no category again", r.d);
  r = await call("PATCH", `/api/crm/leads/${FRESH}/ai-category`, TA, { aiCategory: "bogus" });
  ok(r.s === 400, "an unknown column is refused", r.d);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(EMAIL);
  finish();
}
