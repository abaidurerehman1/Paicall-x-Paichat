// In the browser — Settings → Messaging → "AI employees on each channel": a channel shows its main employee and the
// other employees to tick; ticking one saves it (and it stays ticked after a reload); a channel the AI doesn't answer
// says how to switch it on. Nothing is sent.
import { B, browserSession, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "../lib.mjs";

const EMAIL = "e2e-uiaiteam@local.test", PW = "UiAiTeam!x12";
const U = makeUser(EMAIL, PW);
let browser;
try {
  const T = await login(EMAIL, PW);
  const make = async (name, role) => (await call("POST", "/api/ai-employees", T, {
    name, role, instructions: `You are ${name}.`, languages: ["en"], knowledgeIds: [], tools: [],
    channels: { phone: { enabled: false }, web_chat: { enabled: true } },
  })).d.data.links.chatbotId;
  const NADIA = await make("Nadia", "receptionist");
  const SALES = await make("Sales", "sales");
  sql(`UPDATE workspaces SET social_settings = '${JSON.stringify({ aiEnabled: true, chatbotId: NADIA })}' WHERE user_id = '${U}'`);

  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;
  await page.goto(`${B}/app/settings?tab=messaging`);
  const main = page.getByTestId("ai-team-main-messenger");
  await main.waitFor({ timeout: 20000 });
  ok((await main.innerText()).trim() === "Main: Nadia", "Messenger shows its main employee");
  const box = page.getByTestId(`checkbox-ai-team-messenger-${SALES}`);
  ok(await box.isVisible() && await page.getByTestId(`checkbox-ai-team-messenger-${NADIA}`).count() === 0, "the other employee can be ticked (not the main one)");
  ok(await page.getByTestId("ai-team-off-whatsapp").isVisible(), "a channel the AI doesn't answer says how to switch it on");

  await box.click();
  await page.getByText("Saved").first().waitFor({ timeout: 10000 });
  ok(one(`SELECT string_agg(channel || ':' || chatbot_id, ',') FROM ai_channel_teams WHERE user_id = '${U}'`) === `messenger:${SALES}`, "ticking saves it");
  const sales = ((await call("GET", "/api/ai-employees", T)).d.data ?? []).find((e) => e.links.chatbotId === SALES);
  ok(sales?.channels.messenger.enabled === true, "and the employee shows Messenger switched on (the same setting)", sales?.channels);
  await page.reload();
  await page.getByTestId(`checkbox-ai-team-messenger-${SALES}`).waitFor({ timeout: 20000 });
  ok(await page.getByTestId(`checkbox-ai-team-messenger-${SALES}`).getAttribute("data-state") === "checked", "and it stays ticked after a reload");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
