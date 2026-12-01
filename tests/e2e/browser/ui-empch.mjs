// In the browser — the AI employee form: the Instructions are the prompt (with prompt templates), the Phone card is the
// Agents page's call settings (engine, voice, language & AI, first message, call actions, phone number), the Website chat
// card is the chatbot builder's look; the Agents wizard and the chatbot builder still work with the shared sections;
// the old "Create chatbot" page can tick documents from the knowledge library.
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, one, SHOTS, sql, until } from "../lib.mjs";

const EMAIL = "e2e-uiempch@local.test", PW = "UiEmp!x12";
const U = makeUser(EMAIL, PW);
const KB = one(`INSERT INTO chat_knowledge_base (user_id, file_name, file_type, status) VALUES ('${U}', 'clinic-faq.pdf', 'pdf', 'ready') RETURNING id`);
const AGENT = one(`INSERT INTO agents (user_id, type, name, system_prompt, telephony_provider, openai_voice, voice_tone, personality, llm_model, temperature, language, first_message)
  VALUES ('${U}', 'incoming', 'Front desk', 'Answer calls for Palm Clinic.', 'twilio_openai', 'sage', 'formal', 'direct', 'gpt-4o-realtime-preview', 0.7, 'en', 'Hello, Palm Clinic') RETURNING id`);
const BOT = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status, temperature) VALUES ('${U}', 'Website helper', 'Answer from the documents.', true, 0.2) RETURNING id`);
sql(`INSERT INTO chat_chatbot_settings (chatbot_id, welcome_message, primary_color, is_public) VALUES ('${BOT}', 'Hi!', '#0f766e', true)`);
let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;

  // ══ New AI employee ══
  await page.goto(`${B}/app/ai-employees`);
  await page.getByTestId("button-new-employee").waitFor({ timeout: 20000 });
  await page.getByTestId("button-new-employee").click();
  const dlg = page.getByTestId("employee-dialog");
  await dlg.getByTestId("input-employee-name").fill("Nadia");

  // The prompt: the Instructions, with the Agents page's prompt templates
  ok(await dlg.getByText("Instructions (the prompt for phone and chat)").isVisible(), "the Instructions are labelled as the prompt for phone and chat");
  await dlg.getByTestId("button-employee-templates").click();
  await dlg.getByTestId("employee-templates").getByTestId("input-template-search").fill("Appointment Booking");
  const TPL = one(`SELECT id FROM prompt_templates WHERE is_system_template AND name = 'Appointment Booking' LIMIT 1`);
  await page.getByTestId(`button-use-template-${TPL}`).click();
  await page.getByTestId("input-variable-company_name").fill("Palm Clinic");
  await page.getByTestId("input-variable-agent_name").fill("Nadia");
  await page.getByTestId("button-apply-template").click();
  ok(await until(async () => (await dlg.getByTestId("input-employee-instructions").inputValue()).includes("Palm Clinic")), "a prompt template fills the instructions");
  const phone = dlg.getByTestId("channel-phone");
  await phone.getByTestId("tab-phone-greeting").click();
  ok((await phone.getByTestId("input-first-message").inputValue()).includes("Thank you for calling Palm Clinic"), "and the template's greeting goes to the phone");
  await phone.getByTestId("tab-phone-voice").click();
  ok((await phone.getByTestId("select-voice-tone").innerText()).toLowerCase().includes("friendly"), "its suggested tone becomes a tone the dropdown shows");
  ok(await dlg.getByTestId("phone-shared-note").isVisible(), "the Phone card says where the prompt, booking and transfer are");
  await dlg.getByTestId("input-employee-instructions").fill("Book appointments for patients of Palm Clinic.");
  await dlg.getByTestId("tool-book_appointment").click();

  // Phone card: the Agents page's call settings
  ok(await phone.getByTestId("provider-twilio-openai").isVisible() && await phone.getByTestId("provider-twilio").isVisible(), "engine cards as on the Agents page");
  await phone.getByTestId("select-openai-voice").click();
  await page.getByRole("option", { name: /Cedar/ }).click();
  await phone.getByTestId("tab-phone-ai").click();
  ok(await phone.getByTestId("select-language").isVisible() && await phone.getByTestId("select-model").isVisible(), "language and AI model");
  await phone.getByTestId("button-temp-more-creative").click();
  await phone.getByTestId("tab-phone-greeting").click();
  await phone.getByTestId("input-first-message").fill("Hello, Palm Clinic, Nadia speaking");
  await phone.getByTestId("tab-phone-actions").click();
  ok(await phone.getByTestId("checkbox-enable-end-conversation").isVisible() && !(await phone.getByTestId("checkbox-enable-transfer").count()), "call actions, without booking and transfer (the employee's tools)");
  await phone.getByTestId("checkbox-enable-end-conversation").click();
  await phone.getByTestId("tab-phone-number").click();
  ok(await phone.getByTestId("agent-phone-numbers").isVisible(), "the phone number can be chosen right here");

  // Website chat card: the chatbot builder's look
  const chat = dlg.getByTestId("channel-web_chat");
  await chat.getByTestId("input-chat-welcome").fill("Hi! Need an appointment?");
  await chat.getByTestId("input-chat-color").fill("#1d4ed8");
  await chat.getByTestId("check-chat-lead-capture").click();
  await chat.getByTestId("tab-chat-widget").click();
  await chat.getByTestId("check-proactive").click();
  await dlg.screenshot({ path: `${SHOTS}/employee-form.png` });
  await dlg.getByTestId("button-save-employee").click();
  // The employee row is written first, its phone agent and chatbot after it: the dialog closes once all of it is saved.
  await dlg.waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
  const EMP =await until(() => one(`SELECT id FROM ai_employees WHERE user_id = '${U}' AND name = 'Nadia'`), 30000);
  const links = EMP ? one(`SELECT agent_id || '|' || chatbot_id FROM ai_employees WHERE id = '${EMP}'`).split("|") : [];
  const ag = links[0] ? one(`SELECT openai_voice || '|' || temperature || '|' || end_conversation_enabled || '|' || first_message || '|' || voice_tone || '|' || appointment_booking_enabled FROM agents WHERE id = '${links[0]}'`) : "";
  ok(ag === "cedar|1|true|Hello, Palm Clinic, Nadia speaking|friendly|true", "the agent got the card's voice, temperature, actions, greeting, tone and booking", ag);
  const bt = links[1] ? one(`SELECT primary_color || '|' || lead_capture_enabled || '|' || (widget -> 'proactive' ->> 'enabled') || '|' || welcome_message FROM chat_chatbot_settings WHERE chatbot_id = '${links[1]}'`) : "";
  ok(bt === "#1d4ed8|true|true|Hi! Need an appointment?", "the chatbot got the card's look", bt);

  // Editing: the engine is locked, the voice comes back
  await page.getByTestId(`employee-${EMP}`).getByTestId("button-edit-employee").click();
  const dlg2 = page.getByTestId("employee-dialog");
  ok(await dlg2.getByText("The engine can't be changed once the phone agent exists.").isVisible(), "an existing phone agent's engine is locked");
  ok((await dlg2.getByTestId("select-openai-voice").innerText()).includes("Cedar"), "the saved voice comes back");
  await dlg2.getByRole("button", { name: "Cancel" }).click();

  // ══ The Agents page wizard with the shared sections ══
  await page.goto(`${B}/app/agents`);
  await page.getByTestId("input-search-agents").waitFor({ timeout: 20000 });
  await page.getByTestId("input-search-agents").fill("Front desk");
  await until(async () => (await page.getByTestId("button-edit-agent").count()) === 1, 10000);
  await page.getByTestId("button-edit-agent").click();
  await page.getByTestId("button-wizard-next").click(); // → Telephony
  ok(await page.getByTestId("provider-twilio-openai").isVisible(), "wizard: the engine step");
  await page.getByTestId("button-wizard-next").click(); // → Voice
  ok((await page.getByTestId("select-openai-voice").innerText()).includes("Sage"), "wizard: the voice step shows the agent's voice");
  await page.getByTestId("button-wizard-next").click(); // → Language & AI
  await page.getByTestId("button-wizard-next").click(); // → Prompt
  ok((await page.getByTestId("input-first-message").inputValue()) === "Hello, Palm Clinic", "wizard: the first message");
  await page.getByTestId("button-wizard-next").click(); // → Knowledge
  await page.getByTestId("button-wizard-next").click(); // → Actions
  ok(await page.getByTestId("checkbox-enable-transfer").isVisible() && await page.getByTestId("checkbox-enable-appointment-booking").isVisible(), "wizard: the actions step has transfer and booking");
  await page.getByTestId("checkbox-enable-end-conversation").click();
  await page.getByTestId("button-wizard-next").click(); // → Review
  await page.getByTestId("button-save-agent").click();
  ok(await until(() => one(`SELECT end_conversation_enabled || '|' || openai_voice || '|' || voice_tone FROM agents WHERE id = '${AGENT}'`) === "true|sage|formal", 20000),
    "wizard: saving keeps the voice and tone and saves the new action");

  // ══ The chatbot builder with the shared look fields ══
  await page.goto(`${B}/app/chat/chatbots/builder/${BOT}`);
  await page.getByRole("tab", { name: "Appearance" }).waitFor({ timeout: 20000 });
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByTestId("input-chat-color").fill("#be123c");
  await page.getByTestId("check-chat-lead-capture").click();
  await page.getByRole("button", { name: "Save" }).click();
  ok(await until(() => one(`SELECT primary_color || '|' || lead_capture_enabled FROM chat_chatbot_settings WHERE chatbot_id = '${BOT}'`) === "#be123c|true", 20000), "builder: the look fields still save");

  // ══ Old "Create chatbot" page: tick documents from the knowledge ══
  await page.goto(`${B}/app/chat/chatbots/simple`);
  await page.getByTestId("simple-bot-knowledge").waitFor({ timeout: 20000 });
  await page.getByPlaceholder("Support / FAQ").fill("FAQ from library");
  await page.getByTestId(`check-knowledge-${KB}`).click();
  await page.getByRole("button", { name: /Create & train chatbot/ }).click();
  const SIMPLE = await until(() => one(`SELECT id FROM chat_chatbots WHERE user_id = '${U}' AND name = 'FAQ from library'`), 20000);
  ok(SIMPLE && one(`SELECT string_agg(knowledge_id, ',') FROM chat_chatbot_knowledge WHERE chatbot_id = '${SIMPLE}'`) === KB, "a chatbot made from a ticked document only");
  await page.goto(`${B}/app/chat/chatbots/simple/${SIMPLE}`);
  await page.getByTestId(`check-knowledge-${KB}`).waitFor({ timeout: 20000 });
  ok(await page.getByTestId(`check-knowledge-${KB}`).getAttribute("data-state") === "checked", "its linked document shows ticked");
  await page.getByTestId(`check-knowledge-${KB}`).click();
  await page.getByRole("button", { name: /Create & train chatbot/ }).click();
  ok(await until(() => one(`SELECT count(*) FROM chat_chatbot_knowledge WHERE chatbot_id = '${SIMPLE}'`) === "0", 15000) && one(`SELECT count(*) FROM chat_knowledge_base WHERE id = '${KB}'`) === "1",
    "unticking removes the link and keeps the document");

  ok(!errors.length, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
