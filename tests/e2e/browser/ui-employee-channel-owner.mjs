// In the browser — AI Employees → New employee: WhatsApp shows which employee answers it now ("Answered by Nadia");
// switching it on says it takes over from that employee when saved; that employee's own form shows no note.
import { B, browserSession, call, crashed, dropUsers, finish, login, makeUser, ok, sql } from "../lib.mjs";

const EMAIL = "e2e-uiempown@local.test", PW = "UiEmpOwn!x12";
const U = makeUser(EMAIL, PW);
sql(`INSERT INTO messaging_whatsapp_settings (user_id, provider, verify_token, webhook_token, is_active) VALUES ('${U}', 'meta', 'e2e-verify', 'e2e-hook', true)`);
let browser;
try {
  const T = await login(EMAIL, PW);
  const r = await call("POST", "/api/ai-employees", T, {
    name: "Nadia", instructions: "You are Nadia.", languages: ["en"], knowledgeIds: [], tools: [],
    channels: { phone: { enabled: false }, web_chat: { enabled: false }, whatsapp: { enabled: true } },
  });
  ok(r.s === 201, "an employee answers WhatsApp", r.d);
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;

  await page.goto(`${B}/app/ai-employees`);
  await page.getByTestId("button-new-employee").click();
  const note = page.getByTestId("channel-owner-whatsapp");
  await note.waitFor({ timeout: 20000 });
  ok((await note.innerText()).trim() === "Answered by Nadia", "a new employee's form says who answers WhatsApp now");
  ok(await page.getByTestId("channel-owner-sms").count() === 0, "a channel nobody answers has no note");
  await page.getByTestId("switch-channel-whatsapp").click();
  ok((await note.innerText()).trim() === "Takes over from Nadia when saved", "switching it on says it takes over from Nadia");
  await page.keyboard.press("Escape");

  await page.getByTestId("button-edit-employee").first().click();
  await page.getByTestId("switch-channel-whatsapp").waitFor({ timeout: 10000 });
  ok(await page.getByTestId("channel-owner-whatsapp").count() === 0, "Nadia's own form shows no note");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
