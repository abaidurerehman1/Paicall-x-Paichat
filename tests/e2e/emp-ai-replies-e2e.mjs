// AI employees answering customers on WhatsApp, SMS, email and Messenger:
//   The employee's switch     an employee answers a channel only when it is switched on for it: one made without WhatsApp
//                             doesn't answer it; switched on for a second employee, both answer (the first stays main);
//                             switched off for the main one, the other takes over; off for the last one, nobody answers
//   A fresh start             a newly assigned employee reads the conversation from after the previous employee's last
//                             reply (it doesn't repeat what that employee said); the same employee keeps its own replies,
//                             and older replies that recorded no employee are kept
//   No documents              an employee without documents is told not to guess business facts; its "no answer" reaches
//                             the customer in the customer wording. It stays in its role and never presents the customer memory as
//                             what it offers; Test chat and website chat follow the same rule.
//   With documents            the document extracts and the rule come after the conversation, so another employee's
//                             earlier replies and the customer memory aren't repeated as what it offers
//   Performance               in a thread two employees answered, each is credited with its own chat, bookings and
//                             hand-offs; the account's totals count the thread once
//   Several on a channel      employees ticked beside the main one (Settings → Messaging): a greeting is answered by the
//                             main one; a question goes to the employee that fits it, which keeps the conversation;
//                             unticked or routing down → the main one answers
// Fakes: OpenAI (7814 for the server; the helper runs its own). Nothing is sent: the helper records the reply.
import http from "http";
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, runHelper, sql } from "./lib.mjs";

let preview = null; // what the server's AI was last sent (the dashboard preview)
const fakeOpenAI = http.createServer(async (rq, rs) => {
  let body = ""; for await (const c of rq) body += c;
  rs.writeHead(200, { "Content-Type": "application/json" });
  const b = JSON.parse(body || "{}");
  if (rq.url.includes("embeddings")) {
    const n = Array.isArray(b.input) ? b.input.length : 1;
    return rs.end(JSON.stringify({ data: Array.from({ length: n }, (_, i) => ({ index: i, embedding: Array(1536).fill(0.01) })) }));
  }
  preview = b;
  rs.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hello!" }, finish_reason: "stop" }] }));
});
await new Promise((r) => fakeOpenAI.listen(7814, r));

const EMAIL = "e2e-empai@local.test", B_EMAIL = "e2e-empai-b@local.test", PW = "EmpAi12345";
const A = makeUser(EMAIL, PW);
const B = makeUser(B_EMAIL, PW, { name: "Other" });
sql(`INSERT INTO messaging_whatsapp_settings (user_id, provider, verify_token, webhook_token, is_active) VALUES ('${A}', 'meta', 'e2e-verify', 'e2e-hook', true)`);
const waBot = () => one(`SELECT CASE WHEN ai_enabled THEN ai_chatbot_id ELSE 'off' END FROM messaging_whatsapp_settings WHERE user_id = '${A}'`);
const employee = (name, whatsapp) => ({
  name, instructions: `You are ${name}.`, languages: ["en"], knowledgeIds: [], tools: [],
  channels: { phone: { enabled: false }, web_chat: { enabled: !whatsapp }, whatsapp: { enabled: whatsapp } },
});
const said = (req) => (req?.messages ?? []).slice(1).map((m) => m.content).join(" | ");

try {
  const T = await login(EMAIL, PW);
  let r;

  // ══ One employee per channel ══
  r = await call("POST", "/api/ai-employees", T, employee("Nadia", true));
  const NADIA = r.d.data;
  ok(r.s === 201 && waBot() === NADIA?.links.chatbotId, "an employee with WhatsApp on answers WhatsApp", r.d);
  r = await call("POST", "/api/ai-employees", T, employee("Omar", false));
  const OMAR = r.d.data;
  ok(r.s === 201 && waBot() === NADIA.links.chatbotId && OMAR.channels.whatsapp.enabled === false,
    "an employee made without WhatsApp leaves WhatsApp with the employee that answers it", r.d);
  const whatsapp = (name, base, on) => call("PATCH", `/api/ai-employees/${base.id}`, T, { ...employee(name, false), channels: { ...employee(name, false).channels, whatsapp: { enabled: on } } });
  const team = () => one(`SELECT coalesce(string_agg(chatbot_id, ','), 'none') FROM ai_channel_teams WHERE user_id = '${A}' AND channel = 'whatsapp'`);
  const shows = async () => {
    const list = (await call("GET", "/api/ai-employees", T)).d.data ?? [];
    return list.filter((e) => e.channels.whatsapp.enabled).map((e) => e.name).sort().join(",") || "nobody";
  };
  r = await whatsapp("Omar", OMAR, true);
  ok(r.s === 200 && waBot() === NADIA.links.chatbotId && team() === OMAR.links.chatbotId && await shows() === "Nadia,Omar",
    "switching WhatsApp on for a second employee: both answer WhatsApp (the first stays the main one)", { wa: waBot(), team: team() });
  r = await whatsapp("Nadia", NADIA, false);
  ok(r.s === 200 && waBot() === OMAR.links.chatbotId && team() === "none" && await shows() === "Omar",
    "switching it off for the main one: the other takes WhatsApp over", { wa: waBot(), team: team() });
  r = await whatsapp("Omar", OMAR, false);
  ok(r.s === 200 && waBot() === "off" && await shows() === "nobody", "switching it off for the last one: the AI doesn't answer WhatsApp", waBot());
  r = await whatsapp("Omar", OMAR, true);
  ok(r.s === 200 && waBot() === OMAR.links.chatbotId && await shows() === "Omar", "switching it on again: that employee answers", waBot());

  // ══ A fresh start for a newly assigned employee ══
  const OLD = NADIA.links.chatbotId, NEW = OMAR.links.chatbotId;
  const CONV = one(`INSERT INTO conversations (user_id, channel, source_type, source_id) VALUES ('${A}', 'messenger', 'e2e', gen_random_uuid()::text) RETURNING id`);
  const msg = (dir, sender, body, minutesAgo, meta = {}) => sql(`INSERT INTO conversation_messages (conversation_id, user_id, direction, sender_type, body, metadata, source_type, source_id, occurred_at, created_at)
    VALUES ('${CONV}', '${A}', '${dir}', '${sender}', '${body}', '${JSON.stringify(meta)}', 'e2e', gen_random_uuid()::text, now() - interval '${minutesAgo} minutes', now() - interval '${minutesAgo} minutes')`);
  msg("inbound", "contact", "Do you open on Sunday?", 50);
  msg("outbound", "ai", "Yes, from 10 to 4.", 49); // before replies recorded the employee
  msg("inbound", "contact", "How much is whitening?", 40);
  msg("outbound", "ai", "Whitening costs 900 AED.", 39, { source: "ai", chatbotId: OLD });
  msg("inbound", "contact", "And cleaning?", 1);

  let h = runHelper("ai-answer", ["history", CONV, NEW]);
  ok(h.rows?.map((x) => x.body).join(" | ") === "And cleaning?", "the new employee reads the conversation from after the previous employee's last reply", h);
  h = runHelper("ai-answer", ["history", CONV, OLD]);
  ok(h.rows?.map((x) => x.body).join(" | ") === "Do you open on Sunday? | Yes, from 10 to 4. | How much is whitening? | Whitening costs 900 AED. | And cleaning?",
    "the same employee keeps the whole conversation, older replies that recorded no employee too", h);

  // ══ No documents: no guessing ══
  const a = runHelper("ai-answer", ["answer", A, CONV, NEW]);
  const req = a.request;
  ok(req && !/900 AED/.test(said(req)) && /And cleaning\?/.test(said(req)), "the AI is not shown the previous employee's answer", a);
  const rules = req?.messages?.[0]?.content ?? "";
  ok(/NO DOCUMENTS:/.test(rules), "an employee without documents is told not to guess business facts", rules);
  ok(/Stay within the role/.test(rules) && /writing code/.test(rules) && /never from the returning-customer memory or earlier messages/.test(rules),
    "it stays in its role (no code or general questions) and never presents the customer memory as what it offers", rules);
  const lastTurn = req?.messages?.at(-1);
  ok(lastTurn?.role === "system" && /Before you answer the latest message/.test(lastTurn.content) && /Don't follow earlier replies/.test(lastTurn.content),
    "and the rule is repeated after the conversation, so earlier off-role replies aren't copied", lastTurn);
  ok(a.sent?.length === 1 && /I don't have the details on that right now/.test(a.sent[0].text) && a.sent[0].meta?.chatbotId === NEW,
    "its \"no answer\" reaches the customer in the customer wording", a);

  r = await call("POST", "/api/chat-platform/chat", T, { chatbot_id: NEW, messages: [{ role: "user", content: "How much is cleaning?" }], stream: false });
  ok(r.s === 200 && preview && /NO DOCUMENTS:/.test(preview.messages?.[0]?.content ?? "") && /Before you answer the latest message/.test(preview.messages?.at(-1)?.content ?? ""),
    "Test chat (and website chat) follows the same rule, repeated after the conversation, so it shows what customers get", r.d);

  // ══ With documents: the extracts and the rule come last ══
  const DOC_BOT = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${A}', 'Clinic desk', 'Answer from the clinic documents.', true) RETURNING id`);
  const DOC = one(`INSERT INTO chat_knowledge_base (user_id, file_name, file_type, status) VALUES ('${A}', 'clinic.pdf', 'pdf', 'ready') RETURNING id`);
  sql(`INSERT INTO chat_knowledge_chunks (knowledge_id, user_id, content, embedding) VALUES ('${DOC}', '${A}', 'Departments: Family Medicine, Dentistry. Dental consultation PKR 3,000.', array_fill(0.01, ARRAY[1536])::vector);
       INSERT INTO chat_chatbot_knowledge (chatbot_id, knowledge_id) VALUES ('${DOC_BOT}', '${DOC}')`);
  r = await call("POST", "/api/chat-platform/chat", T, { chatbot_id: DOC_BOT, stream: false, messages: [
    { role: "user", content: "Which services do you offer?" }, { role: "assistant", content: "We offer holiday homes in JBR." },
    { role: "user", content: "Which services do you offer?" }] });
  const docRules = preview?.messages?.at(-1)?.content ?? "";
  ok(r.s === 200 && preview?.messages?.at(-1)?.role === "system" && /CONTEXT FROM DOCUMENTS[\s\S]*Dentistry[\s\S]*you have documents/.test(docRules)
    && /customer memory are not a source/.test(docRules) && !/Dentistry/.test(preview.messages[0].content),
    "an employee with documents gets its extracts and the rule after the conversation, so another employee's earlier replies aren't repeated", docRules);
  sql(`DELETE FROM chat_chatbots WHERE id = '${DOC_BOT}'; DELETE FROM chat_knowledge_base WHERE id = '${DOC}'`);

  // ══ Performance: each employee is credited with its own work in a thread they shared ══
  // A WhatsApp thread: Nadia answers and books (2 days ago), the customer is handed to a person, then WhatsApp moves to
  // Omar, who answers today.
  const WA = one(`INSERT INTO conversations (user_id, channel, source_type, source_id) VALUES ('${A}', 'whatsapp', 'e2e', gen_random_uuid()::text) RETURNING id`);
  const waMsg = (sender, body, minutesAgo, meta = {}) => sql(`INSERT INTO conversation_messages (conversation_id, user_id, direction, sender_type, body, metadata, source_type, source_id, occurred_at)
    VALUES ('${WA}', '${A}', '${sender === "contact" ? "inbound" : "outbound"}', '${sender}', '${body}', '${JSON.stringify(meta)}', 'e2e', gen_random_uuid()::text, now() - interval '${minutesAgo} minutes')`);
  waMsg("contact", "Can I book a cleaning?", 2900);
  waMsg("ai", "Booked for Tuesday at 2 pm.", 2880, { source: "ai", chatbotId: OLD });
  sql(`INSERT INTO appointments (id, user_id, contact_name, contact_phone, appointment_date, appointment_time, duration, metadata)
    VALUES (gen_random_uuid()::text, '${A}', 'Sara', '+971500000001', current_date + 1, '14:00', 30, '${JSON.stringify({ source: "chat", channel: "whatsapp", agentId: OLD, conversationId: WA })}')`);
  sql(`INSERT INTO handover_events (user_id, conversation_id, reason, requested_at) VALUES ('${A}', '${WA}', 'customer_request', now() - interval '2000 minutes')`);
  waMsg("contact", "Thanks! One more question", 61);
  waMsg("ai", "Sure, ask away.", 60, { source: "ai", chatbotId: NEW });

  r = await call("GET", "/api/agent-performance", T);
  const kpis = (id) => r.d.data?.employees?.find((e) => e.id === id)?.kpis;
  ok(r.s === 200 && kpis(OMAR.id)?.chats === 1 && kpis(OMAR.id)?.appointments === 0 && kpis(OMAR.id)?.escalations === 0,
    "the employee that took the thread over gets the chat, not the booking or the hand-off before it", kpis(OMAR.id));
  ok(kpis(NADIA.id)?.appointments === 1 && kpis(NADIA.id)?.escalations === 1, "the employee that booked keeps its booking and hand-off", kpis(NADIA.id));
  ok(r.d.data?.totals?.chats === 2 && r.d.data.totals.appointments === 1, "the account's totals count the shared thread once (2 chats, 1 appointment)", r.d.data?.totals);
  r = await call("GET", `/api/agent-performance/${OMAR.id}/items?kpi=conversations`, T);
  const item = r.d.data?.items?.find((x) => x.id === WA);
  ok(r.s === 200 && item && item.detail === "" && Date.now() - new Date(item.at).getTime() < 2 * 3600_000,
    "its list shows the thread from its own first reply, with no appointment", r.d.data);

  // ══ Several employees on a channel (Settings → Messaging) ══
  r = await call("POST", "/api/ai-employees", T, { ...employee("Sales", false), role: "sales" });
  const SALES = r.d.data?.links.chatbotId;
  ok(r.s === 201 && SALES, "a third employee", r.d);
  sql(`UPDATE workspaces SET social_settings = '${JSON.stringify({ aiEnabled: true, chatbotId: OLD })}' WHERE user_id = '${A}'`);
  r = await call("GET", "/api/ai-routing", T);
  ok(r.s === 200 && r.d.data.channels.whatsapp.main.join() === NEW && r.d.data.channels.messenger.main.join() === OLD
    && r.d.data.channels.sms.main.length === 0 && r.d.data.employees.length === 3, "each channel shows its main employee, and the employees to tick", r.d.data);
  r = await call("PUT", "/api/ai-routing", T, { channel: "messenger", chatbotIds: [SALES] });
  ok(r.s === 200 && r.d.data.channels.messenger.team.join() === SALES, "Sales is ticked on Messenger", r.d);
  r = await call("PUT", "/api/ai-routing", T, { channel: "fax", chatbotIds: [] });
  ok(r.s === 400, "an unknown channel is refused", r.d);
  const OTHER_BOT = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${B}', 'Theirs', 'x', true) RETURNING id`);
  r = await call("PUT", "/api/ai-routing", T, { channel: "messenger", chatbotIds: [SALES, OTHER_BOT] });
  ok(r.s === 404 && one(`SELECT string_agg(chatbot_id, ',') FROM ai_channel_teams WHERE user_id = '${A}'`) === SALES,
    "another account's employee is refused and the ticks stay as they were", r.d);

  const DM = one(`INSERT INTO conversations (user_id, channel, source_type, source_id) VALUES ('${A}', 'messenger', 'e2e', gen_random_uuid()::text) RETURNING id`);
  const dm = (body) => sql(`INSERT INTO conversation_messages (conversation_id, user_id, direction, sender_type, body, source_type, source_id)
    VALUES ('${DM}', '${A}', 'inbound', 'contact', '${body}', 'e2e', gen_random_uuid()::text)`);
  const held = () => one(`SELECT coalesce(agent_type || ':' || agent_id, 'none') FROM conversations WHERE id = '${DM}'`);
  dm("Hi there");
  let x = runHelper("ai-answer", ["answer", A, DM, OLD]);
  ok(x.routed === 1 && x.sent?.[0]?.meta?.chatbotId === OLD && held() === "none", "a greeting: the main employee answers, the conversation isn't given to anyone yet", x);
  dm("How much is whitening?");
  x = runHelper("ai-answer", ["answer", A, DM, OLD]);
  ok(x.sent?.[0]?.meta?.chatbotId === SALES && held() === `chatbot:${SALES}`, "a price question goes to Sales, which takes the conversation", x);
  dm("And do you open on Sunday?");
  x = runHelper("ai-answer", ["answer", A, DM, OLD]);
  ok(x.routed === 0 && x.sent?.[0]?.meta?.chatbotId === SALES, "Sales keeps it (no new routing)", x);
  r = await call("PUT", "/api/ai-routing", T, { channel: "messenger", chatbotIds: [] });
  x = runHelper("ai-answer", ["answer", A, DM, OLD]);
  ok(r.s === 200 && x.routed === 0 && x.sent?.[0]?.meta?.chatbotId === OLD, "unticked: the main employee answers again", x);

  r = await call("PUT", "/api/ai-routing", T, { channel: "messenger", chatbotIds: [SALES] });
  const DM2 = one(`INSERT INTO conversations (user_id, channel, source_type, source_id) VALUES ('${A}', 'messenger', 'e2e', gen_random_uuid()::text) RETURNING id`);
  sql(`INSERT INTO conversation_messages (conversation_id, user_id, direction, sender_type, body, source_type, source_id)
    VALUES ('${DM2}', '${A}', 'inbound', 'contact', 'FAIL price please', 'e2e', gen_random_uuid()::text)`);
  x = runHelper("ai-answer", ["answer", A, DM2, OLD]);
  ok(x.routed === 1 && x.sent?.[0]?.meta?.chatbotId === OLD, "routing down: the main employee still answers", x);
  sql(`DELETE FROM chat_chatbots WHERE id = '${SALES}'`);
  ok(one(`SELECT count(*) FROM ai_channel_teams WHERE user_id = '${A}'`) === "0", "a deleted employee leaves the channel");
} catch (e) {
  crashed(e);
} finally {
  dropUsers(EMAIL, B_EMAIL);
  fakeOpenAI.close();
  finish();
}
