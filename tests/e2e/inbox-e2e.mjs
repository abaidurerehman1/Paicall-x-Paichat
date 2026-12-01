// The unified inbox end to end (PLT-06 / CHT-04 / CHT-05 / CHT-07):
//   the list with its filters and counts, unread and read, status, snooze, assigning, staff replies (website chat; SMS
//   and email refused before anything is sent), internal notes and @mentions, the contact panel, canned replies, the
//   AI-drafted reply, human handover (a visitor asks for a person, the AI stays quiet while staff handle it, return to
//   AI), retention and memory settings, a team member's access, and one account never touching another's inbox.
// Nothing leaves the machine: replies go only to website chat (stored in the app). The email reply is to a suppressed
// address and the SMS account has no number, so both stop before sending; the only @mention is the owner
// (a notification, no email). The AI suggestion goes to this suite's fake model: run with
//   EXTRA_ENV="DEV_FALLBACK_PLAN=pro OPENAI_BASE_URL=http://localhost:7814/v1"
import http from "http";
import { B, bcryptHash, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

let aiCalls = 0;
const ai = http.createServer(async (rq, rs) => {
  for await (const _ of rq);
  rs.writeHead(200, { "Content-Type": "application/json" });
  if (!rq.url.includes("/chat/completions")) return rs.end("{}");
  aiCalls++;
  rs.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Yes, the pool is heated to 28°C." } }] }));
});
await new Promise((r) => ai.listen(7814, r));

const A_EMAIL = "e2e-inbox-a@local.test", B_EMAIL = "e2e-inbox-b@local.test", M_EMAIL = "e2e-inbox-member@local.test", N_EMAIL = "e2e-inbox-nomsg@local.test", PW = "Inbox12345";
const A = makeUser(A_EMAIL, PW, { teams: true }), BU = makeUser(B_EMAIL, PW, { name: "Other" });

// Website chat: a visitor's message creates the conversation (the database trigger, as in real use).
const BOT = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${A}', 'Villa bot', 'x', true) RETURNING id`);
const SESSION = `e2e-${Date.now()}`;
sql(`INSERT INTO chat_messages (chatbot_id, user_id, session_id, role, content) VALUES ('${BOT}', '${A}', '${SESSION}', 'user', 'Hi, is the pool heated?')`);
const WEB = one(`SELECT id FROM conversations WHERE user_id = '${A}' AND channel = 'web_chat' AND source_id = '${BOT}:${SESSION}'`);
// SMS from a known contact (with a lead and an open task), an email thread, a call.
const RANIA = one(`SELECT gc_resolve('${A}', '+971501114455', 'rania@example.com', NULL, NULL, 'Rania Saleh', NULL, 'manual', false)`);
sql(`INSERT INTO leads (user_id, source_type, first_name, last_name, phone, stage, global_contact_id) VALUES ('${A}', 'api', 'Rania', 'Saleh', '+971501114455', 'qualified', '${RANIA}')`);
sql(`INSERT INTO tasks (user_id, number, type, title, source, created_by_type, contact_id) VALUES ('${A}', 880001, 'follow_up', 'Send Rania the brochure', 'manual', 'user', '${RANIA}')`);
sql(`INSERT INTO appointments (id, user_id, contact_name, contact_phone, appointment_date, appointment_time, duration, service_name, status, global_contact_id) VALUES (gen_random_uuid(), '${A}', 'Rania Saleh', '+971501114455', '2026-08-31', '09:00', 30, 'Viewing', 'scheduled', '${RANIA}')`);
const thread = (channel, sourceType, sourceId, gc, name, address, body) => {
  const id = one(`SELECT conv_upsert('${A}', '${channel}', '${sourceType}', '${sourceId}', ${gc ? `'${gc}'` : "NULL"}, '${name}', ${address ? `'${address}'` : "NULL"}, NULL, NULL, now()::timestamp)`);
  if (body) sql(`SELECT conv_add_message('${id}', '${A}', 'inbound', 'customer', NULL, '${channel === "call" ? "call" : "text"}', '${body}', '[]'::jsonb, NULL, NULL, NULL, NULL, NULL, '{}'::jsonb, 'e2e_message', gen_random_uuid()::text, now()::timestamp)`);
  return id;
};
const SMS = thread("sms", "sms", "+971501114455", RANIA, "Rania Saleh", "+971501114455", "Can I book a viewing on Friday?");
const MAIL = thread("email", "email", "blocked@example.com", null, "Blocked Person", "blocked@example.com", "Please send the price list");
const CALL = thread("call", "call", `call-${Date.now()}`, null, "Caller", "+971501110000", "Missed call");
const EMPTY = thread("sms", "sms", "+971501117777", null, "New number", "+971501117777", null);

const conv = async (t, id) => (await call("GET", `/api/conversations/${id}`, t)).d.data;
const list = async (t, qs = "") => { const r = await call("GET", `/api/conversations${qs}`, t); return (r.d.data?.conversations ?? r.d.data ?? []).map((c) => c.id); };

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ The list ══
  let ids = await list(TA);
  ok([WEB, SMS, MAIL, CALL].every((id) => ids.includes(id)), "every channel's conversations are in one list (website chat, SMS, email, call)", ids.length);
  ids = await list(TA, "?channel=sms");
  ok(ids.includes(SMS) && !ids.includes(WEB) && !ids.includes(MAIL), "the channel filter shows only SMS", ids);
  r = await call("GET", "/api/conversations?channel=fax", TA);
  ok(r.s === 400, "an unknown channel is refused", r.d);
  r = await call("GET", "/api/conversations/counts", TA);
  ok(r.s === 200 && Object.values(r.d.data).reduce((s, x) => s + x.unread, 0) >= 4, "counts show the unread messages", r.d.data);
  ok(Number(one(`SELECT unread_count FROM conversations WHERE id = '${SMS}'`)) === 1, "a new message makes the thread unread");
  r = await call("POST", `/api/conversations/${SMS}/read`, TA);
  ok(r.s === 200 && one(`SELECT unread_count FROM conversations WHERE id = '${SMS}'`) === "0", "opening it marks it read");

  // The agent filter: an AI employee's conversations, whichever of its parts handled them
  const HOST = one(`INSERT INTO ai_employees (user_id, name, chatbot_id) VALUES ('${A}', 'Villa host', '${BOT}') RETURNING id`);
  const BOT2 = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${A}', 'Sales bot', 'x', true) RETURNING id`);
  const SALES = one(`INSERT INTO ai_employees (user_id, name, chatbot_id) VALUES ('${A}', 'Sales', '${BOT2}') RETURNING id`);
  const SHARED = thread("whatsapp", "whatsapp", "+971501118888", null, "Shared thread", "+971501118888", "What does a week cost?");
  sql(`SELECT conv_add_message('${SHARED}', '${A}', 'outbound', 'ai', NULL, 'text', 'A week is 4,000 AED.', '[]'::jsonb, NULL, NULL, NULL, NULL, NULL, '{"chatbotId": "${BOT2}"}'::jsonb, 'e2e_message', gen_random_uuid()::text, now()::timestamp)`);
  ids = await list(TA, `?status=all&employeeId=${HOST}`);
  ok(ids.includes(WEB) && ![SMS, MAIL, CALL, SHARED].some((id) => ids.includes(id)), "an AI employee's filter shows the chats its chatbot handles", ids);
  ids = await list(TA, `?status=all&employeeId=${SALES}`);
  ok(ids.includes(SHARED) && !ids.includes(WEB), "and a thread it replied in, though it isn't the thread's agent", ids);
  r = await call("GET", "/api/conversations?employeeId=not-an-id", TA);
  ok(r.s === 400, "a malformed employee id is refused", r.d);
  ok(!(await list(TB, `?status=all&employeeId=${HOST}`)).length, "another account's employee shows nothing in this account's inbox");

  // ══ Replies ══
  r = await call("POST", `/api/conversations/${WEB}/reply`, TA, { text: "Yes! It is heated all year." });
  ok(r.s === 200 && one(`SELECT count(*) FROM chat_messages WHERE session_id = '${SESSION}' AND role = 'assistant' AND content = 'Yes! It is heated all year.' AND sources @> '[{"type":"staff"}]'`) === "1",
    "a staff reply in website chat reaches the visitor's chat, marked as from staff", r.d);
  ok(one(`SELECT count(*) FROM conversation_messages WHERE conversation_id = '${WEB}' AND direction = 'outbound' AND body = 'Yes! It is heated all year.'`) === "1" &&
     one(`SELECT unread_count FROM conversations WHERE id = '${WEB}'`) === "0", "and shows in the thread as sent, with the thread marked read");
  ok(JSON.stringify(await conv(TA, WEB)).includes("Yes! It is heated all year."), "opening the thread shows the reply");
  r = await call("POST", `/api/conversations/${WEB}/reply`, TA, { text: "   " });
  ok(r.s === 400, "an empty reply is refused", r.d);
  r = await call("POST", `/api/conversations/${WEB}/reply`, TA, { text: "x".repeat(4001) });
  ok(r.s === 400, "a reply over 4,000 characters is refused", r.d);
  r = await call("POST", `/api/conversations/${SMS}/reply`, TA, { text: "Friday at 4 works" });
  ok(r.s === 409 && /Add a phone number/.test(r.d.error), "an SMS reply without a number of the account's own is refused, nothing sent", r.d);
  await call("POST", "/api/messaging-compliance/suppressions", TA, { channel: "email", address: "blocked@example.com" });
  r = await call("POST", `/api/conversations/${MAIL}/reply`, TA, { text: "Here it is" });
  ok(r.s === 409 && r.d.code === "SUPPRESSED", "an email reply to a suppressed address is refused before sending", r.d);
  r = await call("POST", `/api/conversations/${CALL}/reply`, TA, { text: "hi" });
  ok(r.s === 400 && r.d.code === "NOT_REPLYABLE", "a call can't be answered with a message", r.d);

  // ══ Notes and @mentions ══
  const before = Number(one(`SELECT count(*) FROM notifications WHERE user_id = '${A}' AND type = 'mention'`));
  r = await call("POST", `/api/conversations/${SMS}/notes`, TA, { text: "VIP — call her before noon", mentions: [{ type: "user", id: A }] });
  ok(r.s === 200 && one(`SELECT count(*) FROM conversation_messages WHERE conversation_id = '${SMS}' AND kind = 'note' AND direction = 'internal'`) === "1",
    "an internal note is kept on the thread (never sent to the customer)", r.d);
  ok(one(`SELECT last_message_preview FROM conversations WHERE id = '${SMS}'`) === "Can I book a viewing on Friday?", "a note doesn't change the thread's preview");
  ok(Number(one(`SELECT count(*) FROM notifications WHERE user_id = '${A}' AND type = 'mention'`)) === before, "mentioning yourself sends no notification", r.d);
  r = await call("POST", `/api/conversations/${SMS}/notes`, TA, { text: "" });
  ok(r.s === 400, "an empty note is refused", r.d);

  // ══ Contact panel ══
  r = await call("GET", `/api/conversations/${SMS}/panel`, TA);
  ok(r.s === 200 && r.d.data.contact?.name === "Rania Saleh" && r.d.data.lead?.stage === "qualified" && r.d.data.tasks.some((t) => t.title === "Send Rania the brochure"),
    "the side panel shows the contact, her lead stage and her open task", r.d.data);
  const booking = r.d.data?.bookings?.[0];
  ok(booking?.date === "2026-08-31" && booking?.time === "09:00", "her booking shows the day and time as booked (not a UTC timestamp)", r.d.data?.bookings);

  // ══ Status, snooze ══
  r = await call("POST", `/api/conversations/${MAIL}/snooze`, TA, { until: new Date(Date.now() - 60000).toISOString() });
  ok(r.s === 400, "snoozing into the past is refused", r.d);
  r = await call("POST", `/api/conversations/${MAIL}/snooze`, TA, { until: new Date(Date.now() + 91 * 86400000).toISOString() });
  ok(r.s === 400, "snoozing for more than 90 days is refused", r.d);
  r = await call("POST", `/api/conversations/${MAIL}/snooze`, TA, { until: new Date(Date.now() + 86400000).toISOString() });
  ok(r.s === 200 && !(await list(TA)).includes(MAIL) && (await list(TA, "?status=snoozed")).includes(MAIL), "snoozed until tomorrow: it leaves the list and waits under Snoozed", r.d);
  await call("POST", `/api/conversations/${MAIL}/snooze`, TA, { until: null });
  ok((await list(TA)).includes(MAIL), "un-snoozed: back in the list");
  r = await call("PATCH", `/api/conversations/${CALL}`, TA, { status: "closed" });
  ok(r.s === 200 && !(await list(TA)).includes(CALL) && (await list(TA, "?status=closed")).includes(CALL) && one(`SELECT closed_at IS NOT NULL FROM conversations WHERE id = '${CALL}'`) === "t",
    "closing a thread moves it to Closed", r.d);
  r = await call("PATCH", `/api/conversations/${CALL}`, TA, { status: "deleted" });
  ok(r.s === 400, "an unknown status is refused", r.d);

  // ══ AI-drafted reply ══
  r = await call("POST", `/api/conversations/${WEB}/suggest`, TA);
  ok(r.s === 200 && r.d.data.suggestion === "Yes, the pool is heated to 28°C." && aiCalls === 1, "\"Suggest a reply\" drafts one with the AI (the fake model)", r.d);
  r = await call("POST", `/api/conversations/${EMPTY}/suggest`, TA);
  ok(r.s === 409 && aiCalls === 1, "a thread with nothing to answer gets no AI call", r.d);

  // ══ Canned replies ══
  r = await call("POST", "/api/conversations/canned-replies", TA, { title: "Pool", shortcut: "/Pool", body: "Our pool is heated all year." });
  const CANNED = r.d.data?.id;
  ok(r.s === 201 && r.d.data.shortcut === "pool", "a canned reply is saved (shortcut tidied to \"pool\")", r.d);
  r = await call("POST", "/api/conversations/canned-replies", TA, { title: "Bad", shortcut: "two words", body: "x" });
  ok(r.s === 400, "a shortcut with spaces is refused", r.d);
  r = await call("DELETE", `/api/conversations/canned-replies/${CANNED}`, TB);
  ok(r.s === 404 && one(`SELECT count(*) FROM canned_replies WHERE id = '${CANNED}'`) === "1", "another account can't delete it", r.d);

  // ══ Human handover in website chat ══
  r = await call("PUT", "/api/conversations/handover-settings", TA, { enabled: true, onHumanRequest: true });
  ok(r.s === 200 && r.d.data.enabled === true, "handover is on: the AI hands over when a visitor asks for a person", r.d);
  const visitor = (text) => call("POST", "/api/chat-platform/chat", null, { chatbot_id: BOT, session_id: SESSION, stream: false, messages: [{ role: "user", content: text }] });
  const calls0 = aiCalls;
  // The owner replied above, so a person already handles this thread.
  ok(one(`SELECT handled_by FROM conversations WHERE id = '${WEB}'`) === "human", "a staff reply takes the thread over from the AI");
  r = await visitor("Hello? Anyone there?");
  ok(r.s === 200 && !r.d.response && r.d.handover?.state === "human" && aiCalls === calls0, "while staff handle it, the AI stays quiet (no AI call)", r.d);
  r = await call("POST", `/api/conversations/${WEB}/return-to-ai`, TA);
  ok(r.s === 200 && one(`SELECT handled_by FROM conversations WHERE id = '${WEB}'`) === "ai" &&
     one(`SELECT count(*) FROM chat_messages WHERE session_id = '${SESSION}' AND content = 'You are chatting with our assistant again.'`) === "1",
    "Return to AI: the AI answers again and the visitor is told", r.d);
  r = await visitor("Can I speak to a human please?");
  ok(r.s === 200 && aiCalls === calls0 && one(`SELECT handled_by || '|' || (handover_at IS NOT NULL) || '|' || coalesce(handover_reason, '') FROM conversations WHERE id = '${WEB}'`).startsWith("human|true|"),
    "the visitor then asks for a person: handed to staff at once, without asking the AI", { d: r.d, row: one(`SELECT handled_by || '|' || coalesce(handover_reason, '') FROM conversations WHERE id = '${WEB}'`) });
  r = await call("POST", `/api/conversations/${WEB}/take-over`, TA);
  ok(r.s === 200 && one(`SELECT handled_by || '|' || assignee_type FROM conversations WHERE id = '${WEB}'`) === "human|user", "Take over: a person handles it, assigned to them", r.d);

  // ══ Settings ══
  r = await call("PUT", "/api/conversations/settings", TA, { retentionDays: 45 });
  ok(r.s === 400, "message retention must be one of the offered periods", r.d);
  r = await call("PUT", "/api/conversations/settings", TA, { retentionDays: 365 });
  ok(r.s === 200 && one(`SELECT conversation_retention_days FROM workspaces WHERE user_id = '${A}'`) === "365", "keep conversations for 1 year", r.d);
  r = await call("GET", `/api/conversations/memories/${RANIA}`, TB);
  ok(r.s === 404, "another account can't read a contact's AI memory", r.d);

  // ══ Team members ══
  const TEAM = one(`INSERT INTO teams (user_id, name) VALUES ('${A}', 'Desk') RETURNING id`);
  const MSG = one(`INSERT INTO team_roles (team_id, name, display_name) VALUES ('${TEAM}', 'custom_inbox', 'Inbox') RETURNING id`);
  const NOMSG = one(`INSERT INTO team_roles (team_id, name, display_name) VALUES ('${TEAM}', 'custom_tasks', 'Tasks only') RETURNING id`);
  sql(`INSERT INTO team_permissions (role_id, section, subsection, can_read, can_create, can_update, can_delete) VALUES
    ('${MSG}', 'messaging', 'conversations', true, true, true, false), ('${NOMSG}', 'tasks', 'tasks', true, false, false, false)`);
  const MEMBER = one(`INSERT INTO team_members (team_id, email, password_hash, first_name, role_id) VALUES ('${TEAM}', '${M_EMAIL}', '${bcryptHash(PW)}', 'Omar', '${MSG}') RETURNING id`);
  sql(`INSERT INTO team_members (team_id, email, password_hash, first_name, role_id) VALUES ('${TEAM}', '${N_EMAIL}', '${bcryptHash(PW)}', 'Nadia', '${NOMSG}')`);
  const TM = (await call("POST", "/api/team/auth/login", null, { email: M_EMAIL, password: PW })).d.token;
  const TN = (await call("POST", "/api/team/auth/login", null, { email: N_EMAIL, password: PW })).d.token;
  r = await call("GET", "/api/conversations", TN);
  ok(r.s === 403, "a team member without Messaging can't open the inbox", r.s);
  r = await call("GET", "/api/conversations/people", TA);
  ok(r.s === 200 && r.d.data.some((p) => p.id === MEMBER) && !JSON.stringify(r.d.data).includes("@local.test"), "people to assign or mention are listed without their email addresses", r.d.data);
  r = await call("PATCH", `/api/conversations/${SMS}`, TA, { assignee: { type: "user", id: BU } });
  ok(r.s === 400, "someone from another account can't be assigned", r.d);
  r = await call("PATCH", `/api/conversations/${SMS}`, TA, { assignee: { type: "team_member", id: MEMBER } });
  ok(r.s === 200 && one(`SELECT handled_by || '|' || assignee_id FROM conversations WHERE id = '${SMS}'`) === `human|${MEMBER}`, "assigning a team member hands the thread to a person", r.d);
  await call("PATCH", `/api/conversations/${MAIL}`, TA, { assignee: null });
  r = await call("POST", `/api/conversations/${WEB}/notes`, TM, { text: "I'll handle this one" });
  ok(r.s === 200 && one(`SELECT metadata->>'senderName' FROM conversation_messages WHERE conversation_id = '${WEB}' AND kind = 'note' ORDER BY created_at DESC LIMIT 1`) === "Omar",
    "a team member's note is signed with their name", r.d);
  r = await call("PUT", "/api/conversations/handover-settings", TM, { enabled: false });
  ok(r.s === 403, "only the owner changes handover settings", r.d);

  // ══ Another account ══
  for (const [what, method, path, body] of [
    ["open the thread", "GET", `/api/conversations/${SMS}`], ["reply", "POST", `/api/conversations/${WEB}/reply`, { text: "hacked" }],
    ["add a note", "POST", `/api/conversations/${SMS}/notes`, { text: "hacked" }], ["see the panel", "GET", `/api/conversations/${SMS}/panel`],
    ["close it", "PATCH", `/api/conversations/${SMS}`, { status: "closed" }], ["take it over", "POST", `/api/conversations/${SMS}/take-over`],
  ]) {
    r = await call(method, path, TB, body);
    ok(r.s === 404, `another account can't ${what}`, r.s);
  }
  ok(one(`SELECT count(*) FROM chat_messages WHERE session_id = '${SESSION}' AND content = 'hacked'`) === "0" && one(`SELECT status FROM conversations WHERE id = '${SMS}'`) !== "closed",
    "and nothing of theirs reached the thread");
  ok(!(await list(TB)).some((id) => [WEB, SMS, MAIL, CALL].includes(id)), "its own inbox has none of them");
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  ai.close();
  finish();
}
