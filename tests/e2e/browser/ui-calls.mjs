// In the browser — the menu:
//   Calls is one item with History / Live (count of calls on the line) / Callbacks & outcomes tabs; old addresses open
//   the right tab and Ctrl+K still finds them. Needs attention opens from the header's ⚠ (also on phones). Conversations
//   opens the Inbox filtered to WhatsApp. Chat Overview opens Chatbots; Chat Settings opens Settings.
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, one, SHOTS, sql } from "../lib.mjs";

const EMAIL = "e2e-uicalls@local.test", PW = "UiCalls!x12";
const U = makeUser(EMAIL, PW);
let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, ctx, errors } = s;

  // Calls: one menu item, three tabs
  await page.goto(`${B}/app/calls`);
  await page.getByTestId("calls-tabs").waitFor({ timeout: 20000 });
  ok(await page.getByTestId("link-calls").isVisible() && !(await page.getByTestId("link-live-calls").count()) && !(await page.getByTestId("link-callbacks").count()),
    "the menu has one Calls item (no separate Live calls / Callbacks)");
  ok(await page.getByTestId("calls-tab-history").getAttribute("aria-current") === "page", "History is the open tab on /app/calls");
  await page.getByTestId("calls-tab-live").click();
  await page.waitForURL(/\/app\/live-calls$/, { timeout: 10000 });
  await page.getByTestId("live-calls-page").waitFor({ timeout: 15000 });
  ok(await page.getByTestId("link-calls").getAttribute("data-active") === "true", "the Live tab opens Live calls; Calls stays highlighted");
  await page.getByTestId("calls-tab-callbacks").click();
  await page.waitForURL(/\/app\/callbacks$/, { timeout: 10000 });
  await page.getByTestId("callbacks-page").waitFor({ timeout: 15000 });
  ok(await page.getByTestId("calls-tab-callbacks").getAttribute("aria-current") === "page", "the Callbacks & outcomes tab");
  await page.goto(`${B}/app/callbacks?tab=outcomes`);
  await page.getByTestId("callbacks-page").waitFor({ timeout: 15000 });
  ok(await page.getByTestId("tab-outcomes").getAttribute("data-state") === "active", "an old /app/callbacks?tab=outcomes link opens Outcomes");

  // A call on the line: the Live tab counts it
  const CALL = one(`INSERT INTO twilio_openai_calls (user_id, from_number, to_number, status, call_direction, started_at) VALUES ('${U}', '+971500000001', '+971500000002', 'in-progress', 'inbound', now() AT TIME ZONE 'UTC') RETURNING id`);
  await page.goto(`${B}/app/calls`);
  await page.getByTestId("calls-live-count").waitFor({ timeout: 20000 });
  ok((await page.getByTestId("calls-live-count").innerText()).trim() === "1", "the Live tab shows 1 call on the line");
  await page.getByTestId("calls-tabs").screenshot({ path: `${SHOTS}/calls-tabs.png` });
  sql(`UPDATE twilio_openai_calls SET status = 'completed' WHERE id = '${CALL}'`);

  // Ctrl+K still finds the tabs by name
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder(/search/i).first().fill("Live calls");
  const opt = page.getByRole("option", { name: /^Live calls$/ });
  await opt.waitFor({ timeout: 10000 });
  await opt.click();
  await page.waitForURL(/\/app\/live-calls$/, { timeout: 10000 }).catch(() => {});
  ok(page.url().endsWith("/app/live-calls"), "Ctrl+K finds and opens Live calls", page.url());

  // Needs attention: header only
  await page.goto(`${B}/app`);
  await page.getByTestId("button-attention").waitFor({ timeout: 20000 });
  ok(!(await page.getByTestId("link-attention").count()) && await page.getByTestId("link-dashboard").isVisible(), "Needs attention is not in the sidebar");
  await page.getByTestId("button-attention").click();
  await page.waitForURL(/\/app\/attention$/, { timeout: 10000 });
  ok(await page.locator("header").getByText("Needs attention", { exact: true }).isVisible(), "the header ⚠ opens it, and the page is named Needs attention");
  const phone = await ctx.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`${B}/app`);
  await phone.getByTestId("button-attention").waitFor({ timeout: 20000 });
  ok(await phone.getByTestId("button-attention").isVisible(), "the ⚠ icon shows on a phone");
  await phone.close();

  // Conversations → Inbox filtered to WhatsApp
  await page.goto(`${B}/app/conversations`);
  await page.waitForURL(/\/app\/inbox\?channel=whatsapp/, { timeout: 20000 }).catch(() => {});
  await page.getByTestId("inbox-page").waitFor({ timeout: 20000 });
  ok((await page.getByTestId("select-inbox-channel").innerText()).includes("WhatsApp"), "the old Conversations link opens the Inbox filtered to WhatsApp");

  // Chat Overview → Chatbots, Chat Settings → Settings
  await page.goto(`${B}/app`);
  await page.getByTestId("link-dashboard").waitFor({ timeout: 20000 });
  ok(!(await page.getByTestId("link-chat-home").count()) && !(await page.getByTestId("link-chat-settings").count()) && await page.getByTestId("link-chat-chatbots").isVisible(),
    "the menu has Chatbots, and no Chat Overview or Chat Settings");
  await page.goto(`${B}/app/chat`);
  await page.waitForURL(/\/app\/chat\/chatbots$/, { timeout: 20000 }).catch(() => {});
  ok(page.url().endsWith("/app/chat/chatbots"), "the old /app/chat address opens Chatbots", page.url());
  await page.goto(`${B}/app/chat/settings`);
  await page.waitForURL(/\/app\/settings$/, { timeout: 20000 }).catch(() => {});
  ok(page.url().endsWith("/app/settings"), "the old Chat Settings address opens Settings", page.url());

  ok(!errors.length, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  sql(`DELETE FROM twilio_openai_calls WHERE user_id = '${U}'`);
  dropUsers(EMAIL);
  finish();
}
