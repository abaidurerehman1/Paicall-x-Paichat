// AI employee channels with the full settings of their pages:
//   Phone        the Agents page's call settings travel to the phone agent and come back (edits on the Agents page too)
//   Website chat the chatbot builder's look (colour, lead form, voice, creativity, widget) travels to the chatbot; the
//                rest of the stored appearance is kept
//   Old "Create chatbot" page: documents from the knowledge library can be ticked (linked, not copied)
// Fakes: OpenAI (7814). Server env: DEV_FALLBACK_PLAN=pro
import http from "http";
import { call, crashed, dropUsers, finish, form, login, makeUser, ok, one, sql } from "./lib.mjs";

const fakeOpenAI = http.createServer(async (rq, rs) => {
  let body = ""; for await (const c of rq) body += c;
  rs.writeHead(200, { "Content-Type": "application/json" });
  if (rq.url.includes("embeddings")) {
    const b = JSON.parse(body || "{}"); const n = Array.isArray(b.input) ? b.input.length : 1;
    return rs.end(JSON.stringify({ data: Array.from({ length: n }, (_, i) => ({ index: i, embedding: Array(1536).fill(0.01) })) }));
  }
  rs.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hello!" }, finish_reason: "stop" }] }));
});
await new Promise((r) => fakeOpenAI.listen(7814, r));

const A_EMAIL = "e2e-empch-a@local.test", B_EMAIL = "e2e-empch-b@local.test", PW = "EmpCh12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const KB = one(`INSERT INTO chat_knowledge_base (user_id, file_name, file_type, status) VALUES ('${A}', 'clinic-faq.pdf', 'pdf', 'ready') RETURNING id`);
const KB2 = one(`INSERT INTO chat_knowledge_base (user_id, file_name, file_type, status) VALUES ('${A}', 'prices.pdf', 'pdf', 'ready') RETURNING id`);
const KB_OTHER = one(`INSERT INTO chat_knowledge_base (user_id, file_name, file_type, status) VALUES ('${BU}', 'secret.pdf', 'pdf', 'ready') RETURNING id`);
const OLD_AGENT = one(`INSERT INTO agents (user_id, type, name, system_prompt, telephony_provider, openai_voice, voice_tone, personality, llm_model, temperature, end_conversation_enabled, language)
  VALUES ('${A}', 'incoming', 'Front desk', 'Answer calls.', 'twilio_openai', 'sage', 'formal', 'direct', 'gpt-realtime-mini', 0.7, true, 'ar') RETURNING id`);

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // An agent made on the Agents page shows its call settings in the employee form
  r = await call("GET", "/api/ai-employees", TA);
  const old = r.d.data?.find((e) => e.links.agentId === OLD_AGENT);
  ok(old?.channels.phone.call?.voiceTone === "formal" && old.channels.phone.call.llmModel === "gpt-realtime-mini" && old.channels.phone.call.temperature === 0.7
    && old.channels.phone.call.endConversationEnabled === true && old.channels.phone.call.language === "ar" && old.channels.phone.voice === "sage",
  "an existing agent's call settings show on its employee", old?.channels.phone);

  // A new employee with the full phone and website chat settings
  r = await call("POST", "/api/ai-employees", TA, {
    name: "Nadia", role: "clinic receptionist", instructions: "Book appointments for patients.", languages: ["en", "ar"], knowledgeIds: [KB],
    tools: ["book_appointment", "transfer_call"],
    channels: {
      phone: {
        enabled: true, provider: "twilio_openai", voice: "marin", firstMessage: "Hello, Palm Clinic, Nadia speaking", transferNumber: "+971501234567",
        call: { language: "ar", llmModel: "gpt-realtime", temperature: 0.9, voiceTone: "friendly", personality: "empathetic", turnTimeout: 2, detectLanguageEnabled: true, endConversationEnabled: true, voiceSpeed: 1.1 },
      },
      web_chat: { enabled: true, welcomeMessage: "Hi! Need an appointment?", primaryColor: "#1D4ED8", leadCapture: true, voiceEnabled: true, temperature: 0.4, widget: { proactive: { enabled: true, message: "Need help booking?" } } },
    },
  });
  const EMP = r.d.data;
  ok(r.s === 201 && EMP?.links.agentId && EMP.links.chatbotId, "the employee is created with phone and website chat", r.d);
  const agent = () => sql(`SELECT language, llm_model, temperature, voice_tone, personality, turn_timeout, detect_language_enabled, end_conversation_enabled, voice_speed, openai_voice,
    appointment_booking_enabled, transfer_enabled, transfer_phone_number, first_message FROM agents WHERE id = '${EMP.links.agentId}'`).split("|");
  ok(agent().join("|") === "ar|gpt-realtime|0.9|friendly|empathetic|2|t|t|1.1|marin|t|t|+971501234567|Hello, Palm Clinic, Nadia speaking",
    "the phone agent gets every call setting, the voice, the greeting, and booking and transfer from the tools", agent());
  const bot = () => sql(`SELECT s.primary_color, s.lead_capture_enabled, c.temperature, s.widget -> 'proactive' ->> 'enabled', s.widget -> 'proactive' ->> 'message',
    coalesce(s.appearance ->> 'voice_enabled', ''), c.chatbot_type, s.welcome_message, coalesce(s.appearance ->> 'extra', '')
    FROM chat_chatbots c JOIN chat_chatbot_settings s ON s.chatbot_id = c.id WHERE c.id = '${EMP.links.chatbotId}'`).split("|");
  ok(bot().slice(0, 8).join("|") === "#1d4ed8|t|0.4|true|Need help booking?|true|voice|Hi! Need an appointment?",
    "the chatbot gets the builder's look: colour, lead form, creativity, widget, voice", bot());

  r = await call("GET", `/api/ai-employees/${EMP.id}`, TA);
  const v = r.d.data;
  ok(v.channels.phone.call.llmModel === "gpt-realtime" && v.channels.phone.call.turnTimeout === 2 && v.channels.web_chat.primaryColor === "#1d4ed8"
    && v.channels.web_chat.leadCapture === true && v.channels.web_chat.voiceEnabled === true && v.channels.web_chat.temperature === 0.4 && v.channels.web_chat.widget?.proactive?.enabled === true,
  "the employee form reads them back", v.channels);

  // An edit on the Agents page shows in the employee, and an employee save doesn't undo it
  r = await call("PATCH", `/api/agents/${EMP.links.agentId}`, TA, { voiceTone: "casual", llmModel: "gpt-realtime-mini" });
  ok(r.s === 200, "the agent is edited on the Agents page", r.d);
  r = await call("GET", `/api/ai-employees/${EMP.id}`, TA);
  ok(r.d.data.channels.phone.call.voiceTone === "casual" && r.d.data.channels.phone.call.llmModel === "gpt-realtime-mini", "the Agents page edit shows in the employee", r.d.data.channels.phone.call);
  r = await call("PATCH", `/api/ai-employees/${EMP.id}`, TA, { ...r.d.data, instructions: "Book appointments for patients. Be brief." });
  ok(r.s === 200 && agent()[3] === "casual" && agent()[1] === "gpt-realtime-mini" && agent()[0] === "ar", "saving the employee keeps the Agents page edit", { s: r.s, ag: agent() });

  r = await call("PATCH", `/api/ai-employees/${EMP.id}`, TA, { channels: { phone: { call: { voiceTone: "professional", temperature: 1.6 } } } });
  ok(r.s === 200 && agent()[3] === "professional" && agent()[2] === "1.6" && agent()[4] === "empathetic", "a call setting changed on the employee reaches the agent; the others stay", agent());

  // Website chat: the rest of the stored appearance is kept when voice is switched off
  sql(`UPDATE chat_chatbot_settings SET appearance = appearance || '{"extra": "keep", "builder": true}'::jsonb WHERE chatbot_id = '${EMP.links.chatbotId}'`);
  r = await call("PATCH", `/api/ai-employees/${EMP.id}`, TA, { channels: { web_chat: { voiceEnabled: false, primaryColor: "#0f766e" } } });
  ok(r.s === 200 && bot()[5] === "false" && bot()[6] === "knowledge" && bot()[8] === "keep" && bot()[0] === "#0f766e", "voice off keeps the rest of the appearance", bot());
  r = await call("PATCH", `/api/ai-employees/${EMP.id}`, TA, { name: "Nadia K" });
  ok(r.s === 200 && bot()[5] === "false" && bot()[0] === "#0f766e" && bot()[3] === "true", "a save that doesn't touch the chat look leaves it as it is", bot());

  // Checks
  for (const [body, re, what] of [
    [{ channels: { phone: { call: { messagingEmailEnabled: true } } } }, /email template/, "email sending without a template"],
    [{ channels: { phone: { call: { temperature: 5 } } } }, /Temperature/, "a temperature out of range"],
    [{ channels: { web_chat: { primaryColor: "red" } } }, /colour/, "a colour that isn't a colour"],
    [{ channels: { web_chat: { widget: { proactive: { delaySeconds: 9999 } } } } }, /widget/, "a widget setting out of range"],
    [{ channels: { phone: { provider: "skype" } } }, /voice engine/, "an unknown engine"],
  ]) {
    r = await call("PATCH", `/api/ai-employees/${EMP.id}`, TA, body);
    ok(r.s === 400 && re.test(r.d.error ?? r.d.message ?? ""), `refused: ${what}`, r.d);
  }
  ok(agent()[3] === "professional", "a refused save changes nothing", agent());
  r = await call("PATCH", `/api/ai-employees/${EMP.id}`, TB, { channels: { phone: { call: { voiceTone: "casual" } } } });
  ok(r.s === 404, "another account can't change it", r.d);

  // Old "Create chatbot" page: documents from the knowledge library
  r = await form("/api/chat-platform/simple-bot", TA, { name: "FAQ bot", welcome: "Hi!", knowledge_ids: JSON.stringify([KB, KB2]) });
  const SIMPLE = r.d?.data?.id;
  ok(r.s === 200 && SIMPLE, "a chatbot can be made from library documents alone", r.d);
  ok(one(`SELECT string_agg(knowledge_id, ',' ORDER BY knowledge_id) FROM chat_chatbot_knowledge WHERE chatbot_id = '${SIMPLE}'`) === [KB, KB2].sort().join(",")
    && one(`SELECT count(*) FROM chat_knowledge_base WHERE user_id = '${A}'`) === "2", "the documents are linked, not copied");
  r = await call("DELETE", `/api/chat-platform/chatbots/${SIMPLE}`, TA);
  ok(r.s === 200 && one(`SELECT count(*) FROM chat_knowledge_base WHERE id IN ('${KB}', '${KB2}')`) === "2", "deleting that chatbot keeps the library documents", r.d);
  r = await form("/api/chat-platform/simple-bot", TA, { name: "Bad", knowledge_ids: JSON.stringify(["not-an-id"]) });
  ok(r.s === 400 && /knowledge_ids/.test(r.d.error), "a bad document id is refused", r.d);
  r = await form("/api/chat-platform/simple-bot", TA, { name: "Steal", knowledge_ids: JSON.stringify([KB_OTHER]) });
  ok(r.s === 404 && one(`SELECT count(*) FROM chat_chatbots WHERE user_id = '${A}' AND name = 'Steal'`) === "0", "another account's document is refused and no bot is made", r.d);
  r = await form("/api/chat-platform/simple-bot", TA, { name: "Empty" });
  ok(r.s === 400 && /knowledge/.test(r.d.error), "nothing to answer from is still refused", r.d);

  r = await call("DELETE", `/api/ai-employees/${EMP.id}`, TA);
  ok(r.s === 200 && one(`SELECT count(*) FROM agents WHERE id = '${EMP.links.agentId}'`) === "0" && one(`SELECT count(*) FROM chat_chatbots WHERE id = '${EMP.links.chatbotId}'`) === "0",
    "deleting the employee deletes its agent and chatbot", r.d);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  fakeOpenAI.close();
  finish();
}
