// In the browser — CRM → Leads: the real "All Leads" count, a Duplicates button whose dialog merges one person's leads,
// the old Chat Leads link opening Leads filtered to Website chat, and the Channel filter listing every channel.
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, one, SHOTS, sql, until } from "../lib.mjs";

const EMAIL = "e2e-uimerge@local.test", PW = "UiMerge!x12";
const U = makeUser(EMAIL, PW);
for (const [i, ago] of [[1, "3 hours"], [2, "2 hours"], [3, "1 hour"]]) {
  sql(`INSERT INTO leads (user_id, source_type, source_label, first_name, last_name, phone, email, stage, external_ref, created_at)
       VALUES ('${U}', 'chat', 'Website chat', 'Abaidur', 'E Rehman', '', 'abaidur@example.com', 'new', 'chat_lead:ui${i}', now() - interval '${ago}')`);
}
let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;

  await page.goto(`${B}/app/crm`);
  await page.getByTestId("filter-all").waitFor({ timeout: 20000 });
  ok(await until(async () => (await page.getByTestId("filter-all").innerText()).includes("3")), "All Leads shows 3 (leads without an AI category count)");
  await page.getByTestId("button-duplicate-leads").waitFor({ timeout: 15000 });
  ok((await page.getByTestId("button-duplicate-leads").innerText()).includes("2"), "a Duplicates button shows 2 extra leads");
  await page.getByTestId("button-duplicate-leads").click();
  const dlg = page.getByTestId("duplicate-leads-dialog");
  await dlg.waitFor({ timeout: 10000 });
  ok((await dlg.locator('input[type="radio"]').count()) === 3 && await dlg.locator('input[type="radio"]').first().isChecked(), "the group lists the three, the oldest chosen to keep");
  await dlg.screenshot({ path: `${SHOTS}/merge-dialog.png` });
  await dlg.getByTestId("button-merge-leads").click();
  ok(await until(() => one(`SELECT count(*) FROM leads WHERE user_id = '${U}'`) === "1"), "merging leaves one lead");
  ok(await until(async () => !(await page.getByTestId("button-duplicate-leads").count())), "the Duplicates button goes away");
  ok(await until(async () => (await page.getByTestId("filter-all").innerText()).includes("1")), "All Leads shows 1");

  // One Leads list: the old Chat Leads page opens Leads filtered to Website chat
  ok(!(await page.getByTestId("link-chat-leads").count()), "the menu has no separate Chat Leads");
  await page.goto(`${B}/app/chat/leads`);
  await page.waitForURL(/\/app\/crm\?source=chat/, { timeout: 20000 }).catch(() => {});
  ok(page.url().includes("/app/crm?source=chat"), "the old Chat Leads link opens CRM → Leads", page.url());
  await page.getByTestId("open-filters").waitFor({ timeout: 20000 });
  await page.getByTestId("open-filters").click();
  ok((await page.getByTestId("source-filter").innerText()).includes("Website chat"), "filtered to the Website chat channel");
  await page.getByTestId("source-filter").click();
  ok(await page.getByTestId("channel-campaign").isVisible() && await page.getByTestId("channel-whatsapp").isVisible() && await page.getByTestId("channel-website_form").isVisible(),
    "the Channel filter lists every channel (calls, WhatsApp, forms…)");
  await page.keyboard.press("Escape");

  ok(!errors.length, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
