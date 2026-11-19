// In the browser: "are you sure?" questions use the app's own dialog (never the browser's confirm()), with a clear
// title, description and action button; Cancel keeps the item, the action button goes ahead.
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, one, SHOTS, sql, until } from "../lib.mjs";

const EMAIL = "e2e-uiconfirm@local.test", PW = "UiConf!x12";
const U = makeUser(EMAIL, PW);
const AUTO = one(`INSERT INTO automations (user_id, name, status) VALUES ('${U}', 'testing', 'paused') RETURNING id`);
let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors, nativeDialogs } = s;

  // Automations: delete asks in the app's own dialog
  await page.goto(`${B}/app/automations`);
  await page.getByRole("button", { name: "Delete" }).first().waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Delete" }).first().click();
  const dlg = page.getByRole("alertdialog");
  await dlg.waitFor({ timeout: 10000 });
  ok(nativeDialogs.length === 0, "no browser popup", nativeDialogs);
  ok(await dlg.getByText('Delete "testing"?').isVisible() && await dlg.getByText("Contacts in it stop. This can't be undone.").isVisible(), "the app's dialog names the automation and what happens");
  await dlg.screenshot({ path: `${SHOTS}/confirm-automation.png` });
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await until(async () => !(await page.getByRole("alertdialog").count()), 5000);
  ok(one(`SELECT count(*) FROM automations WHERE id = '${AUTO}'`) === "1", "Cancel keeps it");
  await page.getByRole("button", { name: "Delete" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  ok(await until(() => one(`SELECT count(*) FROM automations WHERE id = '${AUTO}'`) === "0"), "Delete deletes it");

  // Pipelines: the same dialog, with the real rule
  sql(`INSERT INTO pipelines (user_id, name) VALUES ('${U}', 'Property sales')`);
  const PIPE = one(`SELECT id FROM pipelines WHERE user_id = '${U}' AND name = 'Property sales'`);
  await page.goto(`${B}/app/crm/pipelines`);
  await page.getByTestId(`pipeline-${PIPE}`).waitFor({ timeout: 20000 });
  await page.getByTestId(`pipeline-${PIPE}`).click();
  await page.getByRole("button", { name: "Delete" }).first().click();
  const d2 = page.getByRole("alertdialog");
  await d2.waitFor({ timeout: 10000 });
  ok(await d2.getByText('Delete "Property sales"?').isVisible() && await d2.getByText(/still has leads can't be deleted/).isVisible(), "the pipeline dialog says a pipeline with leads can't be deleted");
  await d2.getByRole("button", { name: "Delete" }).click();
  ok(await until(() => one(`SELECT count(*) FROM pipelines WHERE id = '${PIPE}'`) === "0"), "an empty pipeline is deleted");

  ok(nativeDialogs.length === 0 && !errors.length, "no browser popups and no page errors", { nativeDialogs, errors });
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
